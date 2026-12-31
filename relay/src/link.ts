// The live link between a tenant's own devices (GET /v1/link, WebSocket). One device asks another
// to do something ("call") and gets the answer ("result").
// The hub only passes frames on: it stores none of them, and a call to a device that is not
// connected fails at once ("gone"), so no order waits here and runs hours later.
// Only the full relay secret opens a link. A device key for one Space never does.
// What a device agrees to do is its own list (src-tauri/src/remote.rs), not the relay's.
// Pure helpers here so test-link.mjs can run them without workerd.

/** The largest frame passed on (a diff or a terminal screen fits; a file does not). */
export const LINK_FRAME_MAX = 256 * 1024;
/** Devices linked at the same time in one tenant. */
export const LINK_DEVICE_MAX = 64;
/** Close codes. */
export const LINK_REPLACED = 4001;
export const LINK_BAD_FRAME = 4002;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const OP_RE = /^[a-z][A-Za-z.]{0,63}$/;

export interface LinkDevice {
  deviceId: string;
  name: string;
  platform: string;
  /** Answers calls (a computer). A phone only makes them. */
  serves: boolean;
  /** Told when a Space or a conversation changes, so it can read again. */
  watch: boolean;
  since: number;
}

export type LinkFrame =
  | { t: "call"; id: string; to: string; op: string; params: Record<string, unknown> }
  | { t: "result"; id: string; to: string; ok: boolean; result?: unknown; error?: string }
  | { t: "who" };

function label(raw: string | null, max: number, fallback: string): string {
  const text = Array.from((raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim()).slice(0, max).join("");
  return text || fallback;
}

/** Who is linking, from the address. Throws with a sentence for the caller. */
export function parseLinkDevice(q: URLSearchParams, now: number): LinkDevice {
  const deviceId = q.get("device") ?? "";
  if (!ID_RE.test(deviceId)) throw new Error("Invalid device ID.");
  return {
    deviceId,
    name: label(q.get("name"), 80, "Device"),
    platform: label(q.get("platform"), 24, "unknown"),
    serves: q.get("serves") === "1",
    watch: q.get("watch") === "1",
    since: now,
  };
}

/** One frame a device sent. Unknown fields are dropped, so nothing unchecked is passed on. */
export function parseLinkFrame(raw: unknown): LinkFrame {
  if (typeof raw !== "string") throw new Error("Send text frames.");
  // Bytes, not characters: Thai text is three bytes a letter.
  if (raw.length > LINK_FRAME_MAX || new TextEncoder().encode(raw).length > LINK_FRAME_MAX) throw new Error("This frame is too large.");
  let f: Record<string, unknown>;
  try {
    f = JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON.");
  }
  if (!f || typeof f !== "object" || Array.isArray(f)) throw new Error("Invalid frame.");
  if (f.t === "who") return { t: "who" };
  const { id, to } = f;
  if (typeof id !== "string" || !ID_RE.test(id)) throw new Error("Invalid call ID.");
  if (typeof to !== "string" || !ID_RE.test(to)) throw new Error("Invalid device ID.");
  switch (f.t) {
    case "call": {
      if (typeof f.op !== "string" || !OP_RE.test(f.op)) throw new Error("Invalid action.");
      const params = f.params ?? {};
      if (typeof params !== "object" || Array.isArray(params)) throw new Error("Invalid parameters.");
      return { t: "call", id, to, op: f.op, params: params as Record<string, unknown> };
    }
    case "result":
      return f.ok === true
        ? { t: "result", id, to, ok: true, result: f.result ?? null }
        : { t: "result", id, to, ok: false, error: typeof f.error === "string" ? f.error.slice(0, 2000) : "It did not work." };
    default:
      throw new Error("Unknown frame.");
  }
}

/** What the other device receives: the sender is written by the hub, never read from the frame. */
export function forwarded(frame: Exclude<LinkFrame, { t: "who" }>, from: LinkDevice): string {
  const { to: _to, ...rest } = frame;
  return JSON.stringify({ ...rest, from: from.deviceId, fromName: from.name });
}

/** The devices a phone can choose from. */
export function linkList(devices: LinkDevice[]): string {
  const rows = devices
    .map(({ deviceId, name, platform, serves }) => ({ deviceId, name, platform, serves }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  return JSON.stringify({ t: "devices", devices: rows });
}
