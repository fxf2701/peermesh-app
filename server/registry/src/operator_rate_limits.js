const { rateKey } = require('./operator_http_security');
function migrateOperatorRateLimits(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS operator_rate_limits (
    bucket_key TEXT PRIMARY KEY NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL CHECK(attempts > 0)
  ); CREATE INDEX IF NOT EXISTS idx_operator_rate_expiry ON operator_rate_limits(expires_at);`);
}
function createOperatorRateLimits(db) {
  const get = db.prepare('SELECT expires_at, attempts FROM operator_rate_limits WHERE bucket_key = ?');
  const upsert = db.prepare(`INSERT INTO operator_rate_limits(bucket_key, expires_at, attempts) VALUES (?, ?, 1)
    ON CONFLICT(bucket_key) DO UPDATE SET expires_at=excluded.expires_at, attempts=1`);
  const increment = db.prepare('UPDATE operator_rate_limits SET attempts=attempts+1 WHERE bucket_key=?');
  const count = db.prepare('SELECT count(*) AS n FROM operator_rate_limits');
  const prune = db.prepare('DELETE FROM operator_rate_limits WHERE bucket_key IN (SELECT bucket_key FROM operator_rate_limits WHERE expires_at <= ? ORDER BY expires_at LIMIT 500)');
  const consume = db.transaction((rules, now) => {
    for (const [scope, subject, limit, seconds] of rules) {
      const key = rateKey(scope, subject);
      const row = get.get(key);
      if (row && row.expires_at > now) {
        if (row.attempts >= limit) return { ok: false, retryAfter: row.expires_at - now };
        increment.run(key);
      } else {
        if (!row && count.get().n >= 20000) {
          prune.run(now);
          if (count.get().n >= 20000) return { ok: false, retryAfter: 60 };
        }
        upsert.run(key, now + seconds);
      }
    }
    return { ok: true };
  });
  return { consume: (rules, now) => consume.immediate(rules, now), prune: now => prune.run(now).changes };
}
module.exports = { migrateOperatorRateLimits, createOperatorRateLimits };
