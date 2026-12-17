// The label Claude Code's context-alarm mod sets on its terminal:
// claude.cache = expiresAt,ttlMs,tokens,contextLevel
export function parseCache(label) {
  const [expiresAt, ttl, tokens, context] = (label ?? "").split(",");
  if (!(Number(expiresAt) > 0 && Number(ttl) > 0)) return null;
  return { expiresAt: Number(expiresAt), ttl: Number(ttl), tokens: Number(tokens), context };
}

// The same steps as in Claude Code: the last sixth, then the last twentieth.
export function cacheState({ expiresAt, ttl }, now) {
  const left = expiresAt - now;
  if (left <= 0) return { level: "expired", text: "expired" };
  const text = left > 60_000 ? `${Math.ceil(left / 60_000)} min` : "<1 min";
  return { level: left <= ttl / 20 ? "alarm" : left <= ttl / 6 ? "warn" : "ok", text };
}
