// Only digests cross into the tenant's Durable Object. One row per code;
// an atomic transition installs exactly one independent, Space-scoped key.
export const deviceSchema = `
  CREATE TABLE IF NOT EXISTS device_invites (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL,
    inviter TEXT NOT NULL, label TEXT NOT NULL, expires INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0, device_hash TEXT UNIQUE, minted_by TEXT
  );
  CREATE INDEX IF NOT EXISTS device_invites_space ON device_invites(space_id);
  CREATE TABLE IF NOT EXISTS joined_devices (
    id TEXT PRIMARY KEY REFERENCES device_invites(id) ON DELETE CASCADE,
    label TEXT NOT NULL, joined_at INTEGER NOT NULL, last_seen INTEGER NOT NULL
  );
`;

export type InviteAction =
  | { op: "mint"; hash: string; inviter: string; label: string; caller: string | null }
  | { op: "revoke"; id: string; caller: string | null }
  | { op: "preview"; hash: string }
  | { op: "redeem"; hash: string; deviceHash: string; device: string };

const day = 86_400_000;
const reply = (status: number, body: object) => ({ status, bodyJson: JSON.stringify(body) });

export function deviceInvite(sql: SqlStorage, space: string, action: InviteAction, now: number) {
  const invalid = () => reply(404, { error: "Invalid device invite code." });
  const row = sql.exec("SELECT name FROM spaces WHERE id = ?", space).toArray()[0];
  if (!row) return invalid();
  const issuer = (id: string) => sql.exec(`SELECT d.label FROM joined_devices d
    JOIN device_invites i ON i.id=d.id WHERE d.id=? AND i.space_id=? AND i.revoked=0`,id,space).toArray()[0];
  if (action.op === "mint") {
    const inviter = action.caller ? issuer(action.caller)?.label : action.inviter;
    if (!inviter) return reply(403, { error: "Device access revoked." });
    if (!validLabel(action.label)) return reply(400, { error: "Invalid relay label." });
    const count = sql.exec(`SELECT count(*) AS n FROM device_invites
      WHERE space_id=? AND minted_by IS ? AND revoked=0 AND device_hash IS NULL AND expires>?`,
      space, action.caller, now).toArray()[0];
    if (Number(count.n) >= 20) return reply(429, { error: "Too many active device invites." });
    // Keep expired codes briefly to explain failures. Redeemed rows are the key registry.
    sql.exec("DELETE FROM device_invites WHERE space_id=? AND device_hash IS NULL AND expires < ?", space, now - 30 * day);
    const id = crypto.randomUUID(), expiresAt = now + day;
    sql.exec("INSERT INTO device_invites(id,space_id,token_hash,inviter,label,expires,minted_by) VALUES(?,?,?,?,?,?,?)",
      id, space, action.hash, inviter, action.label, expiresAt, action.caller);
    return reply(200, { id, expiresAt });
  }
  const revoking = action.op === "revoke";
  const item = sql.exec(`SELECT id,inviter,label,expires,revoked,minted_by,device_hash IS NOT NULL AS used
    FROM device_invites WHERE space_id=? AND ${revoking ? "id" : "token_hash"}=?`,
    space, revoking ? action.id : action.hash).toArray()[0];
  if (!item) return invalid();
  if (action.op === "revoke" && action.caller && action.caller !== item.minted_by) {
    return reply(403, { error: "Cancel only your own codes." });
  }
  if (item.used) return reply(409, { error: "Device invite already used." });
  if (item.revoked || (item.minted_by && !issuer(String(item.minted_by)))) {
    return reply(410, { error: "Device invite revoked." });
  }
  if (Number(item.expires) <= now) return reply(410, { error: "Device invite expired." });
  if (revoking) {
    sql.exec("UPDATE device_invites SET revoked=1 WHERE id=?", item.id);
    return reply(200, { revoked: true });
  }
  if (!validLabel(item.label)) return invalid();
  if (action.op === "redeem") {
    sql.exec("INSERT INTO joined_devices VALUES(?,?,?,?)", item.id, action.device, now, now);
    sql.exec("UPDATE device_invites SET device_hash=? WHERE id=?", action.deviceHash, item.id);
    return reply(200, { spaceId: space, label: item.label, deviceId: item.id });
  }
  const channels = sql.exec("SELECT name,kind FROM channels WHERE space_id=? AND archived_at IS NULL ORDER BY position", space).toArray();
  const members = sql.exec(`SELECT device_name AS name,
    CASE WHEN json_valid(agents_json) THEN json_array_length(agents_json) ELSE 0 END AS agents
    FROM space_devices WHERE space_id=? ORDER BY last_seen DESC`, space).toArray();
  const agentCount = members.reduce((total, m) => total + Number(m.agents || 0), 0);
  return reply(200, { spaceId: space, name: row.name, inviter: item.inviter, inviterVerified: false, label: item.label,
    expiresAt: item.expires, channels, members, agentCount });
}

function validLabel(value: unknown) {
  return typeof value === "string" && !!value.trim() && !value.includes("\0") && Array.from(value).length <= 80;
}
