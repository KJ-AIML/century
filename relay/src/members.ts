// Channel members for the desktop Members drawer.
//
// GET /v1/spaces/:spaceId/channels/:channelId/members merges two reads:
// the SpaceHub device heartbeats (devices, workspace path, agents on the
// device) and the channel room's member table (agents in the channel).
// Pure functions only, so they can be unit tested without workerd.

export const MEMBERS_ONLINE_WINDOW_MS = 90_000;

export type MemberStatus = "running" | "idle" | "waiting" | "unknown";

export interface HubDevice {
  deviceId: string;
  deviceName: string;
  platform: string;
  wsPath: string;
  agents: unknown[];
  lastSeen: number;
}

/** SpaceHub row as it crosses the Durable Object RPC boundary. */
export interface HubDeviceRow {
  deviceId: string;
  deviceName: string;
  platform: string;
  wsPath: string;
  agentsJson: string;
  lastSeen: number;
}

export function hubDeviceFromRow(row: HubDeviceRow): HubDevice {
  let agents: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(row.agentsJson || "[]");
    agents = Array.isArray(parsed) ? parsed : [];
  } catch {
    agents = [];
  }
  const { agentsJson: _ignored, ...rest } = row;
  return { ...rest, agents };
}

export interface RoomMember {
  id: string;
  deviceId: string;
  device: string;
  platform: string;
  name: string;
  provider: string;
  status: string;
  lastSeen: number;
}

export interface MemberAgent {
  id: string;
  name: string;
  provider: string;
  status: MemberStatus;
  inChannel: boolean;
  lastSeen: number;
  /** Agent profile summary the owning device shares (2026-12-11 agent profiles). */
  role?: string;
  persona?: string;
  instructions?: string;
}

type SharedProfile = Pick<MemberAgent, "role" | "persona" | "instructions">;

/** What a device may share of an agent's profile, and how long each part may be. */
export const PROFILE_LIMITS = { role: 60, persona: 160, instructions: 1500 } as const;

/** The shared profile fields of a heartbeat agent, clipped; absent when empty. */
export function agentProfile(raw: Record<string, unknown>): SharedProfile {
  const out: SharedProfile = {};
  for (const key of ["role", "persona", "instructions"] as const) {
    const value = typeof raw[key] === "string" ? String(raw[key]).trim().slice(0, PROFILE_LIMITS[key]) : "";
    if (value) out[key] = value;
  }
  return out;
}

/** Heartbeat agents as stored: profile fields clipped, anything else kept as the device sent it. */
export function clipHeartbeatAgents(agents: unknown[]): unknown[] {
  return agents.map((a) => {
    if (!a || typeof a !== "object" || Array.isArray(a)) return a;
    const rest: Record<string, unknown> = { ...(a as Record<string, unknown>) };
    delete rest.role;
    delete rest.persona;
    delete rest.instructions;
    return { ...rest, ...agentProfile(a as Record<string, unknown>) };
  });
}

export interface MemberDevice {
  deviceId: string;
  deviceName: string;
  platform: string;
  online: boolean;
  lastSeen: number;
  workspace: { onboarded: boolean; path: string };
  agents: MemberAgent[];
}

export interface ChannelMembers {
  channel: { id: string; name: string };
  fetchedAt: number;
  devices: MemberDevice[];
  /** Feature flags: `agentProfiles` = agents carry role / persona / instructions when shared. */
  features: { agentProfiles: number };
}

/** Century has ten session states; the drawer shows four. */
export function normalizeStatus(raw: unknown): MemberStatus {
  switch (typeof raw === "string" ? raw.trim().toLowerCase() : "") {
    case "working":
    case "running":
      return "running";
    case "ready":
    case "review":
    case "connected":
    case "idle":
      return "idle";
    case "waiting":
      return "waiting";
    default:
      return "unknown";
  }
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function heartbeatAgent(
  raw: unknown,
): ({ id: string; name: string; provider: string; status: string } & SharedProfile) | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const name = str(a.name, 80);
  if (!name) return null;
  return {
    id: str(a.id, 64),
    name,
    provider: str(a.provider, 40),
    status: str(a.status, 24),
    ...agentProfile(a),
  };
}

export function buildChannelMembers(
  channel: { id: string; name: string },
  hubDevices: HubDevice[],
  roomMembers: RoomMember[],
  now: number,
): ChannelMembers {
  const cutoff = now - MEMBERS_ONLINE_WINDOW_MS;
  const inRoom = new Map(roomMembers.map((m) => [m.id, m]));
  const devices = new Map<string, MemberDevice>();

  for (const d of hubDevices) {
    const path = str(d.wsPath, 240);
    const device: MemberDevice = {
      deviceId: d.deviceId,
      deviceName: d.deviceName || "Device",
      platform: d.platform || "unknown",
      online: d.lastSeen > cutoff,
      lastSeen: d.lastSeen,
      workspace: { onboarded: path !== "", path },
      agents: [],
    };
    const seen = new Set<string>();
    for (const raw of d.agents) {
      const a = heartbeatAgent(raw);
      if (!a || (a.id && seen.has(a.id))) continue;
      if (a.id) seen.add(a.id);
      const room = a.id ? inRoom.get(a.id) : undefined;
      device.agents.push({
        id: a.id,
        name: a.name,
        provider: a.provider,
        // The heartbeat is the device's own view, so it wins over the room row.
        status: normalizeStatus(a.status || room?.status),
        inChannel: Boolean(room),
        // W3: rooms sync only when they change, so a channel agent the device still
        // heartbeats is as fresh as that heartbeat.
        lastSeen: room ? Math.max(room.lastSeen, d.lastSeen, 0) : d.lastSeen,
        ...(a.role ? { role: a.role } : {}),
        ...(a.persona ? { persona: a.persona } : {}),
        ...(a.instructions ? { instructions: a.instructions } : {}),
      });
    }
    devices.set(d.deviceId, device);
  }

  // Channel agents not in any heartbeat (device not onboarded on this Space,
  // or heartbeat older than the room sync) still appear under their device.
  for (const m of roomMembers) {
    const known = devices.get(m.deviceId);
    if (known?.agents.some((a) => a.id === m.id)) continue;
    const device =
      known ??
      ({
        deviceId: m.deviceId,
        deviceName: m.device || "Device",
        platform: m.platform || "unknown",
        online: false,
        lastSeen: 0,
        workspace: { onboarded: false, path: "" },
        agents: [],
      } satisfies MemberDevice);
    device.agents.push({
      id: m.id,
      name: m.name,
      provider: m.provider,
      status: normalizeStatus(m.status),
      inChannel: true,
      lastSeen: m.lastSeen,
    });
    if (!known) {
      device.lastSeen = Math.max(device.lastSeen, m.lastSeen);
      devices.set(m.deviceId, device);
    }
  }
  return { channel, fetchedAt: now, devices: [...devices.values()], features: { agentProfiles: 1 } };
}

// ---------- channel member removal (leave, and forgetting a stale member) ----------

/** Same window as the room roster's `online` flag (index.ts ONLINE_WINDOW_MS). */
export const MEMBER_LIVE_WINDOW_MS = 45_000;

export type RemovalVerdict = "remove" | "absent" | "live";

/**
 * Who may take an agent out of a channel room. Every caller already holds the relay
 * secret (an owner action), so this only guards against mistakes:
 * - a device may always remove its own agents (leaving a channel);
 * - another device's agent is removed only when it has not synced within the live window,
 *   e.g. a session left behind by a local reset. A live agent is never removed remotely.
 */
export function removalVerdict(
  member: { deviceId: string; lastSeen: number; removed: boolean } | null,
  callerDeviceId: string,
  now: number,
  deviceSeen: Record<string, number> = {},
): RemovalVerdict {
  if (!member || member.removed) return "absent";
  if (callerDeviceId && member.deviceId === callerDeviceId) return "remove";
  // W3: a device that heartbeats the Space keeps its agents live even when their room has
  // not synced lately (rooms sync only when something changes).
  const seen = Math.max(member.lastSeen, Number(deviceSeen[member.deviceId]) || 0);
  return seen > now - MEMBER_LIVE_WINDOW_MS ? "live" : "remove";
}

/** Drops one agent from a stored heartbeat agent list (bad JSON counts as empty). */
export function forgetHeartbeatAgent(
  agentsJson: string,
  agentId: string,
): { agents: unknown[]; changed: boolean } {
  let agents: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(agentsJson || "[]");
    agents = Array.isArray(parsed) ? parsed : [];
  } catch {
    return { agents: [], changed: false };
  }
  const kept = agents.filter(
    (a) => !(a && typeof a === "object" && (a as Record<string, unknown>).id === agentId),
  );
  return { agents: kept, changed: kept.length !== agents.length };
}

// ---------- Space description ----------

export const DEFAULT_SPACE_DESCRIPTION =
  "Cross-device AI agent Space with standardized workspace starter kit.";

/** A missing or blank description (the desktop form sends "") gets the default. */
export function spaceDescription(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  return text ? text.slice(0, 320) : DEFAULT_SPACE_DESCRIPTION;
}
