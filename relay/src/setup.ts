// Editable Space setup (docs/team/2026-12-11-loki-editable-setup.md): the chat channels a new
// Space starts with (templates), and the Space-wide parts of setup a PATCH /v1/spaces/:id may
// change: the pinned brief, the required keys (names and descriptions only, never values) and
// the starter folders. Pure functions without imports, so `node test-setup.mjs` runs them under
// plain Node; the channel name rules are passed in (channels.ts) by the SpaceHub.

export const TEMPLATE_CHANNELS_MAX = 10;
export const REQUIRED_KEYS_MAX = 24;
export const KEY_DESCRIPTION_MAX = 200;
export const FOLDERS_MAX = 12;
export const BRIEF_MAX = 1200;
/** The relay connection's own secret: always listed, set by Connect, never edited as a key. */
export const RELAY_KEY = "CENTURY_RELAY_SECRET";
/** The folders a Space syncs files into (every device matches these three names). */
export const SYNCED_FOLDERS = ["docs", "rules", "share-resources"] as const;
/** The work rooms every Space has besides its chat channels (board, issues, resources). */
export const WORK_ROOMS = ["task-board", "issues", "share-resources"] as const;

const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const FOLDER_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

export interface TemplateChannel {
  slug: string;
  topic: string;
}
export interface Credential {
  key: string;
  scope: string;
  required: boolean;
}
export interface SetupPatch {
  pinnedBrief?: string;
  credentials?: Credential[];
  folders?: string[];
}

const present = (payload: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(payload, key) && payload[key] !== undefined && payload[key] !== null;

/**
 * The chat channels of a new Space from `POST /v1/spaces {channels}`: 1 to 10 names (strings or
 * `{name, topic}`), no twins, none named like a work room. No channel is forced: a Space may
 * start with only #onboarding and #news.
 */
export function parseTemplateChannels(
  raw: unknown,
  slugOf: (name: string) => string,
  nameError: (name: unknown) => string | null,
): { channels: TemplateChannel[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > TEMPLATE_CHANNELS_MAX) {
    return { error: `A new Space starts with 1 to ${TEMPLATE_CHANNELS_MAX} chat channels.` };
  }
  const out: TemplateChannel[] = [];
  for (const item of raw) {
    const row = typeof item === "string" ? { name: item } : item;
    if (!row || typeof row !== "object" || Array.isArray(row)) return { error: "Each channel is a name." };
    const name = (row as Record<string, unknown>).name;
    const err = nameError(name);
    if (err) return { error: err };
    const slug = slugOf(String(name));
    if ((WORK_ROOMS as readonly string[]).includes(slug)) return { error: `#${slug} is the name of a work room. Pick another name.` };
    if (out.some((c) => c.slug === slug)) return { error: `#${slug} is in the list twice.` };
    const topicRaw = (row as Record<string, unknown>).topic;
    const topic = typeof topicRaw === "string" ? topicRaw.replace(/[\r\n]+/g, " ").trim().slice(0, 240) : "";
    if (CONTROL_RE.test(topic)) return { error: "A channel topic is one line." };
    out.push({ slug, topic });
  }
  return { channels: out };
}

/** `requiredKeys` -> blueprint credentials: names like OPENAI_API_KEY, a description, required or not. */
export function parseRequiredKeys(raw: unknown): { credentials: Credential[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length > REQUIRED_KEYS_MAX) {
    return { error: `requiredKeys is a list of at most ${REQUIRED_KEYS_MAX} keys.` };
  }
  const out: Credential[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: "Each required key has a name." };
    const row = item as Record<string, unknown>;
    const key = typeof row.key === "string" ? row.key.trim() : "";
    if (!KEY_RE.test(key)) {
      return { error: "Key names use capital letters, digits and _ and start with a letter, like OPENAI_API_KEY." };
    }
    if (key === RELAY_KEY) return { error: `${RELAY_KEY} comes from the relay connection; it is not a Space key.` };
    if (out.some((c) => c.key === key)) return { error: `${key} is in the list twice.` };
    const description = typeof row.description === "string" ? row.description.trim() : "";
    if (description.length > KEY_DESCRIPTION_MAX || CONTROL_RE.test(description)) {
      return { error: `A key description is one line of at most ${KEY_DESCRIPTION_MAX} characters.` };
    }
    out.push({ key, scope: description, required: row.required !== false });
  }
  return { credentials: out };
}

/** The stored credentials: the relay key first (always required, always there), then the Space's keys. */
export function credentialsWithRelay(keys: Credential[]): Credential[] {
  return [{ key: RELAY_KEY, scope: "Cloudflare Space Relay access", required: true }, ...keys];
}

/** Starter folders: lowercase names (letters, digits, - and _), no Windows device names, no twins. */
export function parseFolders(raw: unknown): { folders: string[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length > FOLDERS_MAX) return { error: `folders is a list of at most ${FOLDERS_MAX} names.` };
  const out: string[] = [];
  for (const item of raw) {
    const name = typeof item === "string" ? item.trim() : "";
    if (!FOLDER_RE.test(name) || WINDOWS_RESERVED.test(name)) {
      return { error: "Folder names use lowercase letters, digits, - and _ (up to 40), like design or repos." };
    }
    if (out.includes(name)) return { error: `${name}/ is in the list twice.` };
    out.push(name);
  }
  return { folders: out };
}

/** The setup fields of a PATCH /v1/spaces/:id body (any of pinnedBrief, requiredKeys, folders). */
export function parseSetupPatch(payload: Record<string, unknown>): { patch: SetupPatch } | { error: string } {
  const patch: SetupPatch = {};
  if (present(payload, "pinnedBrief")) {
    if (typeof payload.pinnedBrief !== "string") return { error: "pinnedBrief must be text." };
    const brief = payload.pinnedBrief.replace(/\r\n?/g, "\n").trim();
    if (brief.length > BRIEF_MAX || brief.includes("\u0000")) return { error: `The Space brief is up to ${BRIEF_MAX} characters.` };
    patch.pinnedBrief = brief;
  }
  if (present(payload, "requiredKeys")) {
    const keys = parseRequiredKeys(payload.requiredKeys);
    if ("error" in keys) return keys;
    patch.credentials = keys.credentials;
  }
  if (present(payload, "folders")) {
    const folders = parseFolders(payload.folders);
    if ("error" in folders) return folders;
    patch.folders = folders.folders;
  }
  return { patch };
}

/** True when the body changes one of the Space's own fields (parseSpacePatch's part). */
export function hasSpaceFields(payload: Record<string, unknown>): boolean {
  return ["name", "icon", "color", "description", "settings"].some((key) => present(payload, key));
}

/** The blueprint after a setup patch (other blueprint fields stay as they are). */
export function patchedBlueprint(blueprint: Record<string, unknown>, patch: SetupPatch): Record<string, unknown> {
  const next = { ...blueprint };
  if (patch.credentials) next.credentials = credentialsWithRelay(patch.credentials);
  if (patch.folders) next.folders = patch.folders;
  return next;
}
