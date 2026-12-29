// A board card's activity: what people and agents write on it (comments, source links, evidence,
// reviews) and what happened to it (moves, a new assignee). The pure rules; SpaceHub stores the
// rows (unit tests: test-activity.mjs). Texts and links are untrusted: clients escape them.

/** What a person or agent may write. `move` and `assign` are only ever written by the hub. */
export const WRITTEN_KINDS = new Set(["comment", "source", "evidence", "review"]);
export const VERDICTS = new Set(["approved", "changes"]);
export const ACTIVITY_BODY_MAX = 8_000;
export const ACTIVITY_LINKS_MAX = 8;
/** The newest rows one read returns. */
export const ACTIVITY_READ_MAX = 500;
/** What people and agents wrote on one card; a write past it is refused, never a silent delete. */
export const ACTIVITY_CARD_MAX = 2_000;
/** Moves and new assignees one card keeps, the newest. They never use up the room for notes. */
export const ACTIVITY_MOVES_MAX = 500;

/** Pictures on a card (a screenshot as evidence): how many one note takes, how big one may be, and
 *  how much a Space keeps in all. One that no note took within a day is dropped. */
export const NOTE_PICTURES_MAX = 4;
export const PICTURE_BYTES_MAX = 10 * 1024 * 1024;
export const SPACE_PICTURE_BYTES_MAX = 200 * 1024 * 1024;
export const PICTURE_UNUSED_MS = 24 * 60 * 60 * 1000;

export interface ActivityPicture {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface ActivityLink {
  /** An http(s) address, or "" when the link is a file. */
  url: string;
  /** A file of the Space or the repo, relative ("share-resources/a.png", "src/auth.rs"), or "". */
  path: string;
  label: string;
}

export interface Activity {
  id: string;
  kind: string;
  body: string;
  verdict: string;
  links: ActivityLink[];
  /** IDs of pictures uploaded to this card before; the hub fills in the rest. */
  pictures: string[];
  author: string;
  authorId: string;
  device: string;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const cut = (text: string, max: number) => [...text].slice(0, max).join("");
const line = (value: unknown, max: number) =>
  typeof value === "string" ? cut(value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim(), max) : "";

function httpUrl(value: string): string {
  try {
    const url = new URL(value);
    // No user:password@ addresses: they hide where a link goes, and may carry a secret.
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

/** A relative path without "..", a drive letter, a scheme or a backslash. */
function plainPath(value: string): string {
  if (!value || value.length > 400 || value.startsWith("/") || /[\\\u0000-\u001f\u007f]|^[A-Za-z][\w+.-]*:/.test(value)) return "";
  return value.split("/").every((part) => part && part !== "." && part !== "..") ? value : "";
}

/** The row to store, or an error message for a 400. */
export function checkedActivity(payload: Record<string, unknown>): Activity | string {
  const kind = typeof payload.kind === "string" ? payload.kind : "";
  if (!WRITTEN_KINDS.has(kind)) return "Use comment, source, evidence or review.";
  if (payload.body !== undefined && typeof payload.body !== "string") return "The text must be text.";
  const body = String(payload.body ?? "").replace(CONTROL, "").trim();
  if ([...body].length > ACTIVITY_BODY_MAX) return `Keep the text to ${ACTIVITY_BODY_MAX} characters.`;
  const verdict = payload.verdict === undefined || payload.verdict === "" ? "" : payload.verdict;
  if (typeof verdict !== "string" || (verdict && !VERDICTS.has(verdict))) return "A review is approved or changes.";
  if ((kind === "review") !== Boolean(verdict)) return kind === "review" ? "A review is approved or changes." : "Only a review has a verdict.";
  if (verdict === "changes" && !body) return "Say what to change.";
  const raw = payload.links ?? [];
  if (!Array.isArray(raw)) return "The links must be a list.";
  if (raw.length > ACTIVITY_LINKS_MAX) return `At most ${ACTIVITY_LINKS_MAX} links.`;
  const links: ActivityLink[] = [];
  for (const item of raw) {
    const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const url = typeof row.url === "string" ? httpUrl(row.url.trim()) : "";
    const path = !url && typeof row.path === "string" ? plainPath(row.path.trim()) : "";
    if (!url && !path) return "Each link needs an http(s) address or a path inside the project.";
    if (url.length > 2_000) return "That address is too long.";
    links.push({ url, path, label: line(row.label, 120) });
  }
  const shown = payload.pictures ?? [];
  if (!Array.isArray(shown)) return "The pictures must be a list.";
  if (shown.length > NOTE_PICTURES_MAX) return `At most ${NOTE_PICTURES_MAX} pictures.`;
  if (!shown.every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id))) return "Invalid picture ID.";
  const pictures = [...new Set(shown as string[])];
  if (kind === "source" && !links.length) return "Add the address or file of the source.";
  if (!body && !links.length && !pictures.length && kind !== "review") return "Write something or add a link.";
  const author = line(payload.author, 80);
  if (!author) return "Say who wrote this.";
  const authorId = typeof payload.authorId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(payload.authorId) ? payload.authorId : "";
  // Its own ID makes sending again after a lost answer give the row it already made.
  const id = typeof payload.id === "string" && /^ca-[A-Za-z0-9-]{8,90}$/.test(payload.id) ? payload.id : "";
  return { id, kind, body, verdict, links, pictures, author, authorId, device: line(payload.device, 80) };
}

/** Who changed a card, for the rows the hub writes itself. */
export function actorOf(payload: Record<string, unknown>): { by: string; byId: string; device: string } {
  return {
    by: line(payload.by, 80),
    byId: typeof payload.byId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(payload.byId) ? payload.byId : "",
    device: line(payload.device, 80),
  };
}

/** A stored row as clients read it. */
export function activityRow(row: Record<string, unknown>) {
  let data: { links?: unknown; pictures?: unknown; from?: unknown; to?: unknown } = {};
  try {
    data = JSON.parse(String(row.data_json || "{}"));
  } catch {
    data = {};
  }
  return {
    id: String(row.id),
    kind: String(row.kind),
    body: String(row.body),
    verdict: String(row.verdict),
    links: Array.isArray(data.links) ? (data.links as ActivityLink[]) : [],
    pictures: Array.isArray(data.pictures) ? (data.pictures as ActivityPicture[]) : [],
    from: String(data.from ?? ""),
    to: String(data.to ?? ""),
    author: String(row.author),
    authorId: String(row.author_id),
    device: String(row.device),
    createdAt: Number(row.created_at),
  };
}
