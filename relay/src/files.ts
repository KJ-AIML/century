// Chat attachments (images and files) stored in a CenturyRoom: the pure rules, unit-tested in
// test-files.mjs without workerd. Files are untrusted: the declared type must be on the
// allow-list and match the file's first bytes, names lose any path, and nothing is ever served
// as HTML, SVG or script.

export const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB per file
export const MAX_ROOM_FILE_BYTES = 200 * 1024 * 1024; // 200 MiB per room
export const FILE_CHUNK_BYTES = 512 * 1024; // DO SQLite rows stay well under 1 MB
export const MAX_ATTACHMENTS = 8;
const NAME_MAX = 120;

export const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const OPENXML = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

/** Every type a room accepts; anything else is a 415. */
export const FILE_MIMES = new Set([
  ...IMAGE_MIMES,
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/zip",
  OPENXML.docx,
  OPENXML.xlsx,
  OPENXML.pptx,
  "application/octet-stream",
]);

/** `image/png; charset=x` -> `image/png` (lowercase, no parameters). */
export function baseMime(raw: string | null | undefined): string {
  return String(raw || "").split(";")[0].trim().toLowerCase();
}

function startsWith(bytes: Uint8Array, prefix: number[], at = 0): boolean {
  if (bytes.length < at + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (bytes[at + i] !== prefix[i]) return false;
  return true;
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** Whether the first bytes are what `mime` says. Text, JSON and octet-stream have no magic. */
export function magicMatches(mime: string, bytes: Uint8Array): boolean {
  switch (mime) {
    case "image/png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "image/gif":
      return startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"));
    case "image/webp":
      return startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8);
    case "application/pdf":
      return startsWith(bytes, ascii("%PDF-"));
    case "application/zip":
    case OPENXML.docx:
    case OPENXML.xlsx:
    case OPENXML.pptx:
      return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]);
    default:
      return FILE_MIMES.has(mime);
  }
}

export function kindOf(mime: string): "image" | "file" {
  return IMAGE_MIMES.has(mime) ? "image" : "file";
}

const CONTROL = /[\u0000-\u001f\u007f]/g;

/**
 * A display name from the `x-file-name` header (URL-encoded): no directories, no control
 * characters, no leading dots, 120 characters at most. Falls back to "file".
 */
export function cleanFileName(raw: string | null | undefined): string {
  let name = String(raw || "");
  try {
    name = decodeURIComponent(name);
  } catch {
    // Keep the raw text; it is cleaned below.
  }
  name = name.replace(CONTROL, "");
  const parts = name.split(/[\\/]/);
  name = (parts[parts.length - 1] || "").trim().replace(/^\.+/, "").trim();
  if ([...name].length > NAME_MAX) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 11 ? name.slice(dot) : "";
    name = [...name.slice(0, name.length - ext.length)].slice(0, NAME_MAX - ext.length).join("") + ext;
  }
  return name || "file";
}

/** What a GET serves: images inline with their type; everything else as a download. */
export function serveHeaders(mime: string, name: string): Record<string, string> {
  const headers: Record<string, string> = {
    "cache-control": "private, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
  };
  if (IMAGE_MIMES.has(mime)) {
    headers["content-type"] = mime;
    return headers;
  }
  // Text never goes out as HTML or script: plain text, or bytes.
  const served =
    mime.startsWith("text/") ? "text/plain; charset=utf-8" : FILE_MIMES.has(mime) ? mime : "application/octet-stream";
  headers["content-type"] = served;
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  headers["content-disposition"] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  return headers;
}

export interface StoredFile {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface Attachment {
  id: string;
  kind: "image" | "file";
  name: string;
  mime: string;
  size: number;
  w?: number;
  h?: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dimension(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 100_000 ? v : undefined;
}

/**
 * A message's `attachments` checked against the room's stored files: at most 8, each one a
 * file of this room (its type and size come from the room, not the post). Returns the
 * normalized list, or an error message.
 */
export function normalizeAttachments(
  raw: unknown,
  lookup: (id: string) => StoredFile | null,
): Attachment[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return "Invalid attachments.";
  if (raw.length > MAX_ATTACHMENTS) return `At most ${MAX_ATTACHMENTS} attachments per message.`;
  const out: Attachment[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return "Invalid attachment.";
    const a = item as Record<string, unknown>;
    const id = typeof a.id === "string" ? a.id.trim().toLowerCase() : "";
    if (!UUID_RE.test(id)) return "Invalid attachment ID.";
    if (seen.has(id)) continue;
    seen.add(id);
    const stored = lookup(id);
    if (!stored) return "Attachment not found in this room.";
    const kind = kindOf(stored.mime);
    const name = typeof a.name === "string" && a.name.trim() ? cleanFileName(encodeURIComponent(a.name)) : stored.name;
    const entry: Attachment = { id, kind, name, mime: stored.mime, size: stored.size };
    if (kind === "image") {
      const w = dimension(a.w);
      const h = dimension(a.h);
      if (w && h) {
        entry.w = w;
        entry.h = h;
      }
    }
    out.push(entry);
  }
  return out;
}

/** Files one delete call may name (a room holds 200 MB, so a few calls empty any room). */
export const MAX_DELETE_FILES = 500;

/** The file IDs of a delete call, lowercase and without repeats, or an error message. */
export function deleteIds(raw: unknown): string[] | string {
  if (!Array.isArray(raw) || !raw.length) return "Choose the files to delete.";
  if (raw.length > MAX_DELETE_FILES) return `Delete at most ${MAX_DELETE_FILES} files at a time.`;
  const out = new Set<string>();
  for (const item of raw) {
    const id = typeof item === "string" ? item.trim().toLowerCase() : "";
    if (!UUID_RE.test(id)) return "Invalid file ID.";
    out.add(id);
  }
  return [...out];
}

/** Who deleted a file, as people see it: one line, 80 characters, "" when nobody is named. */
export function deletedBy(raw: unknown): string {
  return typeof raw === "string" ? Array.from(raw.replace(CONTROL, " ").trim()).slice(0, 80).join("").trim() : "";
}

export interface FilePost {
  author: string;
  messageId: string;
}

/** The first post that carries each attachment: `rows` are messages in order, oldest first. */
export function firstPosts(rows: Iterable<{ id: string; author: string; attachments: string }>): Map<string, FilePost> {
  const out = new Map<string, FilePost>();
  for (const row of rows) {
    let list: unknown;
    try {
      list = JSON.parse(row.attachments);
    } catch {
      continue;
    }
    for (const item of Array.isArray(list) ? list : []) {
      const id = item && typeof item === "object" ? (item as { id?: unknown }).id : null;
      if (typeof id === "string" && !out.has(id)) out.set(id, { author: row.author, messageId: row.id });
    }
  }
  return out;
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  let out = "";
  for (const b of digest) out += b.toString(16).padStart(2, "0");
  return out;
}
