import { DurableObject } from "cloudflare:workers";
import { anchorJson } from "./anchor";
export { SpaceHub } from "./space-hub";
import {
  buildChannelMembers,
  hubDeviceFromRow,
  removalVerdict,
  type RoomMember,
} from "./members";
import { PICTURE_BYTES_MAX } from "./card-activity";
import { excerptOf, ownsMessage, type MessageInfo } from "./channels";
import {
  FILE_CHUNK_BYTES,
  FILE_MIMES,
  IMAGE_MIMES,
  MAX_FILE_BYTES,
  MAX_ROOM_FILE_BYTES,
  baseMime,
  cleanFileName,
  kindOf,
  magicMatches,
  normalizeAttachments,
  deletedBy,
  deleteIds,
  firstPosts,
  serveHeaders,
  sha256HexBytes,
  type StoredFile,
} from "./files";

interface RelayEnv extends Env {
  RELAY_SECRET?: string;
}

const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB
const INVITE_TTL_MS = 86_400_000; // 24 hours
const ONLINE_WINDOW_MS = 45_000;
const PAGE_LIMIT = 12;
/** Text in one page of a phone's channel (readPosts). */
const POSTS_CHARS = 400_000;
// Deleted files one sync page names; the next page starts after the last one.
const DELETED_PAGE = 2000;
const MAX_OUTBOX_POSTS = 8;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64_RE = /^[a-f0-9]{64}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

const PLATFORMS = new Set(["win32", "linux", "darwin"]);
const PROVIDERS = new Set([
  "Claude",
  "Codex",
  "Agy",
  "Grok",
  "OpenCode",
  "Pi",
  "Other",
]);
const KINDS = new Set([
  "note",
  "question",
  "reference",
  "decision",
  "result",
  "handoff",
]);
const STATUSES = new Set([
  "starting",
  "ready",
  "working",
  "waiting",
  "review",
  "offline",
  "unknown",
  "stopped",
  "failed",
  "connected",
]);

interface RpcResult {
  status: number;
  bodyJson: string;
}

interface FileRpcResult extends RpcResult {
  bytes?: Uint8Array;
  mime?: string;
  name?: string;
}

interface InviteRpcResult extends RpcResult {
  title?: string;
}

function randomHex64(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return new Uint8Array(digest);
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = await sha256Bytes(value);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

async function timingSafeStringEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  return crypto.subtle.timingSafeEqual(da, db);
}

function jsonResponse(body: unknown, status = 200): Response {
  return rawJsonResponse(JSON.stringify(body), status);
}

function rawJsonResponse(bodyJson: string, status = 200): Response {
  return new Response(bodyJson, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function readRawBody(request: Request): Promise<string> {
  const declared = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new HttpError(413, "Request body exceeds the 1 MiB limit.");
  }
  const reader = request.body?.getReader();
  if (!reader) return "{}";
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new HttpError(413, "Request body exceeds the 1 MiB limit.");
    }
    chunks.push(value);
  }
  if (total === 0) return "{}";
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function parseJsonObject(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Invalid JSON body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "JSON object body required.");
  }
  return parsed as Record<string, unknown>;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  return parseJsonObject(await readRawBody(request));
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function reqStr(
  obj: Record<string, unknown>,
  key: string,
  maxLen: number,
  allowEmpty = false,
): string {
  const v = obj[key];
  if (typeof v !== "string") throw new HttpError(400, `Missing ${key}.`);
  const trimmed = v.trim();
  if (!allowEmpty && !trimmed) throw new HttpError(400, `Empty ${key}.`);
  if (v.length > maxLen) throw new HttpError(400, `${key} is too long.`);
  return trimmed;
}

function optStr(
  obj: Record<string, unknown>,
  key: string,
  maxLen: number,
): string | null {
  const v = obj[key];
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") throw new HttpError(400, `Invalid ${key}.`);
  const trimmed = v.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) throw new HttpError(400, `${key} is too long.`);
  return trimmed;
}

function clipped(value: string, maxLen: number): string {
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

/** W3: what a closed (deleted-channel) room answers; the desktop matches the 410 status. */
const CHANNEL_DELETED = "This channel was deleted. Its room is closed.";
const FILE_DELETED = "This file was deleted to free space.";

export class CenturyRoom extends DurableObject<RelayEnv> {
  constructor(ctx: DurableObjectState, env: RelayEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          slot INTEGER PRIMARY KEY CHECK(slot = 1),
          room_id TEXT NOT NULL,
          title TEXT NOT NULL,
          admin_token_hash TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS grants (
          token_hash TEXT PRIMARY KEY,
          session_id TEXT,
          device_id TEXT,
          live_after INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS room_devices (
          token_hash TEXT PRIMARY KEY REFERENCES grants(token_hash) ON DELETE CASCADE,
          tenant TEXT NOT NULL, device_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS members (
          id TEXT PRIMARY KEY,
          device_id TEXT NOT NULL,
          device TEXT NOT NULL,
          platform TEXT NOT NULL,
          name TEXT NOT NULL,
          provider TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'unknown',
          last_seen INTEGER NOT NULL,
          removed INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS messages (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          author TEXT NOT NULL,
          session_id TEXT,
          recipient_id TEXT,
          reply_to TEXT,
          kind TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      // W2: the posting device, so only it may edit or delete the message later.
      const messageColumns = this.ctx.storage.sql
        .exec("PRAGMA table_info(messages)")
        .toArray()
        .map((row) => String(row.name));
      if (!messageColumns.includes("device_id")) {
        this.ctx.storage.sql.exec("ALTER TABLE messages ADD COLUMN device_id TEXT");
      }
      // Chat attachments: a JSON array of { id, kind, name, mime, size, w?, h? } (files.ts).
      if (!messageColumns.includes("quote_of")) {
        this.ctx.storage.sql.exec("ALTER TABLE messages ADD COLUMN quote_of TEXT");
      }
      if (!messageColumns.includes("quote_part")) {
        this.ctx.storage.sql.exec("ALTER TABLE messages ADD COLUMN quote_part INTEGER NOT NULL DEFAULT 0");
      }
      if (!messageColumns.includes("anchor")) {
        this.ctx.storage.sql.exec("ALTER TABLE messages ADD COLUMN anchor TEXT");
      }
      if (!messageColumns.includes("attachments")) {
        this.ctx.storage.sql.exec("ALTER TABLE messages ADD COLUMN attachments TEXT");
      }
      // The attachment bytes, in chunks (one file is up to 25 MiB; a DO SQLite row stays small).
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS files (
          id TEXT PRIMARY KEY,
          sha256 TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          mime TEXT NOT NULL,
          size INTEGER NOT NULL,
          chunks INTEGER NOT NULL,
          session_id TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS excerpt_files (
          id TEXT PRIMARY KEY, post_id TEXT NOT NULL UNIQUE, file_id TEXT NOT NULL,
          session_id TEXT NOT NULL, staged_at INTEGER NOT NULL
        );
        CREATE VIEW IF NOT EXISTS room_files AS
          SELECT id, id AS source_id, name, mime, size, sha256 FROM files
          UNION ALL
          SELECT e.id, f.id, f.name, f.mime, f.size, f.sha256
          FROM excerpt_files e JOIN files f ON f.id=e.file_id;
        CREATE TABLE IF NOT EXISTS file_chunks (
          file_id TEXT NOT NULL,
          idx INTEGER NOT NULL,
          data BLOB NOT NULL,
          PRIMARY KEY (file_id, idx)
        );
        CREATE TABLE IF NOT EXISTS deleted_files (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          mime TEXT NOT NULL,
          size INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          deleted_by TEXT NOT NULL,
          deleted_at INTEGER NOT NULL
        );
        -- A deleted file keeps its description. A device that was offline may still send a post
        -- that names it, and one refused post would stop that device's whole outbox.
        CREATE VIEW IF NOT EXISTS known_files AS
          SELECT id, name, mime, size, sha256 FROM room_files
          UNION ALL
          SELECT id, name, mime, size, sha256 FROM deleted_files;
      `);
      // W3 perf: a Space channel room reports changes to its tenant's SpaceHub (hub_key), so
      // devices learn about new messages from one sync call instead of polling every room.
      // `rev` moves when the member list changes.
      // W3: a deleted channel closes its room; members already in it are refused from then on.
      const metaColumns = this.ctx.storage.sql
        .exec("PRAGMA table_info(room_meta)")
        .toArray()
        .map((row) => String(row.name));
      if (!metaColumns.includes("hub_key")) {
        this.ctx.storage.sql.exec("ALTER TABLE room_meta ADD COLUMN hub_key TEXT");
      }
      if (!metaColumns.includes("rev")) {
        this.ctx.storage.sql.exec("ALTER TABLE room_meta ADD COLUMN rev INTEGER NOT NULL DEFAULT 0");
      }
      if (!metaColumns.includes("closed_at")) {
        this.ctx.storage.sql.exec("ALTER TABLE room_meta ADD COLUMN closed_at INTEGER");
      }
    });
  }

  /** Last message seq and member rev of this room. */
  private roomState(): { roomId: string; seq: number; rev: number; hubKey: string } {
    const meta = this.ctx.storage.sql
      .exec("SELECT room_id, hub_key, rev FROM room_meta WHERE slot = 1")
      .toArray()[0];
    const seq = this.ctx.storage.sql.exec("SELECT coalesce(max(seq), 0) AS seq FROM messages").toArray()[0];
    return {
      roomId: meta ? String(meta.room_id) : "",
      seq: Number(seq?.seq || 0),
      rev: Number(meta?.rev || 0),
      hubKey: meta?.hub_key ? String(meta.hub_key) : "",
    };
  }

  private bumpMembers(): void {
    this.ctx.storage.sql.exec("UPDATE room_meta SET rev = rev + 1 WHERE slot = 1");
  }

  /** Tells the linked SpaceHub (if any) the room's state. Never fails the caller. */
  private async notifyHub(): Promise<void> {
    const state = this.roomState();
    if (!state.hubKey || !state.roomId) return;
    try {
      await this.env.SPACE_HUB.getByName(state.hubKey).roomChanged(state.roomId, state.seq, state.rev);
    } catch (err) {
      console.error("century-relay room -> hub notify failed:", err);
    }
  }

  /** The Worker links a Space channel room to its tenant hub once; answers the room state. */
  async linkHub(hubKey: string): Promise<{ seq: number; rev: number; linked: boolean }> {
    const meta = this.ctx.storage.sql.exec("SELECT 1 FROM room_meta WHERE slot = 1").toArray();
    if (!meta.length) return { seq: 0, rev: 0, linked: false };
    this.ctx.storage.sql.exec("UPDATE room_meta SET hub_key = ? WHERE slot = 1", clipped(hubKey, 64));
    const state = this.roomState();
    return { seq: state.seq, rev: state.rev, linked: true };
  }

  /** Who posted one message (for edit / delete ownership) and a short excerpt (for pins). */
  async messageInfo(messageId: string): Promise<MessageInfo> {
    const row = this.ctx.storage.sql
      .exec("SELECT author, session_id, device_id, body, created_at FROM messages WHERE id = ?", messageId)
      .toArray()[0];
    if (!row) return { found: false, deviceIds: [], author: "", excerpt: "", createdAt: 0 };
    const devices = new Set<string>();
    if (row.device_id) devices.add(String(row.device_id));
    if (!devices.size && row.session_id) {
      // Posted before the device column existed: the session's device.
      for (const m of this.ctx.storage.sql
        .exec("SELECT device_id FROM members WHERE id = ?", String(row.session_id))
        .toArray()) devices.add(String(m.device_id));
    }
    if (!devices.size && !row.session_id) {
      // An older human post ("You · <device>"): every member device with that name.
      for (const m of this.ctx.storage.sql
        .exec("SELECT DISTINCT device_id FROM members WHERE ('You · ' || device) = ?", String(row.author))
        .toArray()) devices.add(String(m.device_id));
    }
    return {
      found: true,
      deviceIds: [...devices],
      author: String(row.author),
      excerpt: excerptOf(String(row.body)),
      createdAt: Number(row.created_at),
    };
  }

  /**
   * W3: the channel was deleted in its Space. The room stops accepting sync from anyone
   * (410 "This channel was deleted.") and every grant is dropped. Messages stay stored.
   */
  async closeRoom(adminTokenHash: string): Promise<RpcResult> {
    return this.ctx.storage.transactionSync(() => {
      const meta = this.ctx.storage.sql
        .exec("SELECT admin_token_hash FROM room_meta WHERE slot = 1")
        .toArray()[0];
      if (!meta || String(meta.admin_token_hash) !== adminTokenHash) {
        return { status: 403, bodyJson: JSON.stringify({ error: "Room admin token invalid." }) };
      }
      this.ctx.storage.sql.exec(
        "UPDATE room_meta SET closed_at = coalesce(closed_at, ?) WHERE slot = 1",
        Date.now(),
      );
      this.ctx.storage.sql.exec("DELETE FROM grants");
      return { status: 200, bodyJson: JSON.stringify({ ok: true, closed: true }) };
    });
  }

  /** A renamed channel renames its room, so new invitations carry the new name. */
  async setTitle(adminTokenHash: string, title: string): Promise<RpcResult> {
    const meta = this.ctx.storage.sql
      .exec("SELECT admin_token_hash FROM room_meta WHERE slot = 1")
      .toArray()[0];
    if (!meta || String(meta.admin_token_hash) !== adminTokenHash) {
      return { status: 403, bodyJson: JSON.stringify({ error: "Room admin token invalid." }) };
    }
    this.ctx.storage.sql.exec("UPDATE room_meta SET title = ? WHERE slot = 1", clipped(title, 160));
    return { status: 200, bodyJson: JSON.stringify({ ok: true }) };
  }

  async createRoom(
    roomId: string,
    title: string,
    adminTokenHash: string,
    initialTokenHashes: string[],
  ): Promise<RpcResult> {
    const now = Date.now();
    return this.ctx.storage.transactionSync(() => {
      const existing = this.ctx.storage.sql
        .exec("SELECT room_id FROM room_meta WHERE slot = 1")
        .toArray();
      if (existing.length > 0) {
        return {
          status: 409,
          bodyJson: JSON.stringify({ error: "Room already exists." }),
        };
      }
      this.ctx.storage.sql.exec(
        "INSERT INTO room_meta(slot, room_id, title, admin_token_hash, created_at) VALUES(1, ?, ?, ?, ?)",
        roomId,
        clipped(title || "Team Group Chat", 160),
        adminTokenHash,
        now,
      );
      for (const tokenHash of initialTokenHashes) {
        this.ctx.storage.sql.exec(
          "INSERT INTO grants(token_hash, created_at) VALUES(?, ?)",
          tokenHash,
          now,
        );
      }
      return {
        status: 200,
        bodyJson: JSON.stringify({ ok: true, roomId }),
      };
    });
  }

  async issueInvites(
    adminTokenHash: string,
    tokenHashes: string[],
    guest: { tenant: string; id: string } | null = null,
  ): Promise<InviteRpcResult> {
    const now = Date.now();
    return this.ctx.storage.transactionSync(() => {
      const meta = this.ctx.storage.sql
        .exec("SELECT room_id, title, admin_token_hash FROM room_meta WHERE slot = 1")
        .toArray()[0];
      if (!meta || String(meta.admin_token_hash) !== adminTokenHash) {
        return {
          status: 403,
          bodyJson: JSON.stringify({ error: "Room admin token invalid." }),
        };
      }
      if (meta.closed_at) {
        return { status: 410, bodyJson: JSON.stringify({ error: CHANNEL_DELETED }) };
      }
      for (const tokenHash of tokenHashes) {
        this.ctx.storage.sql.exec(
          "INSERT INTO grants(token_hash, created_at) VALUES(?, ?)",
          tokenHash,
          now,
        );
        if (guest) this.ctx.storage.sql.exec("INSERT INTO room_devices VALUES(?,?,?)",
          tokenHash, guest.tenant, guest.id);
      }
      const title = String(meta.title);
      return {
        status: 200,
        title,
        bodyJson: JSON.stringify({
          ok: true,
          roomId: String(meta.room_id),
          title,
        }),
      };
    });
  }

  async revokeMember(
    adminTokenHash: string,
    sessionId: string,
  ): Promise<RpcResult> {
    const result: RpcResult = this.ctx.storage.transactionSync(() => {
      const meta = this.ctx.storage.sql
        .exec("SELECT admin_token_hash FROM room_meta WHERE slot = 1")
        .toArray()[0];
      if (!meta || String(meta.admin_token_hash) !== adminTokenHash) {
        return {
          status: 403,
          bodyJson: JSON.stringify({ error: "Room admin token invalid." }),
        };
      }
      this.ctx.storage.sql.exec(
        "UPDATE members SET removed = 1 WHERE id = ?",
        sessionId,
      );
      this.ctx.storage.sql.exec(
        "DELETE FROM grants WHERE session_id = ?",
        sessionId,
      );
      this.bumpMembers();
      return { status: 200, bodyJson: JSON.stringify({ ok: true }) };
    });
    if (result.status === 200) await this.notifyHub();
    return result;
  }

  /**
   * Takes one agent out of this channel room for the Space members API: the agent's own
   * device leaving, or the owner forgetting a stale member (see members.ts removalVerdict).
   * A live agent of another device is refused with 409.
   */
  async removeChannelMember(
    adminTokenHash: string,
    sessionId: string,
    callerDeviceId: string,
    deviceSeen: Record<string, number> = {},
  ): Promise<RpcResult> {
    const result: RpcResult = this.ctx.storage.transactionSync(() => {
      const meta = this.ctx.storage.sql
        .exec("SELECT admin_token_hash FROM room_meta WHERE slot = 1")
        .toArray()[0];
      if (!meta || String(meta.admin_token_hash) !== adminTokenHash) {
        return {
          status: 403,
          bodyJson: JSON.stringify({ error: "Room admin token invalid." }),
        };
      }
      const row = this.ctx.storage.sql
        .exec("SELECT device_id, last_seen, removed FROM members WHERE id = ?", sessionId)
        .toArray()[0];
      const verdict = removalVerdict(
        row
          ? {
              deviceId: String(row.device_id),
              lastSeen: Number(row.last_seen),
              removed: Number(row.removed) !== 0,
            }
          : null,
        callerDeviceId,
        Date.now(),
        deviceSeen,
      );
      if (verdict === "live") {
        return {
          status: 409,
          bodyJson: JSON.stringify({
            error:
              "This agent is online on another device. Leave the channel from that device instead.",
          }),
        };
      }
      if (verdict === "absent") {
        return { status: 200, bodyJson: JSON.stringify({ ok: true, removed: false }) };
      }
      this.ctx.storage.sql.exec("UPDATE members SET removed = 1 WHERE id = ?", sessionId);
      this.ctx.storage.sql.exec("DELETE FROM grants WHERE session_id = ?", sessionId);
      this.bumpMembers();
      return { status: 200, bodyJson: JSON.stringify({ ok: true, removed: true }) };
    });
    if (result.status === 200) await this.notifyHub();
    return result;
  }

  /** The session a bearer room token belongs to, for the file routes (same grant as a card). */
  // A room token can outlive a Space membership. Check it on every use, including files.
  private async checkedDevice(tokenHash: string): Promise<string | null> {
    const row = this.ctx.storage.sql.exec(
      "SELECT tenant,device_id FROM room_devices WHERE token_hash=?", tokenHash).toArray()[0];
    if (!row) return null;
    const id = String(row.device_id);
    if (!await this.env.SPACE_HUB.getByName(String(row.tenant)).roomDeviceActive(id)) {
      throw new HttpError(403, "Device access revoked.");
    }
    return id;
  }

  /**
   * Who uses a file. The member route (/r/<room>/v1/files) takes an agent's own grant only, never the
   * room's admin token. `asChannel` is for the Space route, which has checked the full password itself
   * and passes the admin token: then it is the channel (null).
   */
  private fileGrant(tokenHash: string, asChannel: boolean): string | null {
    const denied = "Group invitation unavailable.";
    const meta = this.ctx.storage.sql
      .exec("SELECT closed_at FROM room_meta WHERE slot = 1")
      .toArray()[0];
    if (!meta) throw new HttpError(403, denied);
    if (meta.closed_at) throw new HttpError(410, CHANNEL_DELETED);
    if (asChannel) {
      if (!this.isRoomAdmin(tokenHash)) throw new HttpError(403, denied);
      return null;
    }
    const grant = this.ctx.storage.sql
      .exec("SELECT session_id FROM grants WHERE token_hash = ?", tokenHash)
      .toArray()[0];
    if (!grant || !grant.session_id) throw new HttpError(403, denied);
    const sessionId = String(grant.session_id);
    const active = this.ctx.storage.sql
      .exec("SELECT 1 FROM members WHERE id = ? AND removed = 0", sessionId)
      .toArray();
    if (!active.length) throw new HttpError(403, denied);
    return sessionId;
  }

  private fileRow(id: string): StoredFile | null {
    const row = this.ctx.storage.sql
      .exec("SELECT id, name, mime, size FROM known_files WHERE id = ?", id)
      .toArray()[0];
    return row
      ? { id: String(row.id), name: String(row.name), mime: String(row.mime), size: Number(row.size) }
      : null;
  }

  private static fileError(err: unknown): FileRpcResult {
    if (err instanceof HttpError) {
      return { status: err.status, bodyJson: JSON.stringify({ error: err.message }) };
    }
    console.error("century-room file error:", err);
    return { status: 400, bodyJson: JSON.stringify({ error: "Relay file operation failed." }) };
  }

  /** POST /r/<room>/v1/files: stores one attachment (deduplicated by sha256 in this room). */
  async uploadFile(tokenHash: string, rawMime: string, rawName: string, bytes: Uint8Array, part: string | null = null, asChannel = false): Promise<FileRpcResult> {
    try {
      await this.checkedDevice(tokenHash);
      const sessionId = this.fileGrant(tokenHash, asChannel);
      if (sessionId === null && part !== null) throw new HttpError(400, "Invalid excerpt ID.");
      const mime = baseMime(rawMime);
      if (!FILE_MIMES.has(mime)) throw new HttpError(415, "This file type is not supported.");
      if (bytes.byteLength > MAX_FILE_BYTES) throw new HttpError(413, "Files are 25 MB at most.");
      if (bytes.byteLength === 0) throw new HttpError(400, "The file is empty.");
      if (!magicMatches(mime, bytes)) throw new HttpError(415, "The file's contents do not match its type.");
      const name = cleanFileName(rawName);
      const sha256 = await sha256HexBytes(bytes);
      return this.ctx.storage.transactionSync(() => {
        // One id per pending note, with shared storage for identical bytes.
        // A device may sleep between upload and sync. The receipt belongs to
        // that note and sender until committed, independent of elapsed time.
        const stage = (file: string) => {
          if (part === null) return file;
          if (!UUID_RE.test(part)) throw new HttpError(400, "Invalid excerpt ID.");
          const prior = this.ctx.storage.sql.exec(
            "SELECT id,file_id,session_id FROM excerpt_files WHERE post_id=?", part).toArray()[0];
          if (prior) {
            const replaced = this.ctx.storage.sql.exec("SELECT 1 FROM deleted_files WHERE id=? AND sha256=?",
              prior.file_id, sha256).toArray().length > 0;
            if ((prior.file_id !== file && !replaced) || prior.session_id !== sessionId) throw new HttpError(409, "Conflicting excerpt upload.");
            return String(prior.id);
          }
          const id = crypto.randomUUID();
          this.ctx.storage.sql.exec("INSERT INTO excerpt_files VALUES(?,?,?,?,?)", id, part, file, sessionId, Date.now());
          return id;
        };
        const existing = this.ctx.storage.sql
          .exec("SELECT id, name, mime, size FROM files WHERE sha256 = ?", sha256)
          .toArray()[0];
        if (existing) {
          return {
            status: 200,
            bodyJson: JSON.stringify({
              id: stage(String(existing.id)),
              kind: kindOf(String(existing.mime)),
              name,
              mime: String(existing.mime),
              size: Number(existing.size),
              sha256,
            }),
          };
        }
        const used = this.ctx.storage.sql
          .exec("SELECT coalesce(sum(size), 0) AS total FROM files")
          .toArray()[0];
        if (Number(used?.total || 0) + bytes.byteLength > MAX_ROOM_FILE_BYTES) {
          throw new HttpError(507, "This channel is out of file space (200 MB).");
        }
        const id = crypto.randomUUID();
        const chunks = Math.ceil(bytes.byteLength / FILE_CHUNK_BYTES);
        for (let i = 0; i < chunks; i++) {
          this.ctx.storage.sql.exec(
            "INSERT INTO file_chunks(file_id, idx, data) VALUES(?, ?, ?)",
            id,
            i,
            bytes.slice(i * FILE_CHUNK_BYTES, (i + 1) * FILE_CHUNK_BYTES).buffer,
          );
        }
        this.ctx.storage.sql.exec(
          "INSERT INTO files(id, sha256, name, mime, size, chunks, session_id, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
          id,
          sha256,
          name,
          mime,
          bytes.byteLength,
          chunks,
          sessionId,
          Date.now(),
        );
        return {
          status: 200,
          bodyJson: JSON.stringify({ id: stage(id), kind: kindOf(mime), name, mime, size: bytes.byteLength, sha256 }),
        };
      });
    } catch (err) {
      return CenturyRoom.fileError(err);
    }
  }

  /** GET /r/<room>/v1/files/<id>: the stored bytes. */
  async readFile(tokenHash: string, id: string, asChannel = false): Promise<FileRpcResult> {
    try {
      await this.checkedDevice(tokenHash);
      this.fileGrant(tokenHash, asChannel);
      const row = this.ctx.storage.sql
        .exec("SELECT name, mime, size, source_id FROM room_files WHERE id = ?", id)
        .toArray()[0];
      if (!row) {
        if (this.fileRow(id)) throw new HttpError(410, FILE_DELETED);
        throw new HttpError(404, "File not found in this room.");
      }
      const out = new Uint8Array(Number(row.size));
      let offset = 0;
      for (const chunk of this.ctx.storage.sql
        .exec("SELECT data FROM file_chunks WHERE file_id = ? ORDER BY idx ASC", row.source_id)
        .toArray()) {
        const part = new Uint8Array(chunk.data as ArrayBuffer);
        out.set(part, offset);
        offset += part.byteLength;
      }
      if (offset !== out.byteLength) throw new HttpError(500, "Stored file is incomplete.");
      return { status: 200, bodyJson: "", bytes: out, mime: String(row.mime), name: String(row.name) };
    } catch (err) {
      return CenturyRoom.fileError(err);
    }
  }

  private storedFiles(): { used: number; count: number } {
    const row = this.ctx.storage.sql
      .exec("SELECT coalesce(sum(size), 0) AS used, count(*) AS count FROM files")
      .toArray()[0];
    return { used: Number(row?.used || 0), count: Number(row?.count || 0) };
  }

  private isRoomAdmin(adminTokenHash: string): boolean {
    const meta = this.ctx.storage.sql
      .exec("SELECT admin_token_hash FROM room_meta WHERE slot = 1")
      .toArray()[0];
    return Boolean(meta) && String(meta.admin_token_hash) === adminTokenHash;
  }

  /** How full this channel is and, unless `summary`, every stored file with who posted it. */
  async listFiles(adminTokenHash: string, summary: boolean): Promise<RpcResult> {
    if (!this.isRoomAdmin(adminTokenHash)) {
      return { status: 403, bodyJson: JSON.stringify({ error: "Room admin token invalid." }) };
    }
    const usage = { ...this.storedFiles(), cap: MAX_ROOM_FILE_BYTES };
    if (summary) return { status: 200, bodyJson: JSON.stringify(usage) };
    const posts = firstPosts(this.ctx.storage.sql
      .exec("SELECT id, author, attachments FROM messages WHERE attachments IS NOT NULL ORDER BY seq")
      .toArray()
      .map((m) => ({ id: String(m.id), author: String(m.author), attachments: String(m.attachments) })));
    // An excerpt posts its own ID for the stored file it shares.
    const aliases = new Map<string, string[]>();
    for (const row of this.ctx.storage.sql.exec("SELECT id, file_id FROM excerpt_files").toArray()) {
      const file = String(row.file_id);
      aliases.set(file, [...(aliases.get(file) ?? []), String(row.id)]);
    }
    const files = this.ctx.storage.sql
      .exec(
        `SELECT f.id, f.name, f.mime, f.size, f.created_at, m.name AS uploader
         FROM files f LEFT JOIN members m ON m.id = f.session_id ORDER BY f.size DESC, f.id`,
      )
      .toArray()
      .map((f) => {
        const id = String(f.id);
        const post = [id, ...(aliases.get(id) ?? [])].map((x) => posts.get(x)).find(Boolean);
        return {
          id,
          name: String(f.name),
          mime: String(f.mime),
          size: Number(f.size),
          createdAt: Number(f.created_at),
          author: post?.author ?? (f.uploader === null ? "" : String(f.uploader)),
          messageId: post?.messageId ?? null,
        };
      });
    return { status: 200, bodyJson: JSON.stringify({ ...usage, files }) };
  }

  /**
   * Deletes stored files for everyone. The posts stay; each deleted ID keeps a row that says
   * who deleted it and when, and synced devices learn about it from their next page.
   */
  async deleteFiles(adminTokenHash: string, ids: string[], by: string): Promise<RpcResult> {
    const result: RpcResult = this.ctx.storage.transactionSync(() => {
      if (!this.isRoomAdmin(adminTokenHash)) {
        return { status: 403, bodyJson: JSON.stringify({ error: "Room admin token invalid." }) };
      }
      const sql = this.ctx.storage.sql;
      const now = Date.now();
      const deleted: Array<{ seq: number; id: string; by: string; at: number }> = [];
      let freed = 0;
      let removed = 0;
      for (const id of ids) {
        const file = sql.exec("SELECT size FROM files WHERE id = ?", id).toArray()[0];
        if (!file) continue; // another device deleted it first
        const shared = sql
          .exec("SELECT id, name, mime, size, sha256 FROM room_files WHERE source_id = ?", id)
          .toArray();
        for (const f of shared) {
          const row = sql
            .exec(
              `INSERT INTO deleted_files(id, name, mime, size, sha256, deleted_by, deleted_at)
               VALUES(?, ?, ?, ?, ?, ?, ?) RETURNING seq`,
              f.id, f.name, f.mime, f.size, f.sha256, by, now,
            )
            .toArray()[0];
          deleted.push({ seq: Number(row.seq), id: String(f.id), by, at: now });
        }
        sql.exec("DELETE FROM file_chunks WHERE file_id = ?", id);
        sql.exec("DELETE FROM files WHERE id = ?", id);
        freed += Number(file.size);
        removed += 1;
      }
      if (removed) this.bumpMembers();
      return {
        status: 200,
        bodyJson: JSON.stringify({ ok: true, removed, freed, deleted, ...this.storedFiles(), cap: MAX_ROOM_FILE_BYTES }),
      };
    });
    if (result.status === 200) await this.notifyHub();
    return result;
  }

  async handleCard(tokenHash: string, payloadJson: string): Promise<RpcResult> {
    try {
      const payload = parseJsonObject(payloadJson);
      const device = await this.checkedDevice(tokenHash);
      if (device) payload.deviceId = device;
      this.changed = false;
      const result = this.ctx.storage.transactionSync(() =>
        this.handleCardTx(tokenHash, payload),
      );
      if (this.changed) await this.notifyHub();
      return result;
    } catch (err) {
      if (err instanceof HttpError) {
        return {
          status: err.status,
          bodyJson: JSON.stringify({ error: err.message }),
        };
      }
      // Storage / runtime errors stay in the Worker log: their text is not for clients.
      console.error("century-room card error:", err);
      return {
        status: 400,
        bodyJson: JSON.stringify({ error: "Relay room operation failed." }),
      };
    }
  }

  /** Set inside a card transaction when a post landed or the member list changed. */
  private changed = false;

  private handleCardTx(
    tokenHash: string,
    p: Record<string, unknown>,
  ): RpcResult {
    const denied = "Group invitation unavailable.";
    const now = Date.now();
    const meta = this.ctx.storage.sql
      .exec("SELECT room_id, closed_at FROM room_meta WHERE slot = 1")
      .toArray()[0];
    if (!meta) throw new HttpError(403, denied);
    if (meta.closed_at) throw new HttpError(410, CHANNEL_DELETED);
    const roomId = String(meta.room_id);

    const grant = this.ctx.storage.sql
      .exec(
        "SELECT session_id, device_id, live_after, created_at FROM grants WHERE token_hash = ?",
        tokenHash,
      )
      .toArray()[0];
    if (!grant) throw new HttpError(403, denied);

    const op = reqStr(p, "op", 16);
    const sessionId = reqStr(p, "localSessionId", 64);
    const deviceId = reqStr(p, "deviceId", 64);
    if (!UUID_RE.test(sessionId) || !UUID_RE.test(deviceId)) {
      throw new HttpError(403, denied);
    }
    const platform = reqStr(p, "platform", 16);
    if (!PLATFORMS.has(platform)) {
      throw new HttpError(400, "Unsupported platform.");
    }

    const boundSession = grant.session_id ? String(grant.session_id) : null;
    const boundDevice = grant.device_id ? String(grant.device_id) : null;
    let liveAfter = Number(grant.live_after || 0);
    const issued = Number(grant.created_at || 0);

    if (boundSession) {
      if (boundSession !== sessionId || boundDevice !== deviceId) {
        throw new HttpError(403, denied);
      }
      const active = this.ctx.storage.sql
        .exec("SELECT 1 FROM members WHERE id = ? AND removed = 0", sessionId)
        .toArray();
      if (active.length === 0) {
        throw new HttpError(403, denied);
      }
    } else {
      if (op !== "enroll" || now - issued > INVITE_TTL_MS) {
        throw new HttpError(403, denied);
      }
      const device = reqStr(p, "device", 100);
      const name = reqStr(p, "name", 160);
      if (CONTROL_RE.test(device) || CONTROL_RE.test(name)) {
        throw new HttpError(400, "Invalid member name.");
      }
      const provider = reqStr(p, "provider", 32);
      if (!PROVIDERS.has(provider)) {
        throw new HttpError(400, "Unsupported provider.");
      }
      const statusRaw =
        typeof p.status === "string" && STATUSES.has(p.status)
          ? p.status
          : "unknown";

      const existing = this.ctx.storage.sql
        .exec("SELECT device_id FROM members WHERE id = ?", sessionId)
        .toArray()[0];
      if (existing && String(existing.device_id) !== deviceId) {
        throw new HttpError(
          403,
          "Session identity already belongs to another device.",
        );
      }
      this.ctx.storage.sql.exec(
        `INSERT INTO members(id, device_id, device, platform, name, provider, status, last_seen, removed)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT(id) DO UPDATE SET
           device = excluded.device,
           platform = excluded.platform,
           name = excluded.name,
           provider = excluded.provider,
           status = excluded.status,
           last_seen = excluded.last_seen,
           removed = 0`,
        sessionId,
        deviceId,
        clipped(device, 64),
        platform,
        clipped(name, 120),
        provider,
        statusRaw,
        now,
      );

      const maxRow = this.ctx.storage.sql
        .exec("SELECT coalesce(max(seq), 0) AS seq FROM messages")
        .toArray()[0];
      liveAfter = Number(maxRow?.seq || 0);

      // An explicit new invitation for this session supersedes its previous grant.
      this.ctx.storage.sql.exec(
        "DELETE FROM grants WHERE session_id = ? AND token_hash <> ?",
        sessionId,
        tokenHash,
      );
      this.ctx.storage.sql.exec(
        "UPDATE grants SET session_id = ?, device_id = ?, live_after = ? WHERE token_hash = ?",
        sessionId,
        deviceId,
        liveAfter,
        tokenHash,
      );
      this.bumpMembers();
      this.changed = true;
    }

    // Refresh presence, status, and display metadata on every authenticated call.
    const nextStatus =
      typeof p.status === "string" && STATUSES.has(p.status) ? p.status : null;
    const nextName =
      typeof p.name === "string" &&
      p.name.trim() &&
      p.name.length <= 160 &&
      !CONTROL_RE.test(p.name)
        ? clipped(p.name.trim(), 120)
        : null;
    const nextDevice =
      typeof p.device === "string" &&
      p.device.trim() &&
      p.device.length <= 100 &&
      !CONTROL_RE.test(p.device)
        ? clipped(p.device.trim(), 64)
        : null;

    this.ctx.storage.sql.exec(
      `UPDATE members
       SET last_seen = ?,
           platform = ?,
           status = coalesce(?, status),
           name = coalesce(?, name),
           device = coalesce(?, device)
       WHERE id = ?`,
      now,
      platform,
      nextStatus,
      nextName,
      nextDevice,
      sessionId,
    );

    if (op === "enroll") {
      return {
        status: 200,
        bodyJson: JSON.stringify({ taskId: roomId, liveAfter, files: 1 }),
      };
    }
    if (op !== "sync") {
      throw new HttpError(400, "Unknown group operation.");
    }

    const after = p.after;
    if (
      typeof after !== "number" ||
      !Number.isSafeInteger(after) ||
      after < 0
    ) {
      throw new HttpError(400, "Invalid cursor.");
    }
    const posts = p.posts;
    if (!Array.isArray(posts) || posts.length > MAX_OUTBOX_POSTS) {
      throw new HttpError(400, "Invalid outbox.");
    }

    const caller = this.ctx.storage.sql
      .exec("SELECT name, device, device_id FROM members WHERE id = ?", sessionId)
      .toArray()[0];
    const callerName = String(caller?.name || "Agent");
    const callerDevice = String(caller?.device || "Remote device");
    const callerDeviceId = String(caller?.device_id || deviceId);

    const acked: string[] = [];
    let pendingExcerpt: string | null = null;
    for (const rawPost of posts) {
      if (!rawPost || typeof rawPost !== "object" || Array.isArray(rawPost)) {
        throw new HttpError(400, "Invalid outbox post.");
      }
      const post = rawPost as Record<string, unknown>;
      const postId = reqStr(post, "id", 64);
      if (!UUID_RE.test(postId)) {
        throw new HttpError(400, "Invalid message ID.");
      }
      if (pendingExcerpt && (post.quoteOf !== pendingExcerpt || !post.anchor || post.recipientId != null || post.sessionId != null)) {
        throw new HttpError(400, "Expected the associated excerpt comment.");
      }
      pendingExcerpt = post.quotePart === true ? postId : null;
      const recipientId = optStr(post, "recipientId", 64);
      if (recipientId) {
        const existsMsg = this.ctx.storage.sql
          .exec("SELECT 1 FROM messages WHERE id = ?", postId)
          .toArray();
        const activeTarget = this.ctx.storage.sql
          .exec("SELECT 1 FROM members WHERE id = ? AND removed = 0", recipientId)
          .toArray();
        // Match room.rs: skip stale drafts addressed to a departed member
        // without blocking roster updates.
        if (activeTarget.length === 0 && existsMsg.length === 0) {
          continue;
        }
      }
      this.acceptPost(
        post,
        postId,
        sessionId,
        callerName,
        callerDevice,
        callerDeviceId,
        now,
      );
      acked.push(postId);
    }
    if (pendingExcerpt) throw new HttpError(400, "Missing excerpt comment.");
    if (acked.length) this.changed = true;

    const msgRows = this.ctx.storage.sql
      .exec(
        `SELECT id, seq, author, session_id, recipient_id, reply_to, quote_of, quote_part, anchor, kind, body, created_at, attachments
         FROM messages
         WHERE seq > ?
         ORDER BY seq ASC
         LIMIT ?`,
        after,
        PAGE_LIMIT,
      )
      .toArray();

    const messages = msgRows.map((row) => this.messageOf(row, roomId));

    // Files deleted since the last one this device knows of. A device that does not send the
    // cursor (an older desktop) gets no list.
    const filesAfter = p.filesAfter;
    const deletedFiles = typeof filesAfter === "number" && Number.isSafeInteger(filesAfter) && filesAfter >= 0
      ? this.ctx.storage.sql
          .exec("SELECT seq, id, deleted_by, deleted_at FROM deleted_files WHERE seq > ? ORDER BY seq LIMIT ?",
            filesAfter, DELETED_PAGE)
          .toArray()
          .map((f) => ({ seq: Number(f.seq), id: String(f.id), by: String(f.deleted_by), at: Number(f.deleted_at) }))
      : undefined;

    const onlineThreshold = now - ONLINE_WINDOW_MS;
    const memberRows = this.ctx.storage.sql
      .exec(
        `SELECT id, name, provider, status, device, platform, last_seen
         FROM members
         WHERE removed = 0
         ORDER BY id ASC`,
      )
      .toArray();

    const members = memberRows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      provider: String(row.provider),
      status: String(row.status),
      device: String(row.device),
      platform: String(row.platform),
      online: Number(row.last_seen) > onlineThreshold ? 1 : 0,
    }));

    return {
      status: 200,
      bodyJson: JSON.stringify({
        taskId: roomId,
        liveAfter,
        // Chat attachments: POST/GET /r/<room>/v1/files exist (desktops detect support).
        files: 1,
        quoteOf: 1,
        anchorVersion: 1,
        more: messages.length === PAGE_LIMIT,
        members,
        messages,
        acked,
        ...(deletedFiles ? { deletedFiles } : {}),
      }),
    };
  }

  async forgetDevice(id: string): Promise<void> {
    const removed = this.ctx.storage.transactionSync(() => {
      const rows = this.ctx.storage.sql.exec("DELETE FROM members WHERE device_id=?", id).rowsWritten;
      if (rows) this.bumpMembers();
      return rows;
    });
    if (removed) await this.notifyHub();
  }

  /** Read-only member rows for the Space Members drawer. */
  async listMembers(): Promise<RoomMember[]> {
    return this.ctx.storage.sql
      .exec(
        `SELECT id, device_id, device, platform, name, provider, status, last_seen
         FROM members WHERE removed = 0`,
      )
      .toArray()
      .map((row) => ({
        id: String(row.id),
        deviceId: String(row.device_id),
        device: String(row.device),
        platform: String(row.platform),
        name: String(row.name),
        provider: String(row.provider),
        status: String(row.status),
        lastSeen: Number(row.last_seen),
      }));
  }

  private messageOf(row: Record<string, SqlStorageValue>, roomId: string) {
    return {
      id: String(row.id),
      seq: Number(row.seq),
      taskId: roomId,
      author: String(row.author),
      sessionId: row.session_id === null ? null : String(row.session_id),
      recipientId: row.recipient_id === null ? null : String(row.recipient_id),
      quoteOf: row.quote_of === null ? null : String(row.quote_of),
      anchor: row.anchor === null ? null : JSON.parse(String(row.anchor)),
      quotePart: row.quote_part === 1,
      replyTo: row.reply_to === null ? null : String(row.reply_to),
      kind: String(row.kind),
      body: String(row.body),
      createdAt: Number(row.created_at),
      attachments: parseAttachments(row.attachments),
      attachmentHashes: row.attachments || row.anchor ? Object.fromEntries(this.ctx.storage.sql.exec(
        "SELECT id,sha256 FROM known_files WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?)) OR id=json_extract(?, '$.attachmentId')",
        String(row.attachments || "[]"), String(row.anchor || "{}")).toArray().map(f => [String(f.id), String(f.sha256)])) : {},
    };
  }

  /**
   * What a person's own device without an agent (the phone) reads of a channel: the newest posts,
   * the ones before `before`, or the ones after `after`, oldest first.
   */
  async readPosts(adminTokenHash: string, after: number | null, before: number | null, limit: number): Promise<RpcResult> {
    const meta = this.openRoom(adminTokenHash);
    if ("status" in meta) return meta;
    const rows = this.ctx.storage.sql
      .exec(
        `SELECT id, seq, author, session_id, recipient_id, reply_to, quote_of, quote_part, anchor, kind, body, created_at, attachments
         FROM messages WHERE seq > ? AND seq < ? ORDER BY seq ${after === null ? "DESC" : "ASC"} LIMIT ?`,
        after ?? 0,
        before ?? Number.MAX_SAFE_INTEGER,
        limit + 1,
      )
      .toArray();
    const page: ReturnType<CenturyRoom["messageOf"]>[] = [];
    let bytes = 0;
    for (const row of rows.slice(0, limit)) {
      // A page of long posts stays small enough for a phone; the rest comes with the next one.
      bytes += String(row.body).length;
      if (page.length && bytes > POSTS_CHARS) break;
      page.push(this.messageOf(row, meta.roomId));
    }
    const more = page.length < rows.length;
    if (after === null) page.reverse();
    const state = this.roomState();
    return { status: 200, bodyJson: JSON.stringify({ messages: page, more, seq: state.seq, rev: state.rev }) };
  }

  /** A person's post from a device without an agent. It is "You · DEVICE", as from a computer. */
  async writePost(adminTokenHash: string, payloadJson: string): Promise<RpcResult> {
    try {
      const meta = this.openRoom(adminTokenHash);
      if ("status" in meta) return meta;
      const post = parseJsonObject(payloadJson);
      const id = reqStr(post, "id", 64), deviceId = reqStr(post, "deviceId", 64), device = reqStr(post, "device", 100).trim();
      if (!UUID_RE.test(id)) throw new HttpError(400, "Invalid message ID.");
      if (!UUID_RE.test(deviceId) || !device || CONTROL_RE.test(device)) throw new HttpError(400, "Invalid device.");
      if (optStr(post, "sessionId", 64) !== null) throw new HttpError(400, "Only a person posts here.");
      if (post.quotePart === true) throw new HttpError(400, "Invalid excerpt note.");
      const recipientId = optStr(post, "recipientId", 64);
      const row = this.ctx.storage.transactionSync(() => {
        const sent = this.ctx.storage.sql.exec("SELECT 1 FROM messages WHERE id = ?", id).toArray().length > 0;
        if (recipientId && !sent && !this.ctx.storage.sql.exec("SELECT 1 FROM members WHERE id = ? AND removed = 0", recipientId).toArray().length) {
          throw new HttpError(409, "This agent is no longer in the channel.");
        }
        this.acceptPost(post, id, "", "", clipped(device, 64), deviceId, Date.now());
        return this.ctx.storage.sql
          .exec(
            `SELECT id, seq, author, session_id, recipient_id, reply_to, quote_of, quote_part, anchor, kind, body, created_at, attachments
             FROM messages WHERE id = ?`, id)
          .toArray()[0];
      });
      await this.notifyHub();
      return { status: 200, bodyJson: JSON.stringify({ message: this.messageOf(row, meta.roomId) }) };
    } catch (err) {
      const { status, bodyJson } = CenturyRoom.fileError(err);
      return { status, bodyJson };
    }
  }

  private openRoom(adminTokenHash: string): { roomId: string } | RpcResult {
    const meta = this.ctx.storage.sql.exec("SELECT room_id, closed_at FROM room_meta WHERE slot = 1").toArray()[0];
    if (!meta || !this.isRoomAdmin(adminTokenHash)) return { status: 403, bodyJson: JSON.stringify({ error: "Room admin token invalid." }) };
    if (meta.closed_at) return { status: 410, bodyJson: JSON.stringify({ error: CHANNEL_DELETED }) };
    return { roomId: String(meta.room_id) };
  }

  private acceptPost(
    post: Record<string, unknown>,
    postId: string,
    callerSessionId: string,
    callerName: string,
    callerDevice: string,
    callerDeviceId: string,
    now: number,
  ): void {
    const authorSession = optStr(post, "sessionId", 64);
    if (authorSession !== null && authorSession !== callerSessionId) {
      throw new HttpError(400, "Message belongs to another member.");
    }
    const attachments = normalizeAttachments(post.attachments, (id) => this.fileRow(id));
    if (typeof attachments === "string") throw new HttpError(400, attachments);
    const attachmentsJson = attachments.length ? JSON.stringify(attachments) : null;
    const rawBody = post.body;
    if (
      typeof rawBody !== "string" ||
      (!rawBody.trim() && !attachments.length) ||
      rawBody.length > 256_000
    ) {
      throw new HttpError(400, "Invalid message body.");
    }
    const body = rawBody;
    const kind = reqStr(post, "kind", 24);
    const recipientId = optStr(post, "recipientId", 64);
    const replyTo = optStr(post, "replyTo", 64);
    const quoteOf = optStr(post, "quoteOf", 64);
    const anchor = anchorJson(post.anchor);
    const quotePart = post.quotePart === true;
    for (const file of attachments) {
      const receipt = this.ctx.storage.sql.exec("SELECT post_id FROM excerpt_files WHERE id=?", file.id).toArray()[0];
      if (receipt && (!quotePart || receipt.post_id !== postId)) {
        throw new HttpError(400, "A fresh, unposted excerpt is required.");
      }
    }
    if (quotePart && (kind !== "note" || body !== "" || replyTo || quoteOf || recipientId || authorSession || attachments.length !== 1)) {
      throw new HttpError(400, "Invalid excerpt note.");
    }
    if (post.anchor != null && (!quoteOf || !anchor)) throw new HttpError(400, "Invalid comment anchor.");
    if (quoteOf && (replyTo || kind !== "note" || !UUID_RE.test(quoteOf) || quoteOf === postId)) {
      throw new HttpError(400, "Invalid quoted comment.");
    }

    if (recipientId && !UUID_RE.test(recipientId)) {
      throw new HttpError(400, "Invalid recipient ID.");
    }
    if (replyTo && !UUID_RE.test(replyTo)) {
      throw new HttpError(400, "Invalid reply target.");
    }

    const stored = this.ctx.storage.sql
      .exec(
        "SELECT session_id, recipient_id, reply_to, quote_of, quote_part, anchor, kind, body, attachments FROM messages WHERE id = ?",
        postId,
      )
      .toArray()[0];
    if (stored) {
      const sameSession =
        (stored.session_id === null ? null : String(stored.session_id)) ===
        authorSession;
      const sameRecipient =
        (stored.recipient_id === null ? null : String(stored.recipient_id)) ===
        recipientId;
      const sameReply =
        (stored.reply_to === null ? null : String(stored.reply_to)) === replyTo;
      if (
        !sameSession ||
        !sameRecipient ||
        !sameReply ||
        stored.quote_of !== quoteOf ||
        stored.anchor !== anchor ||
        (stored.quote_part === 1) !== quotePart ||
        String(stored.kind) !== kind ||
        String(stored.body) !== body ||
        (stored.attachments === null ? null : String(stored.attachments)) !== attachmentsJson
      ) {
        throw new HttpError(400, "Conflicting group message ID.");
      }
      return;
    }

    if (quotePart) {
      const file = attachments[0];
      const fresh = this.ctx.storage.sql.exec(
        "SELECT e.file_id FROM excerpt_files e JOIN members m ON m.id=e.session_id WHERE e.id=? AND m.device_id=? AND e.post_id=?",
        file.id, callerDeviceId, postId).toArray()[0];
      if (!fresh ||
          this.ctx.storage.sql.exec("SELECT 1 FROM messages m, json_each(m.attachments) a WHERE json_extract(a.value,'$.id')=? LIMIT 1",file.id).toArray().length ||
          !["image/png","text/plain"].includes(file.mime) || file.size > (file.mime === "image/png" ? 512 : 128) * 1024) {
        throw new HttpError(400,"A fresh, unposted PNG or text excerpt is required.");
      }
      // Both caps fit within one file chunk. Check bytes rather than the supplied name.
      // A file deleted before this post arrived has no bytes left to check.
      const stored = this.ctx.storage.sql.exec("SELECT 1 FROM files WHERE id=?",fresh.file_id).toArray().length > 0;
      if (stored && file.mime === "text/plain") {
        const chunk = this.ctx.storage.sql.exec("SELECT data FROM file_chunks WHERE file_id=? AND idx=0",fresh.file_id).toArray()[0];
        const text = new TextDecoder().decode(chunk.data as ArrayBuffer);
        if (text.includes("\0") || text.replace(/\r\n?/g,"\n").replace(/\n$/,"").split("\n").length > 100) {
          throw new HttpError(400,"Invalid text excerpt.");
        }
      }
    }
    if (quoteOf) {
      const parent = this.ctx.storage.sql
        .exec("SELECT session_id, recipient_id, device_id, attachments FROM messages WHERE id = ?", quoteOf)
        .toArray()[0];
      if (!parent) throw new HttpError(400, "Message unavailable.");
      if (anchor) {
        const a = JSON.parse(anchor);
        if (a.attachmentId && (!parseAttachments(parent.attachments).some(f => f && typeof f === "object" &&
            "id" in f && f.id === a.attachmentId && (a.kind !== "image" || ("kind" in f && f.kind === "image"))) ||
            !this.ctx.storage.sql.exec("SELECT 1 FROM known_files WHERE id=? AND sha256=?", a.attachmentId, a.contentHash).toArray().length)) {
          throw new HttpError(400, "Comment attachment unavailable.");
        }
      }
      if (parent.recipient_id !== null) {
        const forwarded = authorSession === null && (parent.device_id === callerDeviceId ||
          this.ctx.storage.sql.exec("SELECT 1 FROM members WHERE id = ? AND device_id = ? AND removed = 0",
            parent.recipient_id, callerDeviceId).toArray().length > 0);
        if (recipientId !== parent.recipient_id ||
            (authorSession !== parent.recipient_id && !(authorSession && authorSession === parent.session_id) && !forwarded)) {
          throw new HttpError(400, "Cannot change the audience of a quoted comment.");
        }
      }
    }
    if (replyTo) {
      if (kind !== "reply") {
        throw new HttpError(400, "Replies must use kind=reply.");
      }
      const parent = this.ctx.storage.sql
        .exec("SELECT kind, recipient_id FROM messages WHERE id = ?", replyTo)
        .toArray()[0];
      if (!parent || String(parent.kind) !== "question") {
        throw new HttpError(400, "Reply target question not found.");
      }
      const parentRecipient =
        parent.recipient_id === null ? null : String(parent.recipient_id);
      if (parentRecipient && parentRecipient !== callerSessionId) {
        // Allow a human reply forwarded by another session on the same device.
        const sameDeviceTarget =
          authorSession === null &&
          this.ctx.storage.sql
            .exec(
              "SELECT 1 FROM members WHERE id = ? AND device_id = ? AND removed = 0",
              parentRecipient,
              callerDeviceId,
            )
            .toArray().length > 0;
        if (!sameDeviceTarget) {
          throw new HttpError(
            400,
            "Question belongs to another recipient.",
          );
        }
      }
    } else if (!KINDS.has(kind)) {
      throw new HttpError(400, "Unsupported message kind.");
    }

    const author = authorSession
      ? clipped(callerName, 120)
      : clipped(`You · ${callerDevice}`, 120);

    this.ctx.storage.sql.exec(
      `INSERT INTO messages(id, author, session_id, recipient_id, reply_to, kind, body, created_at, device_id, attachments, quote_of, anchor, quote_part)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      postId,
      author,
      authorSession,
      recipientId,
      replyTo,
      kind,
      body,
      now,
      callerDeviceId,
      attachmentsJson,
      quoteOf,
      anchor,
      quotePart ? 1 : 0,
    );
  }
}

type RoomStub = DurableObjectStub<CenturyRoom>;

/** One attachment into a room: from the member `tokenHash` belongs to, or from the channel itself (`asChannel`). */
async function uploadTo(stub: RoomStub, tokenHash: string, request: Request, excerpt: string | null, asChannel = false): Promise<Response> {
  const mime = baseMime(request.headers.get("content-type"));
  if (!FILE_MIMES.has(mime)) return jsonResponse({ error: "This file type is not supported." }, 415);
  const bytes = await readBytes(request, MAX_FILE_BYTES);
  const res = await stub.uploadFile(tokenHash, mime, request.headers.get("x-file-name") || "", bytes, excerpt, asChannel);
  return rawJsonResponse(res.bodyJson, res.status);
}

async function serveFrom(stub: RoomStub, tokenHash: string, fileId: string, asChannel = false): Promise<Response> {
  const res = await stub.readFile(tokenHash, fileId.toLowerCase(), asChannel);
  if (res.status !== 200 || !res.bytes) return rawJsonResponse(res.bodyJson, res.status);
  return new Response(res.bytes, {
    status: 200,
    headers: serveHeaders(res.mime || "application/octet-stream", res.name || "file"),
  });
}

function parseAttachments(raw: unknown): unknown[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Reads a raw upload body up to `limit` bytes (413 beyond). */
async function readBytes(request: Request, limit: number, tooBig = "Files are 25 MB at most."): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > limit) {
    throw new HttpError(413, tooBig);
  }
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new HttpError(413, tooBig);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/** The room token of a `/r/<room>/...` request, hashed; null when it is not a room token. */
async function roomTokenHash(request: Request): Promise<string | null> {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return HEX64_RE.test(token) ? sha256Hex(token) : null;
}

export default {
  async fetch(request: Request, env: RelayEnv): Promise<Response> {
    try {
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, "") || "/";

      if (request.method === "GET" && (path === "/" || path === "/health")) {
        return jsonResponse({
          ok: true,
          service: "century-relay",
          version: 2,
          spaces: true,
          // W3 perf: POST /v1/spaces/sync (one cursor call per device tick) exists.
          changes: 1,
          // Chat attachments: /r/<room>/v1/files.
          files: 1,
          // The live link between devices: GET /v1/link (WebSocket).
          link: 1,
          // A person's device without an agent: /v1/spaces/<id>/channels/<id>/posts.
          posts: 1,
          configured: Boolean(env.RELAY_SECRET && env.RELAY_SECRET.trim()),
        });
      }

      // One device asks another to act (link.ts). The full secret only: a guest's device key
      // reaches one Space's conversations, never somebody's computer.
      if (path === "/v1/link" && request.method === "GET") {
        const expected = env.RELAY_SECRET?.trim();
        if (!expected) return jsonResponse({ error: "Relay is not configured yet. Run `npx wrangler secret put RELAY_SECRET`." }, 503);
        const auth = request.headers.get("authorization") || "";
        const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        if (!given || !(await timingSafeStringEqual(given, expected))) return jsonResponse({ error: "Invalid relay access secret." }, 403);
        return env.SPACE_HUB.getByName("tenant-" + (await sha256Hex(expected)).slice(0, 24)).fetch(request);
      }

      // A device key is valid for exactly one Space on this tenant.
      if (path === "/v1/spaces" || path.startsWith("/v1/spaces/")) {
        const expectedSecret = env.RELAY_SECRET?.trim();
        if (!expectedSecret) {
          return jsonResponse(
            {
              error:
                "Relay is not configured yet. Run `npx wrangler secret put RELAY_SECRET`.",
            },
            503,
          );
        }
        const auth = request.headers.get("authorization") || "";
        const providedSecret =
          request.headers.get("x-relay-secret")?.trim() ||
          (auth.startsWith("Bearer ") ? auth.slice(7).trim() : "");
        const tenantKey = "tenant-" + (await sha256Hex(expectedSecret)).slice(0, 24);
        const hub = env.SPACE_HUB.getByName(tenantKey);
        const denied = () => jsonResponse({ error: "Invalid relay access secret." }, 403);
        const invite = /^\/v1\/spaces\/([^/]+)\/device-invites\/(preview|redeem)$/.exec(path);
        if (invite && request.method === "POST") {
          if (!UUID_RE.test(invite[1]) || !/^ci1_[a-f0-9]{64}$/.test(providedSecret)) {
            return jsonResponse({ error: "Invalid device invite code." }, 400);
          }
          const hash = await sha256Hex(providedSecret);
          if (invite[2] === "preview") {
            const res = await hub.inviteDevice(invite[1], { op: "preview", hash });
            return rawJsonResponse(res.bodyJson, res.status);
          }
          const key = "cd1_" + randomHex64();
          const { device } = await readJsonBody(request);
          if (typeof device !== "string" || !device.trim() || device.includes("\0")) {
            return jsonResponse({ error: "Device name required." }, 400);
          }
          const res = await hub.inviteDevice(invite[1], { op: "redeem", hash,
            device: Array.from(device.trim()).slice(0, 80).join(""), deviceHash: await sha256Hex(key) });
          return res.status === 200 ? jsonResponse({ ...JSON.parse(res.bodyJson), key }) : rawJsonResponse(res.bodyJson, res.status);
        }
        let guest: { space: string; id: string; label: string } | null = null;
        if (!providedSecret || !(await timingSafeStringEqual(providedSecret, expectedSecret))) {
          if (!/^cd1_[a-f0-9]{64}$/.test(providedSecret)) return denied();
          guest = await hub.deviceScope(await sha256Hex(providedSecret));
          if (!guest) return jsonResponse({ error: "Device access revoked." }, 403);
        }
        const scope = guest?.space ?? null;

        if (path === "/v1/spaces" && request.method === "GET") {
          const res = await hub.listSpaces(scope);
          return rawJsonResponse(res.bodyJson, res.status);
        }
        if (path === "/v1/spaces" && request.method === "POST") {
          if (scope) return denied();
          const raw = await readRawBody(request);
          const res = await hub.createSpace(raw);
          if (res.status === 200 && res.roomsToInit) {
            for (const room of res.roomsToInit) {
              const adminHash = await sha256Hex(room.adminToken);
              const stub = env.CENTURY_ROOM.getByName(room.roomId);
              await stub.createRoom(room.roomId, room.title, adminHash, []);
            }
          }
          return rawJsonResponse(res.bodyJson, res.status);
        }

        // W3 perf: what changed in each Space since the device's cursor, plus its heartbeat.
        if (path === "/v1/spaces/sync" && request.method === "POST") {
          const raw = await readRawBody(request);
          const res = await hub.syncChanges(raw, guest);
          if (res.status === 200 && res.toLink?.length && "spaces" in res.body) {
            const linked: Array<{ roomId: string; seq: number; rev: number }> = [];
            for (const { spaceId: sid, roomId } of res.toLink.slice(0, 16)) {
              const state = await env.CENTURY_ROOM.getByName(roomId).linkHub(tenantKey);
              if (!state.linked) continue;
              linked.push({ roomId, seq: state.seq, rev: state.rev });
              const entry = res.body.spaces[sid];
              if (entry) entry.rooms[roomId] = [state.seq, state.rev];
            }
            if (linked.length) await hub.noteRooms(linked);
          }
          return jsonResponse(res.body, res.status);
        }

        const spaceMatch = /^\/v1\/spaces\/([^/]+)(?:\/(.*))?$/.exec(path);
        if (!spaceMatch) return jsonResponse({ error: "Not found." }, 404);
        const [, spaceId, rest = ""] = spaceMatch;
        if (scope && spaceId !== scope) return denied();
        if (guest && request.method !== "GET" &&
            (!rest || rest === "channels/order" || /^channels\/[^/]+\/members\//.test(rest))) {
          return jsonResponse({ error: "Full access required." }, 403);
        }
        if (!UUID_RE.test(spaceId)) {
          return jsonResponse({ error: "Invalid space ID." }, 400);
        }

        if (rest === "devices" && request.method === "GET") {
          const res = await hub.listDevices(spaceId, guest?.id ?? null);
          return rawJsonResponse(res.bodyJson, res.status);
        }
        const removal = /^devices\/([^/]+)$/.exec(rest);
        if (removal && request.method === "DELETE") {
          const res = await hub.removeDevice(spaceId, removal[1], guest?.id ?? null);
          // The grant is already revoked. A stale roster must not turn removal into a failure.
          await Promise.all((res.removedFromRooms ?? []).map(async roomId => {
            try {
              await env.CENTURY_ROOM.getByName(roomId).forgetDevice(removal[1]);
            } catch {
              console.warn("Device revoked but room membership cleanup failed.", roomId);
            }
          }));
          return rawJsonResponse(res.bodyJson, res.status);
        }
        if (rest === "device-invites" && request.method === "POST") {
          const body = await readJsonBody(request);
          const inviter = guest?.label ?? body.inviter, label = body.label;
          if (typeof inviter !== "string" || !inviter.trim() || inviter.length > 160 ||
              typeof label !== "string" || !label.trim() || Array.from(label).length > 80) {
            return jsonResponse({ error: "Device name and relay label required." }, 400);
          }
          const token = "ci1_" + randomHex64();
          const res = await hub.inviteDevice(spaceId, { op: "mint", hash: await sha256Hex(token),
            inviter, label, caller: guest?.id ?? null });
          return res.status === 200 ? jsonResponse({ ...JSON.parse(res.bodyJson), token }) : rawJsonResponse(res.bodyJson, res.status);
        }
        const revoke = /^device-invites\/([^/]+)$/.exec(rest);
        if (revoke && request.method === "DELETE") {
          const res = await hub.inviteDevice(spaceId, { op: "revoke", id: revoke[1], caller: guest?.id ?? null });
          return rawJsonResponse(res.bodyJson, res.status);
        }

        if (!rest && request.method === "GET") {
          const res = await hub.getSpace(spaceId);
          if (res.status === 200) return jsonResponse({ ...JSON.parse(res.bodyJson), canManage: !guest });
          return rawJsonResponse(res.bodyJson, res.status);
        }
        if (!rest && request.method === "PATCH") {
          const res = await hub.updateSpace(spaceId, await readRawBody(request));
          if (res.status === 200 && res.roomRetitles) {
            // A renamed Space renames its chat rooms (the invite titles), like a channel rename.
            for (const { roomId, adminToken, title } of res.roomRetitles) {
              await env.CENTURY_ROOM.getByName(roomId).setTitle(await sha256Hex(adminToken), title);
            }
          }
          return rawJsonResponse(res.bodyJson, res.status);
        }
        // DELETE /v1/spaces/:id {confirm}: the Space and all its rows; each chat room is closed
        // the way a channel delete closes it. Owner action (relay secret, checked above).
        if (!rest && request.method === "DELETE") {
          const res = await hub.deleteSpace(spaceId, await readRawBody(request));
          if (res.status === 200 && res.roomsClose) {
            let roomsClosed = 0;
            for (const { roomId, adminToken } of res.roomsClose) {
              const closed = await env.CENTURY_ROOM.getByName(roomId).closeRoom(await sha256Hex(adminToken));
              if (closed.status === 200) roomsClosed += 1;
            }
            const body = JSON.parse(res.bodyJson) as Record<string, unknown>;
            return jsonResponse({ ...body, roomsClosed });
          }
          return rawJsonResponse(res.bodyJson, res.status);
        }
        if (rest === "channels" && request.method === "POST") {
          const raw = await readRawBody(request);
          const res = await hub.createChannel(spaceId, raw);
          if (res.status === 200 && res.roomsToInit) {
            for (const room of res.roomsToInit) {
              const adminHash = await sha256Hex(room.adminToken);
              const stub = env.CENTURY_ROOM.getByName(room.roomId);
              await stub.createRoom(room.roomId, room.title, adminHash, []);
            }
          }
          return rawJsonResponse(res.bodyJson, res.status);
        }

        // W2 channel management: order, rename / topic / archive, delete, and the message
        // edit / delete / pin overlay. Same RELAY_SECRET auth as every Space route above.
        if (rest === "channels/order" && request.method === "POST") {
          const raw = await readRawBody(request);
          const res = await hub.reorderChannels(spaceId, raw);
          return rawJsonResponse(res.bodyJson, res.status);
        }
        const channelMatch = /^channels\/([^/]+)$/.exec(rest);
        if (channelMatch && (request.method === "PATCH" || request.method === "DELETE")) {
          if (guest && request.method === "DELETE") return jsonResponse({ error: "Full access required." }, 403);
          const channelId = channelMatch[1];
          if (!UUID_RE.test(channelId)) {
            return jsonResponse({ error: "Invalid channel ID." }, 400);
          }
          const raw = await readRawBody(request);
          if (guest && Object.keys(parseJsonObject(raw)).some(k => k !== "name" && k !== "topic")) {
            return jsonResponse({ error: "Full access required." }, 403);
          }
          if (request.method === "DELETE") {
            const res = await hub.deleteChannel(spaceId, channelId, raw);
            if (res.status === 200 && res.roomClose) {
              // W3: close the room so devices already in it stop syncing to a hidden channel.
              const { roomId, adminToken } = res.roomClose;
              const closed = await env.CENTURY_ROOM.getByName(roomId).closeRoom(await sha256Hex(adminToken));
              const body = JSON.parse(res.bodyJson) as Record<string, unknown>;
              return jsonResponse({ ...body, roomClosed: closed.status === 200 });
            }
            return rawJsonResponse(res.bodyJson, res.status);
          }
          const res = await hub.updateChannel(spaceId, channelId, raw);
          if (res.status === 200 && res.roomRetitle) {
            const { roomId, adminToken, title } = res.roomRetitle;
            await env.CENTURY_ROOM.getByName(roomId).setTitle(await sha256Hex(adminToken), title);
          }
          return rawJsonResponse(res.bodyJson, res.status);
        }
        const metaMatch = /^channels\/([^/]+)\/messages$/.exec(rest);
        if (metaMatch && request.method === "GET") {
          if (!UUID_RE.test(metaMatch[1])) {
            return jsonResponse({ error: "Invalid channel ID." }, 400);
          }
          const after = Number(url.searchParams.get("after") || "0");
          const res = await hub.getMessageMeta(spaceId, metaMatch[1], Number.isFinite(after) ? after : 0);
          return rawJsonResponse(res.bodyJson, res.status);
        }
        const messageMatch = /^channels\/([^/]+)\/messages\/([^/]+)(\/pin)?$/.exec(rest);
        if (messageMatch && ["PATCH", "DELETE", "POST"].includes(request.method)) {
          const [, channelId, messageId, pinPath] = messageMatch;
          if (!UUID_RE.test(channelId) || !UUID_RE.test(messageId)) {
            return jsonResponse({ error: "Invalid channel or message ID." }, 400);
          }
          if (Boolean(pinPath) !== (request.method === "POST")) {
            return jsonResponse({ error: "Not found." }, 404);
          }
          const body = await readJsonBody(request);
          const room = await hub.getChannelRoomAdmin(spaceId, channelId);
          if (room.status !== 200 || !room.roomId) {
            return rawJsonResponse(room.bodyJson, room.status);
          }
          const info = await env.CENTURY_ROOM.getByName(room.roomId).messageInfo(messageId);
          if (!info.found) {
            return jsonResponse({ error: "Message not found in this channel." }, 404);
          }
          if (pinPath) {
            if (typeof body.pinned !== "boolean") {
              return jsonResponse({ error: "pinned is true or false." }, 400);
            }
            const res = await hub.setMessageMeta(spaceId, channelId, messageId, { pinned: body.pinned, by: guest?.label ?? body.by }, info);
            return rawJsonResponse(res.bodyJson, res.status);
          }
          if (!ownsMessage(info, guest?.id ?? body.deviceId)) {
            return jsonResponse({ error: "You can only change messages posted from this device." }, 403);
          }
          const change = request.method === "DELETE" ? { deleted: true } : { body: body.body };
          const res = await hub.setMessageMeta(spaceId, channelId, messageId, change, info);
          return rawJsonResponse(res.bodyJson, res.status);
        }

        const joinMatch = /^channels\/([^/]+)\/join-token$/.exec(rest);
        if (joinMatch && request.method === "POST") {
          const channelId = joinMatch[1];
          if (!UUID_RE.test(channelId)) {
            return jsonResponse({ error: "Invalid channel ID." }, 400);
          }
          const adminRes = await hub.getChannelRoomAdmin(spaceId, channelId);
          if (adminRes.status !== 200 || !adminRes.roomId || !adminRes.adminToken) {
            return rawJsonResponse(adminRes.bodyJson, adminRes.status);
          }
          const body = await readJsonBody(request);
          const countRaw =
            typeof body.count === "number" && Number.isInteger(body.count)
              ? body.count
              : 1;
          const count = Math.min(8, Math.max(1, countRaw));
          const tokens = Array.from({ length: count }, () => randomHex64());
          const [adminHash, ...tokenHashes] = await Promise.all([
            sha256Hex(adminRes.adminToken),
            ...tokens.map((t) => sha256Hex(t)),
          ]);
          const roomStub = env.CENTURY_ROOM.getByName(adminRes.roomId);
          const issued = await roomStub.issueInvites(adminHash, tokenHashes,
            guest ? { tenant: tenantKey, id: guest.id } : null);
          if (issued.status !== 200) {
            return rawJsonResponse(issued.bodyJson, issued.status);
          }
          return jsonResponse({
            roomId: adminRes.roomId,
            url: `${url.origin}/r/${adminRes.roomId}`,
            ca: "system",
            title: adminRes.title || "Channel",
            token: tokens[0],
            tokens,
          });
        }

        // GET    .../channels/:channelId/files[?summary=1]   how full the channel is, its files
        // DELETE .../channels/:channelId/files {ids, by}      full access only
        const filesMatch = /^channels\/([^/]+)\/files$/.exec(rest);
        if (filesMatch && (request.method === "GET" || request.method === "DELETE")) {
          if (guest && request.method === "DELETE") return jsonResponse({ error: "Full access required." }, 403);
          if (!UUID_RE.test(filesMatch[1])) {
            return jsonResponse({ error: "Invalid channel ID." }, 400);
          }
          const room = await hub.getChannelRoomAdmin(spaceId, filesMatch[1]);
          if (room.status !== 200 || !room.roomId || !room.adminToken) {
            return rawJsonResponse(room.bodyJson, room.status);
          }
          const stub = env.CENTURY_ROOM.getByName(room.roomId);
          const adminHash = await sha256Hex(room.adminToken);
          if (request.method === "GET") {
            const res = await stub.listFiles(adminHash, url.searchParams.get("summary") === "1");
            return rawJsonResponse(res.bodyJson, res.status);
          }
          const body = await readJsonBody(request);
          const ids = deleteIds(body.ids);
          if (typeof ids === "string") return jsonResponse({ error: ids }, 400);
          const res = await stub.deleteFiles(adminHash, ids, deletedBy(body.by));
          return rawJsonResponse(res.bodyJson, res.status);
        }

        // A person's device without an agent of its own (the phone) reads and writes as the person.
        // GET  .../channels/:channelId/posts[?after=SEQ | ?before=SEQ][&limit=N]
        // POST .../channels/:channelId/posts {id, body, kind, recipientId?, replyTo?, quoteOf?, attachments?, deviceId, device}
        // POST .../channels/:channelId/files            raw bytes, x-file-name
        // GET  .../channels/:channelId/files/:fileId
        const postsMatch = /^channels\/([^/]+)\/(posts|files)(?:\/([^/]+))?$/.exec(rest);
        if (postsMatch) {
          const [, channelId, what, fileId] = postsMatch;
          if (guest) return jsonResponse({ error: "Full access required." }, 403);
          if (!UUID_RE.test(channelId) || (fileId !== undefined && !UUID_RE.test(fileId))) return jsonResponse({ error: "Invalid channel or file ID." }, 400);
          const room = await hub.getChannelRoomAdmin(spaceId, channelId);
          if (room.status !== 200 || !room.roomId || !room.adminToken) return rawJsonResponse(room.bodyJson, room.status);
          const stub = env.CENTURY_ROOM.getByName(room.roomId), admin = await sha256Hex(room.adminToken);
          if (what === "posts" && !fileId && request.method === "GET") {
            const number = (name: string) => {
              const raw = url.searchParams.get(name);
              if (raw === null) return null;
              if (!/^\d{1,15}$/.test(raw)) throw new HttpError(400, "Invalid cursor.");
              return Number(raw);
            };
            const res = await stub.readPosts(admin, number("after"), number("before"), Math.min(100, Math.max(1, number("limit") ?? 50)));
            return rawJsonResponse(res.bodyJson, res.status);
          }
          if (what === "posts" && !fileId && request.method === "POST") {
            const res = await stub.writePost(admin, await readRawBody(request));
            return rawJsonResponse(res.bodyJson, res.status);
          }
          if (what === "files" && !fileId && request.method === "POST") return await uploadTo(stub, admin, request, null, true);
          if (what === "files" && fileId && request.method === "GET") return await serveFrom(stub, admin, fileId, true);
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        const membersMatch = /^channels\/([^/]+)\/members$/.exec(rest);
        if (membersMatch && request.method === "GET") {
          const channelId = membersMatch[1];
          if (!UUID_RE.test(channelId)) {
            return jsonResponse({ error: "Invalid channel ID." }, 400);
          }
          const source = await hub.getChannelMembersSource(spaceId, channelId);
          if (source.status !== 200 || !source.channel) {
            return rawJsonResponse(source.bodyJson, source.status);
          }
          const roomMembers = source.roomId
            ? await env.CENTURY_ROOM.getByName(source.roomId).listMembers()
            : [];
          return jsonResponse(
            buildChannelMembers(
              source.channel,
              (source.devices ?? []).map(hubDeviceFromRow),
              roomMembers,
              Date.now(),
            ),
          );
        }

        // DELETE .../channels/:channelId/members/:sessionId {deviceId}: leave, or forget a
        // stale member. Owner action (relay secret); a live agent of another device is a 409.
        const memberMatch = /^channels\/([^/]+)\/members\/([^/]+)$/.exec(rest);
        if (memberMatch && request.method === "DELETE") {
          const [, channelId, sessionId] = memberMatch;
          if (!UUID_RE.test(channelId)) {
            return jsonResponse({ error: "Invalid channel ID." }, 400);
          }
          if (!UUID_RE.test(sessionId)) {
            return jsonResponse({ error: "Invalid session ID." }, 400);
          }
          const body = await readJsonBody(request);
          const callerDeviceId =
            typeof body.deviceId === "string" ? body.deviceId.trim().slice(0, 64) : "";
          const adminRes = await hub.getChannelRoomAdmin(spaceId, channelId);
          if (adminRes.status !== 200 || !adminRes.roomId || !adminRes.adminToken) {
            return rawJsonResponse(adminRes.bodyJson, adminRes.status);
          }
          const adminHash = await sha256Hex(adminRes.adminToken);
          // Devices that heartbeat the Space keep their agents live (W3: rooms sync on change).
          const source = await hub.getChannelMembersSource(spaceId, channelId);
          const deviceSeen: Record<string, number> = {};
          for (const d of source.devices ?? []) {
            if (hubDeviceFromRow(d).agents.some((a) => (a as { id?: unknown })?.id === sessionId)) {
              deviceSeen[d.deviceId] = d.lastSeen;
            }
          }
          const result = await env.CENTURY_ROOM.getByName(adminRes.roomId).removeChannelMember(
            adminHash,
            sessionId,
            callerDeviceId,
            deviceSeen,
          );
          if (result.status === 200) {
            await hub.forgetOfflineAgent(spaceId, sessionId);
          }
          return rawJsonResponse(result.bodyJson, result.status);
        }

        if (rest === "files" && ["PUT", "POST", "DELETE"].includes(request.method)) {
          const body = await readJsonBody(request);
          const path = typeof body.relPath === "string" ? body.relPath.trim().toLowerCase() : "";
          if (guest && (path.startsWith("rules/") || path === "docs/setup.md")) {
            return jsonResponse({ error: "Full access required to change Space setup files." }, 403);
          }
          if (guest) body.updatedBy = guest.label;
          const raw = JSON.stringify(body);
          const res = request.method === "DELETE" ? await hub.deleteFile(spaceId, raw) : await hub.saveFile(spaceId, raw);
          return rawJsonResponse(res.bodyJson, res.status);
        }

        if (rest === "files/history" && request.method === "GET") {
          const query = new URL(request.url).searchParams;
          const version = query.get("version");
          if (version !== null && !/^\d{1,9}$/.test(version)) return jsonResponse({ error: "Invalid version." }, 400);
          const res = await hub.fileHistory(spaceId, (query.get("path") || "").trim(), version === null ? null : Number(version));
          return rawJsonResponse(res.bodyJson, res.status);
        }

        if (rest === "issues" && request.method === "POST") {
          const raw = await readRawBody(request);
          const res = await hub.createIssue(spaceId, raw);
          return rawJsonResponse(res.bodyJson, res.status);
        }
        const issueMatch = /^issues\/([^/]+)$/.exec(rest);
        if (issueMatch && (request.method === "PATCH" || request.method === "POST")) {
          const raw = await readRawBody(request);
          const res = await hub.updateIssue(spaceId, issueMatch[1], raw);
          return rawJsonResponse(res.bodyJson, res.status);
        }

        if (rest === "board" && request.method === "POST") {
          const raw = await readRawBody(request);
          const res = await hub.createBoardCard(spaceId, raw);
          return rawJsonResponse(res.bodyJson, res.status);
        }
        const activityMatch = /^board\/([^/]+)\/activity(?:\/([^/]+))?$/.exec(rest);
        if (activityMatch) {
          const [, cardId, itemId] = activityMatch;
          let res;
          if (!itemId && request.method === "GET") res = await hub.cardActivity(spaceId, cardId);
          else if (!itemId && request.method === "POST") {
            // A guest computer writes under its own name.
            res = await hub.addCardActivity(spaceId, cardId, guest ? JSON.stringify({ ...await readJsonBody(request), device: guest.label }) : await readRawBody(request));
          } else if (itemId && request.method === "DELETE") {
            if (guest) return jsonResponse({ error: "Full access required." }, 403);
            res = await hub.deleteCardActivity(spaceId, cardId, itemId);
          }
          if (res) return rawJsonResponse(res.bodyJson, res.status);
        }
        const pictureMatch = /^board\/([^/]+)\/pictures(?:\/([^/]+))?$/.exec(rest);
        if (pictureMatch) {
          const [, cardId, pictureId] = pictureMatch;
          if (!pictureId && request.method === "POST") {
            const mime = baseMime(request.headers.get("content-type"));
            if (!IMAGE_MIMES.has(mime)) return jsonResponse({ error: "Only PNG, JPEG, WebP and GIF pictures go on a card." }, 415);
            const bytes = await readBytes(request, PICTURE_BYTES_MAX, "Pictures are 10 MB at most.");
            if (!magicMatches(mime, bytes)) return jsonResponse({ error: "The file's contents do not match its type." }, 415);
            const res = await hub.addCardPicture(spaceId, cardId, mime, cleanFileName(request.headers.get("x-file-name")), bytes);
            return rawJsonResponse(res.bodyJson, res.status);
          }
          if (pictureId && request.method === "GET") {
            const res = await hub.cardPicture(spaceId, cardId, pictureId.toLowerCase());
            if (res.status !== 200 || !res.bytes) return rawJsonResponse(res.bodyJson, res.status);
            return new Response(res.bytes, { status: 200, headers: serveHeaders(res.mime || "", res.name || "picture") });
          }
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        const boardMatch = /^board\/([^/]+)$/.exec(rest);
        if (boardMatch && (request.method === "PATCH" || request.method === "POST")) {
          // The move a guest computer makes is logged under its own name.
          const raw = guest ? JSON.stringify({ ...await readJsonBody(request), device: guest.label }) : await readRawBody(request);
          const res = await hub.updateBoardCard(spaceId, boardMatch[1], raw);
          return rawJsonResponse(res.bodyJson, res.status);
        }
        if (boardMatch && request.method === "DELETE") {
          const res = await hub.deleteBoardCard(spaceId, boardMatch[1]);
          return rawJsonResponse(res.bodyJson, res.status);
        }

        if (rest === "presence" && request.method === "POST") {
          const raw = guest ? JSON.stringify({ ...await readJsonBody(request), deviceId: guest.id })
            : await readRawBody(request);
          const res = await hub.heartbeatDevice(spaceId, raw);
          return rawJsonResponse(res.bodyJson, res.status);
        }

        return jsonResponse({ error: "Not found." }, 404);
      }

      // Chat attachments: POST /r/<room>/v1/files (raw bytes) and GET /r/<room>/v1/files/<id>,
      // with the same bearer room token as /v1/card.
      const fileMatch = /^\/r\/([^/]+)\/v1\/files(?:\/([^/]+))?$/.exec(path);
      if (fileMatch) {
        const [, roomId, fileId] = fileMatch;
        if (!UUID_RE.test(roomId)) {
          return jsonResponse({ error: "Invalid room ID." }, 400);
        }
        const tokenHash = await roomTokenHash(request);
        if (!tokenHash) {
          return jsonResponse({ error: "Group invitation unavailable." }, 403);
        }
        const stub = env.CENTURY_ROOM.getByName(roomId);
        if (!fileId && request.method === "POST") {
          return await uploadTo(stub, tokenHash, request, request.headers.get("x-century-excerpt"));
        }
        if (fileId && request.method === "GET") {
          if (!UUID_RE.test(fileId)) {
            return jsonResponse({ error: "Invalid file ID." }, 400);
          }
          return await serveFrom(stub, tokenHash, fileId);
        }
        return jsonResponse({ error: "Method not allowed." }, 405);
      }

      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed." }, 405);
      }

      // POST /v1/rooms — create a new private Durable Object room.
      if (path === "/v1/rooms") {
        const expectedSecret = env.RELAY_SECRET?.trim();
        if (!expectedSecret) {
          return jsonResponse(
            {
              error:
                "Relay is not configured yet. Run `npx wrangler secret put RELAY_SECRET`.",
            },
            503,
          );
        }
        const auth = request.headers.get("authorization") || "";
        const providedSecret =
          request.headers.get("x-relay-secret")?.trim() ||
          (auth.startsWith("Bearer ") ? auth.slice(7).trim() : "");
        if (
          !providedSecret ||
          !(await timingSafeStringEqual(providedSecret, expectedSecret))
        ) {
          return jsonResponse({ error: "Invalid relay access secret." }, 403);
        }

        const body = await readJsonBody(request);
        const title =
          typeof body.title === "string" && body.title.trim()
            ? clipped(body.title.trim(), 160)
            : "Team Group Chat";
        const countRaw =
          typeof body.inviteCount === "number" &&
          Number.isInteger(body.inviteCount)
            ? body.inviteCount
            : 1;
        const inviteCount = Math.min(16, Math.max(1, countRaw));

        const roomId = crypto.randomUUID();
        const adminToken = randomHex64();
        const tokens = Array.from({ length: inviteCount }, () => randomHex64());
        const [adminTokenHash, ...tokenHashes] = await Promise.all([
          sha256Hex(adminToken),
          ...tokens.map((t) => sha256Hex(t)),
        ]);

        const stub = env.CENTURY_ROOM.getByName(roomId);
        const result = await stub.createRoom(
          roomId,
          title,
          adminTokenHash,
          tokenHashes,
        );
        if (result.status !== 200) {
          return rawJsonResponse(result.bodyJson, result.status);
        }
        return jsonResponse({
          roomId,
          url: `${url.origin}/r/${roomId}`,
          ca: "system",
          title,
          adminToken,
          tokens,
        });
      }

      // Room-scoped endpoints: /r/<roomId>/v1/(card|invites|revoke)
      const roomMatch = /^\/r\/([^/]+)\/v1\/(card|invites|revoke)$/.exec(path);
      if (!roomMatch) {
        return jsonResponse({ error: "Not found." }, 404);
      }
      const [, roomId, action] = roomMatch;
      if (!UUID_RE.test(roomId)) {
        return jsonResponse({ error: "Invalid room ID." }, 400);
      }

      const stub = env.CENTURY_ROOM.getByName(roomId);

      if (action === "card") {
        const auth = request.headers.get("authorization") || "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        if (!HEX64_RE.test(token)) {
          return jsonResponse({ error: "Group invitation unavailable." }, 403);
        }
        const rawBody = await readRawBody(request);
        const tokenHash = await sha256Hex(token);
        const result = await stub.handleCard(tokenHash, rawBody);
        return rawJsonResponse(result.bodyJson, result.status);
      }

      const adminToken = (
        request.headers.get("x-century-admin") || ""
      ).trim();
      if (!HEX64_RE.test(adminToken)) {
        return jsonResponse({ error: "Room admin token invalid." }, 403);
      }
      const adminTokenHash = await sha256Hex(adminToken);
      const body = await readJsonBody(request);

      if (action === "invites") {
        const countRaw =
          typeof body.count === "number" && Number.isInteger(body.count)
            ? body.count
            : 1;
        const count = Math.min(8, Math.max(1, countRaw));
        const tokens = Array.from({ length: count }, () => randomHex64());
        const tokenHashes = await Promise.all(tokens.map((t) => sha256Hex(t)));
        const result = await stub.issueInvites(adminTokenHash, tokenHashes);
        if (result.status !== 200) {
          return rawJsonResponse(result.bodyJson, result.status);
        }
        return jsonResponse({
          roomId,
          url: `${url.origin}/r/${roomId}`,
          ca: "system",
          title: result.title || "Team Group Chat",
          token: tokens[0],
          tokens,
        });
      }

      if (action === "revoke") {
        const sessionId = reqStr(body, "sessionId", 64);
        if (!UUID_RE.test(sessionId)) {
          return jsonResponse({ error: "Invalid session ID." }, 400);
        }
        const result = await stub.revokeMember(adminTokenHash, sessionId);
        return rawJsonResponse(result.bodyJson, result.status);
      }

      return jsonResponse({ error: "Not found." }, 404);
    } catch (err) {
      if (err instanceof HttpError) {
        return jsonResponse({ error: err.message }, err.status);
      }
      console.error("century-relay unhandled error:", err);
      return jsonResponse({ error: "Internal relay error." }, 500);
    }
  },
} satisfies ExportedHandler<RelayEnv>;
