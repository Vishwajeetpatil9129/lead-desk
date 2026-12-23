import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

test('9 AM IST digest includes exactly the previous IST day on a UTC server', async (t) => {
  const previousTZ = process.env.TZ;
  process.env.TZ = 'UTC';

  t.after(() => {
    if (previousTZ === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = previousTZ;
    }
  });

  const server = await startTestServer({
    clock: () => new Date('2026-12-23T09:00:00+05:30'),
  });

  t.after(() => server.close());

  const insert = server.db.prepare(
    'INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, ?, ?)'
  );

  for (const [name, localTime] of [
    ['Before', '2026-12-21T23:59:59.999'],
    ['Midnight', '2026-12-22T00:00:00'],
    ['Early', '2026-12-22T01:15:00'],
    ['Late', '2026-12-22T23:45:00'],
    ['Last', '2026-12-22T23:59:59.999'],
    ['After', '2026-12-23T00:00:00'],
  ]) {
    insert.run(
      name,
      'test@example.com',
      'Hello',
      new Date(localTime + '+05:30').toISOString()
    );
  }

  const res = await server.request('/api/internal/digest', {
    method: 'POST',
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.date, '2026-12-22');

  assert.deepEqual(
    res.body.leads.map((lead) => lead.name),
    ['Midnight', 'Early', 'Late', 'Last']
  );
});