// W3 perf: one "what changed since my cursor" call per device tick (POST /v1/spaces/sync)
// instead of a detail read, a presence post, a meta read and one room sync per channel.
// Pure helpers here so test-changes.mjs can run them without workerd.

/** Spaces one sync call may ask about (a device's onboarded Spaces plus the sidebar list). */
export const SYNC_SPACE_LIMIT = 32;
/** Heartbeat agents kept per device (same cap as POST presence). */
export const SYNC_AGENT_LIMIT = 20;

export interface SyncHeartbeat {
  wsPath: string;
  agents: unknown[];
}

export interface SyncSpaceRequest {
  id: string;
  /** Last presence fingerprint the device saw; the answer carries devices only when it differs. */
  presence: string;
  heartbeat: SyncHeartbeat | null;
}

export interface SyncRequest {
  deviceId: string;
  deviceName: string;
  platform: string;
  spaces: SyncSpaceRequest[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function text(raw: unknown, max: number): string {
  return typeof raw === "string" ? raw.trim().slice(0, max) : "";
}

/** Validates a sync body; throws with a user-facing message on a bad one. */
export function parseSyncRequest(raw: unknown): SyncRequest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid sync request.");
  const p = raw as Record<string, unknown>;
  const deviceId = text(p.deviceId, 64);
  if (!deviceId || CONTROL_RE.test(deviceId)) throw new Error("Invalid deviceId.");
  if (!Array.isArray(p.spaces) || p.spaces.length > SYNC_SPACE_LIMIT) {
    throw new Error(`Send at most ${SYNC_SPACE_LIMIT} Spaces.`);
  }
  const seen = new Set<string>();
  const spaces: SyncSpaceRequest[] = [];
  for (const item of p.spaces) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const id = text(s.id, 64);
    if (!UUID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    let heartbeat: SyncHeartbeat | null = null;
    if (s.heartbeat && typeof s.heartbeat === "object" && !Array.isArray(s.heartbeat)) {
      const h = s.heartbeat as Record<string, unknown>;
      heartbeat = {
        wsPath: text(h.wsPath, 240),
        agents: Array.isArray(h.agents) ? h.agents.slice(0, SYNC_AGENT_LIMIT) : [],
      };
    }
    spaces.push({ id, presence: text(s.presence, 32), heartbeat });
  }
  return {
    deviceId,
    deviceName: text(p.deviceName, 80) || "Device",
    platform: text(p.platform, 24) || "unknown",
    spaces,
  };
}

/** FNV-1a 32-bit, hex. Enough to tell "same as last time" for small presence lists. */
export function fingerprint(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export interface PresenceRow {
  deviceId: string;
  deviceName: string;
  platform: string;
  wsPath: string;
  agentsJson: string;
  lastSeen: number;
}

export interface PresenceDevice {
  deviceId: string;
  deviceName: string;
  online: boolean;
  lastSeen: number;
  agents: Array<{ id: string; status: string }>;
}

/**
 * What a device shows of the others: who is online and what their agents are doing. The
 * fingerprint ignores `lastSeen` (it moves on every heartbeat) so an idle Space keeps the
 * same fingerprint and the answer stays small.
 */
export function presenceOf(rows: PresenceRow[], now: number, windowMs: number): { fp: string; devices: PresenceDevice[] } {
  const devices = rows
    .map((r) => {
      let raw: unknown = [];
      try {
        raw = JSON.parse(r.agentsJson || "[]");
      } catch {
        raw = [];
      }
      const agents = (Array.isArray(raw) ? raw : [])
        .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === "object")
        .map((a) => ({ id: text(a.id, 64), status: text(a.status, 24) }))
        .filter((a) => a.id);
      return {
        deviceId: r.deviceId,
        deviceName: r.deviceName,
        online: r.lastSeen > now - windowMs,
        lastSeen: r.lastSeen,
        agents,
        key: JSON.stringify([r.deviceId, r.deviceName, r.platform, r.wsPath, r.agentsJson]),
      };
    })
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  const fp = fingerprint(devices.map((d) => d.key + (d.online ? "1" : "0")).join("\n"));
  return { fp, devices: devices.map(({ key, ...d }) => d) };
}
