import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate, openDb } from '../server/db.js';
import { addUser, startTestServer } from './helpers.js';

test('existing note text survives the upgrade from 002 through 003 to the current schema', async (t) => {
  const db = openDb();
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));

  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const stage = (file) => copyFileSync(
    new URL('../server/migrations/' + file, import.meta.url),
    join(dir, file)
  );

  stage('001_init.sql');
  stage('002_notes.sql');
  migrate(db, dir);

  addUser(db, { id: 1, role: 'admin', team: 'sales' });

  db.exec("INSERT INTO leads (id, name, email, message) VALUES (1, 'Test', 'a@example.com', 'Hello')");

  const original = 'Call back tomorrow';

  db.prepare(
    'INSERT INTO notes (lead_id, author_id, body) VALUES (1, 1, ?)'
  ).run(original);

  // Simulate production with migration 003 already applied.
  stage('003_notes_content.sql');

  assert.deepEqual(migrate(db, dir), ['003_notes_content.sql']);

  db.exec("INSERT INTO notes (lead_id, author_id, body, content) VALUES (1, 1, 'Original', 'Edited')");

  const server = await startTestServer({ db });

  t.after(async () => {
    await server.close();
    db.close();
  });

  const res = await server.request('/api/leads/1', { userId: 1 });

  assert.equal(res.status, 200);
  assert.equal(res.body.notes.length, 2);

  const edited = db.prepare(
    'SELECT body, content FROM notes WHERE id = 2'
  ).get();

  assert.equal(edited.body, 'Original');
  assert.equal(edited.content, 'Edited');
  assert.equal(res.body.notes.find(note => note.id === 2).text, 'Edited');

  const row = db.prepare(
    'SELECT body, content FROM notes WHERE id = 1'
  ).get();

  assert.deepEqual(
    {
      body: row.body,
      content: row.content,
      text: res.body.notes.find(note => note.id === 1).text,
    },
    {
      body: original,
      content: original,
      text: original,
    }
  );
});

test('fresh seed stores readable note text and serves it through the API', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-seed-'));
  const path = join(dir, 'seed.db');

  execFileSync(
    process.execPath,
    [fileURLToPath(new URL('../server/seed.js', import.meta.url))],
    {
      env: { ...process.env, DB_PATH: path },
    }
  );

  const db = openDb(path);
  const server = await startTestServer({ db });

  t.after(async () => {
    await server.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const note = db.prepare(
    'SELECT id, lead_id, body FROM notes LIMIT 1'
  ).get();

  assert.ok(note?.body);

  const res = await server.request(
    '/api/leads/' + note.lead_id,
    { userId: 1 }
  );

  assert.equal(res.status, 200);
  assert.equal(res.body.notes.find(n => n.id === note.id).text, note.body);

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM notes WHERE content IS NOT body').get().n,
    0
  );
});