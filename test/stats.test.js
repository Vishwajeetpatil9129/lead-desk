import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

test('Leads today stays consistent across API instances sharing the same database', async (t) => {
  const clock = () => new Date('2026-12-23T12:00:00+05:30');

  const a = await startTestServer({ clock });
  t.after(() => a.close());

  const b = await startTestServer({
    clock,
    db: a.db,
  });
  t.after(() => b.close());

  const lead = await a.request('/api/leads', {
    method: 'POST',
    body: {
      name: 'Test',
      email: 'test@example.com',
      message: 'Hello',
    },
  });

  assert.equal(lead.status, 201);

  // SQLite uses its own clock for created_at.
  // Align it with the test date.
  a.db.prepare(
    'UPDATE leads SET created_at = ? WHERE id = ?'
  ).run(clock().toISOString(), lead.body.id);

  const first = await a.request('/api/stats');
  const next = await b.request('/api/stats');

  assert.equal(first.status, 200);
  assert.equal(next.status, 200);

  assert.equal(first.body.leadsToday, 1);
  assert.equal(next.body.leadsToday, 1);
});

test('Leads today resets at IST midnight without another submission', async (t) => {
  let now = new Date('2026-12-23T23:59:59.999+05:30');

  const server = await startTestServer({
    clock: () => now,
  });

  t.after(() => server.close());

  const lead = await server.request('/api/leads', {
    method: 'POST',
    body: {
      name: 'Test',
      email: 'test@example.com',
      message: 'Hello',
    },
  });

  assert.equal(lead.status, 201);

  server.db.prepare(
    'UPDATE leads SET created_at = ? WHERE id = ?'
  ).run(now.toISOString(), lead.body.id);

  const before = await server.request('/api/stats');
  assert.equal(before.body.leadsToday, 1);

  now = new Date('2026-12-24T00:00:00+05:30');

  const after = await server.request('/api/stats');
  assert.equal(after.body.leadsToday, 0);
});