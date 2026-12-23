import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

const users = [
  { id: 1, role: 'admin', team: 'sales', visible: [1, 2, 3, 4, 5] },
  { id: 2, role: 'manager', team: 'sales', visible: [1, 2, 3] },
  { id: 3, role: 'manager', team: 'accounts', visible: [4, 5] },
  { id: 4, role: 'member', team: 'sales', visible: [1, 3] },
  { id: 5, role: 'member', team: 'accounts', visible: [4, 5] },
  { id: 6, role: 'member', team: 'sales', visible: [2, 3] },
];

const leads = [
  [1, 'sales', 4],
  [2, 'sales', 6],
  [3, 'sales', null],
  [4, 'accounts', 5],
  [5, 'accounts', null],
];

async function setup(t) {
  const server = await startTestServer();
  t.after(server.close);

  for (const user of users) addUser(server.db, user);

  const insert = server.db.prepare(
    "INSERT INTO leads (id, team, owner_id, name, email, message) VALUES (?, ?, ?, 'Test', 'a@example.com', 'Hello')"
  );

  for (const lead of leads) insert.run(...lead);

  return server;
}

for (const { id: userId, team, role, visible } of users) {
  const label = team + ' ' + role + ' #' + userId;

  test(label + ' lists exactly the permitted leads', async (t) => {
    const { request } = await setup(t);

    const res = await request('/api/leads', { userId });

    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.map(row => row.id).sort((a, b) => a - b),
      visible
    );
  });

  test(label + ' reads only permitted lead details and notes', async (t) => {
    const { request } = await setup(t);

    for (const [id] of leads) {
      const res = await request('/api/leads/' + id, { userId });

      if (visible.includes(id)) {
        assert.equal(res.status, 200);
        assert.equal(res.body.id, id);
        assert.ok(Array.isArray(res.body.notes));
      } else {
        assert.ok(
          [403, 404].includes(res.status),
          'Lead ' + id + ' returned ' + res.status
        );

        assert.equal(res.body?.notes, undefined);
        assert.equal(res.body?.email, undefined);
      }
    }
  });

  test(label + ' adds notes only to permitted leads', async (t) => {
    const { db, request } = await setup(t);

    const saved = db.prepare(
      'SELECT author_id, content FROM notes WHERE lead_id = ?'
    );

    for (const [id] of leads) {
      const res = await request('/api/leads/' + id + '/notes', {
        method: 'POST',
        userId,
        body: { text: 'Called' },
      });

      const notes = saved.all(id);

      if (visible.includes(id)) {
        assert.equal(res.status, 201);
        assert.equal(notes.length, 1);
        assert.equal(notes[0].author_id, userId);
        assert.equal(notes[0].content, 'Called');
      } else {
        assert.equal(
          notes.length,
          0,
          'Unexpected note on lead ' + id + ' (HTTP ' + res.status + ')'
        );

        assert.ok([403, 404].includes(res.status));
      }
    }
  });
}