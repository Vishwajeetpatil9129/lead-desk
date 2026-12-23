export function createMailer(db, { delayMs = 25 } = {}) {
  return {
    async send({ to, subject, body }) {
      await new Promise(
        (resolve) => setTimeout(resolve, delayMs)
      );

      enqueueEmail(db, { to, subject, body });
    },
  };
}

// Synchronous so a lead and its outgoing email can commit together.
export function enqueueEmail(db, { to, subject, body }) {
  db.prepare(`
    INSERT INTO outbox (to_addr, subject, body)
    VALUES (?, ?, ?)
  `).run(to, subject, body);
}