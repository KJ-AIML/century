// Channel management rules shared by the SpaceHub and the routes in index.ts (W2 channels).
// Pure functions only (no Workers imports) so `node test-channels.mjs` can run them directly.
//
// Name rules (the same in src-tauri/src/space_channels.rs and ui/channels.js):
//  - lowercase; ASCII letters/digits, "_" and Thai letters/digits are kept;
//  - every other run of characters (spaces, punctuation, emoji) becomes one "-";
//  - no leading/trailing "-"; at most 48 characters;
//  - at least one letter or digit (ASCII or Thai), so "---" or "!!!" is refused.
// Thai is allowed on purpose: KJ's team names channels in Thai ("ทีม-ออกแบบ").

export const CHANNEL_NAME_MAX = 48;
export const CHANNEL_TOPIC_MAX = 240;
export const MESSAGE_EDIT_MAX = 40_000;
export const PIN_LIMIT = 50;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

// Thai consonants, vowels, tone marks and digits (no currency sign or punctuation).
const THAI = "ก-ฺเ-๎๐-๙";
const DROP_RE = new RegExp(`[^a-z0-9_${THAI}]+`, "gu");
const HAS_WORD_RE = new RegExp(`[a-z0-9ก-ฮ๐-๙]`, "u");

/** "Backend API!" -> "backend-api", "ทีม ออกแบบ" -> "ทีม-ออกแบบ"; "" when nothing usable is left. */
export function channelSlug(raw: string): string {
  const lowered = String(raw ?? "").normalize("NFC").toLowerCase();
  const dashed = lowered.replace(DROP_RE, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  const clipped = Array.from(dashed).slice(0, CHANNEL_NAME_MAX).join("").replace(/-+$/g, "");
  return HAS_WORD_RE.test(clipped) ? clipped : "";
}

/** Error text for a requested channel name, or null when `channelSlug` gives a usable name. */
export function channelNameError(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return "Channel name is required.";
  if (raw.length > 80 || CONTROL_RE.test(raw)) return "Channel names are one line of at most 48 characters.";
  if (!channelSlug(raw)) return "Use letters or digits in the channel name (a-z, 0-9, Thai, - and _).";
  return null;
}

/** Topic: one line, at most 240 characters; null when the value is not a usable topic. */
export function channelTopic(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const topic = raw.replace(/\r?\n/g, " ").trim();
  if (CONTROL_RE.test(topic) || Array.from(topic).length > CHANNEL_TOPIC_MAX) return null;
  return topic;
}

/**
 * New channel order: the requested ids first (in that order), then every other channel in its
 * current order. Unknown or repeated ids make the request invalid (null).
 */
export function orderedIds(current: string[], requested: unknown): string[] | null {
  if (!Array.isArray(requested) || requested.length === 0 || requested.length > 500) return null;
  const known = new Set(current);
  const seen = new Set<string>();
  for (const id of requested) {
    if (typeof id !== "string" || !known.has(id) || seen.has(id)) return null;
    seen.add(id);
  }
  return [...(requested as string[]), ...current.filter((id) => !seen.has(id))];
}

/** What the channel room knows about one message (CenturyRoom.messageInfo). */
export interface MessageInfo {
  found: boolean;
  /** Devices that may have written it: the stored device, the session's device, or a same-named human. */
  deviceIds: string[];
  author: string;
  excerpt: string;
  createdAt: number;
}

/** Only the device that posted a message may edit or delete it. */
export function ownsMessage(info: MessageInfo, deviceId: unknown): boolean {
  return info.found && typeof deviceId === "string" && deviceId.length > 0 && info.deviceIds.includes(deviceId);
}

/** Edited text: non-empty, at most 40 000 characters. */
export function editedBody(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim() || raw.length > MESSAGE_EDIT_MAX) return null;
  return raw;
}

/** One-line excerpt for the pinned bar. */
export function excerptOf(body: string, max = 200): string {
  const line = String(body ?? "").replace(/\s+/g, " ").trim();
  const chars = Array.from(line);
  return chars.length <= max ? line : chars.slice(0, max - 1).join("") + "…";
}

// ---------- turn-taking (docs/team/2026-12-12-loki-turn-taking.md) ----------
// Who answers an unaddressed post in a chat channel. Stored per channel so every device uses
// the same mode; the same checks run in src-tauri/src/store/turns.rs (`checked`).
export const TURN_MODES = ["routed", "mentions", "open", "pipeline"] as const;
export interface ChannelTurns {
  mode: (typeof TURN_MODES)[number];
  pipeline: string[];
  hops: number;
}
const AGENT_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/** A checked `{mode, pipeline, hops}`, or null when it is not a usable setting. */
export function channelTurns(raw: unknown): ChannelTurns | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const mode = TURN_MODES.find((m) => m === v.mode);
  if (!mode) return null;
  const list = v.pipeline === undefined ? [] : v.pipeline;
  if (!Array.isArray(list) || list.length > 8 || !list.every((id) => typeof id === "string" && AGENT_ID_RE.test(id))) return null;
  const pipeline = [...new Set(list as string[])];
  if (mode === "pipeline" && !pipeline.length) return null;
  const hops = v.hops === undefined ? 6 : v.hops;
  if (typeof hops !== "number" || !Number.isInteger(hops) || hops < 1 || hops > 20) return null;
  return { mode, pipeline, hops };
}

/** The stored column back to JSON (null for a channel that never had one). */
export function storedTurns(raw: unknown): ChannelTurns | null {
  if (typeof raw !== "string" || !raw) return null;
  try { return channelTurns(JSON.parse(raw)); } catch { return null; }
}
