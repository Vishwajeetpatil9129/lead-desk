import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate, openDb } from '../server/db.js';
import { addUser, startTestServer } from './helpers.js';

test('existing note text survives the upgrade from 002 through 003 to the current schema', async (t) => {
  const db = openDb();

  const dir = mkdtempSync(
    join(tmpdir(), 'lead-desk-')
  );

  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const stage = (file) => copyFileSync(
    new URL('../server/migrations/' + file, import.meta.url),
    join(dir, file)
  );

  // Simulate an existing database before migration 003.
  stage('001_init.sql');
  stage('002_notes.sql');

  migrate(db, dir);

  addUser(db, {
    id: 1,
    role: 'admin',
    team: 'sales',
  });

  db.exec(`
    INSERT INTO leads (id, name, email, message)
    VALUES (1, 'Test', 'a@example.com', 'Hello')
  `);

  const original = 'Call back tomorrow';

  db.prepare(
    'INSERT INTO notes (lead_id, author_id, body) VALUES (1, 1, ?)'
  ).run(original);

  // Simulate production with migration 003 already applied.
  stage('003_notes_content.sql');

  assert.deepEqual(
    migrate(db, dir),
    ['003_notes_content.sql']
  );

  // Apply remaining migrations using the existing helper.
  const server = await startTestServer({ db });

  t.after(async () => {
    await server.close();
    db.close();
  });

  const res = await server.request('/api/leads/1', {
    userId: 1,
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.notes.length, 1);

  const row = db.prepare(
    'SELECT body, content FROM notes WHERE lead_id = 1'
  ).get();

  assert.deepEqual(
    {
      body: row.body,
      content: row.content,
      text: res.body.notes[0].text,
    },
    {
      body: original,
      content: original,
      text: original,
    }
  );
});