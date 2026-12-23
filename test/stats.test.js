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