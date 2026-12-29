// Editing and deleting a whole Space (PATCH / DELETE /v1/spaces/:id), shared by SpaceHub
// routes. No imports, so the unit tests (test-spaces.mjs) run these rules under plain Node.

/** The Space colors the desktop offers; "" = no color (the default). */
export const SPACE_COLORS = ["coral", "saffron", "jade", "sky", "rose", "ink"] as const;
const COLOR_SET = new Set<string>(SPACE_COLORS);
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
export const NAME_MAX = 80;
export const ICON_MAX = 3;
export const DESCRIPTION_MAX = 500;

/** Initials for a Space icon: first letters of the first two words, or the first two letters. */
export function spaceInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "SP";
}

/** The brief a new Space gets when the desktop sends none (createSpace). */
export function defaultBriefPrefix(name: string): string {
  return `Space "${name}" · `;
}

/**
 * Blind user 2 (#9): what else a rename changes. An icon that is still the initials of the old
 * name (the relay stores initials when none was typed) follows the new name, and so does the
 * default brief's `Space "<name>"` opening; a typed icon or a hand-written brief stays.
 * `iconSent` is true when the same PATCH sets the icon itself.
 */
export function renameFollowups(
  old: { name: string; icon: string; brief: string },
  newName: string,
  iconSent: boolean,
): { icon?: string; brief?: string } {
  const out: { icon?: string; brief?: string } = {};
  if (newName === old.name) return out;
  if (!iconSent && old.icon === spaceInitials(old.name)) out.icon = spaceInitials(newName);
  const prefix = defaultBriefPrefix(old.name);
  if (old.brief.startsWith(prefix)) out.brief = defaultBriefPrefix(newName) + old.brief.slice(prefix.length);
  return out;
}

/** A stored color: one from the list, else none. */
export function spaceColorOf(value: unknown): string {
  return typeof value === "string" && COLOR_SET.has(value) ? value : "";
}

/** The fields one PATCH changes. `icon: ""` asks for initials of the (new) name. */
export interface SpacePatch {
  name?: string;
  icon?: string;
  color?: string;
  description?: string;
  doneIssue?: string;
}

export type SpacePatchResult = { patch: SpacePatch } | { error: string };

const present = (payload: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(payload, key) && payload[key] !== undefined && payload[key] !== null;

/**
 * Checks a PATCH /v1/spaces/:id body: any of name, icon, color, description, settings (at
 * least one). `doneIssues` is the set of valid `settings.doneIssue` values. The settings-only
 * answers of the W3 relay stay as they were for a body that only sends settings.
 */
export function parseSpacePatch(payload: Record<string, unknown>, doneIssues: Set<string>): SpacePatchResult {
  const patch: SpacePatch = {};
  const fields = ["name", "icon", "color", "description"].filter((key) => present(payload, key));
  if (!fields.length && !present(payload, "settings")) {
    return { error: "Send a Space field to change: name, icon, color, description or settings." };
  }
  for (const key of fields) {
    if (typeof payload[key] !== "string") return { error: `${key} must be text.` };
  }
  if (present(payload, "name")) {
    const name = String(payload.name).trim();
    if (!name || name.length > NAME_MAX || CONTROL_RE.test(name)) {
      return { error: `Space name must be 1 to ${NAME_MAX} characters on one line.` };
    }
    patch.name = name;
  }
  if (present(payload, "icon")) {
    const icon = String(payload.icon).trim();
    if (Array.from(icon).length > ICON_MAX || CONTROL_RE.test(icon)) {
      return { error: `Space icon is up to ${ICON_MAX} characters.` };
    }
    patch.icon = icon.toUpperCase();
  }
  if (present(payload, "color")) {
    const color = String(payload.color).trim();
    if (color && !COLOR_SET.has(color)) {
      return { error: `Space color is one of ${SPACE_COLORS.join(", ")}, or none.` };
    }
    patch.color = color;
  }
  if (present(payload, "description")) {
    const description = String(payload.description).trim();
    if (description.length > DESCRIPTION_MAX || description.includes("\u0000")) {
      return { error: `Space description is up to ${DESCRIPTION_MAX} characters.` };
    }
    patch.description = description;
  }
  if (present(payload, "settings")) {
    const settings = payload.settings;
    if (typeof settings !== "object" || Array.isArray(settings)) {
      return { error: "Send the Space settings to change." };
    }
    const done = (settings as Record<string, unknown>).doneIssue;
    if (typeof done !== "string" || !doneIssues.has(done)) {
      return { error: "doneIssue is ask or close." };
    }
    patch.doneIssue = done;
  }
  return { patch };
}

/** DELETE /v1/spaces/:id: the typed confirmation must be the exact Space name. */
export function deleteConfirmed(payload: Record<string, unknown>, name: string): boolean {
  return typeof payload.confirm === "string" && payload.confirm.trim() === name;
}

/** Every SpaceHub table keyed by `space_id` (besides `spaces` itself, keyed by `id`). */
export const SPACE_TABLES = [
  "channel_message_meta",
  "channels",
  "space_files",
  "space_file_versions",
  "space_issues",
  "space_board_cards",
  "space_card_activity",
  "space_card_pictures",
  "space_card_picture_chunks",
  "space_devices",
] as const;
