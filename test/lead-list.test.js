import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

test('GET /api/leads uses a constant number of queries as the list grows', async (t) => {
  const { db, request, close } = await startTestServer();
  t.after(close);

  addUser(db, {
    id: 1,
    role: 'admin',
    team: 'sales',
  });

  const insert = db.prepare(
    'INSERT INTO leads (name, email, message, owner_id) VALUES (?, ?, ?, ?)'
  );

  const { lastInsertRowid } = insert.run(
    'Assigned',
    'a@example.com',
    'Hello',
    1
  );

  insert.run('Unassigned', 'b@example.com', 'Hello', null);

  db.prepare(
    'INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, 1, ?, ?)'
  ).run(lastInsertRowid, 'Called', 'Called');

  // Count actual SQLite reads, including repeated
  // executions of a prepared statement.
  const proto = Object.getPrototypeOf(insert);

  const get = t.mock.method(proto, 'get');
  const all = t.mock.method(proto, 'all');

  const reads = () =>
    get.mock.callCount() + all.mock.callCount();

  async function list(size) {
    const before = reads();

    const res = await request('/api/leads', {
      userId: 1,
    });

    const count = reads() - before;

    assert.equal(res.status, 200);
    assert.equal(res.body.length, size);

    const assigned = res.body.find(
      row => row.name === 'Assigned'
    );

    const unassigned = res.body.find(
      row => row.name === 'Unassigned'
    );

    assert.equal(assigned.owner_name, 'User 1');
    assert.equal(assigned.notes_count, 1);

    assert.equal(unassigned.owner_name, null);
    assert.equal(unassigned.notes_count, 0);

    return count;
  }

  const small = await list(2);

  for (let i = 2; i < 400; i++) {
    insert.run(
      'Lead ' + i,
      i + '@example.com',
      'Hello',
      i % 3 === 0 ? null : 1
    );
  }

  assert.equal(await list(400), small);
});