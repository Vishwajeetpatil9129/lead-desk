import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate, openDb } from '../server/db.js';
import { startTestServer } from './helpers.js';

async function setup(t, instances = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'lead-submissions-'));
  const servers = [];

  t.after(async () => {
    for (const server of servers) {
      await server.close();
      server.db.close();
    }

    rmSync(dir, { recursive: true, force: true });
  });

  for (let i = 0; i < instances; i++) {
    const db = openDb(join(dir, 'shared.db'));
    servers.push(await startTestServer({ db }));
  }

  return servers;
}

function submit(server, submissionId) {
  return server.request('/api/leads', {
    method: 'POST',
    body: {
      name: 'Test',
      email: 'test@example.com',
      message: 'Hello',
      submission_id: submissionId,
    },
  });
}

function check(db, responses, expected) {
  const leads = db
    .prepare('SELECT id FROM leads ORDER BY id')
    .all()
    .map(row => row.id);

  const emails = db
    .prepare('SELECT to_addr, subject FROM outbox')
    .all();

  assert.deepEqual(
    { leads: leads.length, emails: emails.length },
    { leads: expected, emails: expected }
  );

  for (const email of emails) {
    assert.equal(email.to_addr, 'test@example.com');
    assert.equal(email.subject, 'Thanks for your enquiry');
  }

  for (const res of responses) {
    assert.ok([200, 201].includes(res.status));
  }

  assert.deepEqual(
    new Set(responses.map(res => res.body.id)),
    new Set(leads)
  );
}

test('retry after success returns the same lead and sends one thank-you', async (t) => {
  const [a] = await setup(t);
  const id = randomUUID();

  const first = await submit(a, id);
  const retry = await submit(a, id);

  check(a.db, [first, retry], 1);
});

test('concurrent double tap on one API instance creates one lead and one email', async (t) => {
  const [a] = await setup(t);
  const id = randomUUID();

  check(
    a.db,
    await Promise.all([submit(a, id), submit(a, id)]),
    1
  );
});

test('concurrent duplicate across two API instances creates one lead and one email', async (t) => {
  const [a, b] = await setup(t, 2);
  const id = randomUUID();

  check(
    a.db,
    await Promise.all([submit(a, id), submit(b, id)]),
    1
  );
});

test('different submission IDs allow identical enquiries from the same customer', async (t) => {
  const [a] = await setup(t);

  check(
    a.db,
    await Promise.all([
      submit(a, randomUUID()),
      submit(a, randomUUID()),
    ]),
    2
  );
});

test('enquiries without a submission ID remain independent', async (t) => {
  const [a] = await setup(t);

  check(a.db, [await submit(a), await submit(a)], 2);
});

test('upgrading preserves historical duplicates and notes, then reuses the first lead', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-upgrade-'));

  for (const file of [
    '001_init.sql',
    '002_notes.sql',
    '003_notes_content.sql',
    '004_backfill_notes_content.sql'
  ]) {
    copyFileSync(
      new URL('../server/migrations/' + file, import.meta.url),
      join(dir, file)
    );
  }

  const db = openDb();
  migrate(db, dir);

  rmSync(dir, { recursive: true, force: true });

  db.exec(`
    INSERT INTO users (name, email, role, team)
    VALUES ('Admin', 'a@example.com', 'admin', 'sales');

    INSERT INTO leads (name, email, message, submission_id)
    VALUES
      ('Test', 'test@example.com', 'Hello', 'old'),
      ('Test', 'test@example.com', 'Hello', 'old');

    INSERT INTO notes (lead_id, author_id, body, content)
    VALUES (2, 1, 'Keep', 'Keep');
  `);

  const server = await startTestServer({ db });

  t.after(async () => {
    await server.close();
    db.close();
  });

  const retry = await submit(server, 'old');

  assert.equal(retry.body.id, 1);

  assert.equal(
    db.prepare(
      "SELECT COUNT(*) AS n FROM leads WHERE submission_id = 'old'"
    ).get().n,
    2
  );

  assert.equal(
    db.prepare(
      'SELECT content FROM notes WHERE lead_id = 2'
    ).get().content,
    'Keep'
  );

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n,
    0
  );
});

test('failed email enqueue rolls back the lead and permits a clean retry', async (t) => {
  const [a] = await setup(t);
  const id = randomUUID();

  a.db.exec(`
    CREATE TRIGGER fail_email
    BEFORE INSERT ON outbox
    BEGIN
      SELECT RAISE(ABORT, 'offline');
    END
  `);

  const failed = await submit(a, id);

  assert.equal(failed.status, 503);

  assert.equal(
    a.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,
    0
  );

  assert.equal(
    a.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n,
    0
  );

  a.db.exec('DROP TRIGGER fail_email');

  check(a.db, [await submit(a, id), await submit(a, id)], 1);
});