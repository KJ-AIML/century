import { ACTIVITY_CARD_MAX, ACTIVITY_MOVES_MAX, ACTIVITY_READ_MAX, PICTURE_UNUSED_MS, SPACE_PICTURE_BYTES_MAX, activityRow, actorOf, checkedActivity, type ActivityPicture } from "./card-activity";
import { FILE_CHUNK_BYTES } from "./files";
import { deviceInvite, deviceSchema, type InviteAction } from "./device-invites";
import { DurableObject } from "cloudflare:workers";
import {
  clipHeartbeatAgents,
  forgetHeartbeatAgent,
  MEMBER_LIVE_WINDOW_MS,
  MEMBERS_ONLINE_WINDOW_MS,
  spaceDescription,
  type HubDeviceRow,
} from "./members";
import {
  PIN_LIMIT,
  channelNameError,
  channelSlug,
  channelTopic,
  channelTurns,
  storedTurns,
  editedBody,
  excerptOf,
  orderedIds,
  type MessageInfo,
} from "./channels";
import { LINK_BAD_FRAME, LINK_DEVICE_MAX, LINK_REPLACED, forwarded, linkList, parseLinkDevice, parseLinkFrame, type LinkDevice } from "./link";
import { parseSyncRequest, presenceOf, type PresenceDevice } from "./changes";
import { DONE_ISSUE, doneIssueOf, nextAssigneeId } from "./work";
import {
  SPACE_TABLES,
  defaultBriefPrefix,
  deleteConfirmed,
  parseSpacePatch,
  renameFollowups,
  type SpacePatch,
  spaceColorOf,
  spaceInitials,
} from "./spaces";
import { hasSpaceFields, parseSetupPatch, parseTemplateChannels, patchedBlueprint } from "./setup";

const BAD_ASSIGNEE_ID = {
  status: 400,
  bodyJson: JSON.stringify({ error: "assigneeId is a session or device ID." }),
};

/** A stored board card as `createBoardCard` returns it. */
function boardCardRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    channelId: String(row.channel_id),
    title: String(row.title),
    body: String(row.body),
    stage: String(row.stage),
    assignee: String(row.assignee),
    assigneeId: String(row.assignee_id ?? ""),
    author: String(row.author),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    rank: Number(row.rank),
    issueId: String(row.issue_id ?? ""),
  };
}

export interface SpaceRpcResult {
  removedFromRooms?: string[];
  status: number;
  bodyJson: string;
}

export interface SpaceCreateRoomInit {
  channelId: string;
  roomId: string;
  title: string;
  adminToken: string;
}

export interface SpaceCreateRpcResult extends SpaceRpcResult {
  roomsToInit?: SpaceCreateRoomInit[];
}

export interface ChannelMembersSourceRpcResult extends SpaceRpcResult {
  channel?: { id: string; name: string };
  roomId?: string | null;
  devices?: HubDeviceRow[];
}

export interface ChannelAdminRpcResult extends SpaceRpcResult {
  roomId?: string;
  adminToken?: string;
  title?: string;
}

/** W3: deleting a chat channel closes its room (the Worker calls CenturyRoom.closeRoom). */
export interface ChannelDeleteRpcResult extends SpaceRpcResult {
  roomClose?: { roomId: string; adminToken: string };
}

/** A Space rename also renames every chat room of the Space (the invite titles). */
export interface SpaceUpdateRpcResult extends SpaceRpcResult {
  roomRetitles?: Array<{ roomId: string; adminToken: string; title: string }>;
}

/** Deleting a Space closes every chat room it had (the Worker calls CenturyRoom.closeRoom). */
export interface SpaceDeleteRpcResult extends SpaceRpcResult {
  roomsClose?: Array<{ roomId: string; adminToken: string }>;
}

/** A channel rename also renames its chat room (the invite title). */
export interface ChannelUpdateRpcResult extends SpaceRpcResult {
  roomRetitle?: { roomId: string; adminToken: string; title: string };
}

const CHANNEL_KINDS = new Set(["chat", "board", "issues", "resources"]);
/** Tables whose rows a device repaints for, and the column naming their Space (W3 sync). */
const SPACE_REV_TABLES: Array<[string, string]> = [
  ["spaces", "id"],
  ["channels", "space_id"],
  ["space_files", "space_id"],
  ["space_issues", "space_id"],
  ["space_board_cards", "space_id"],
  ["space_card_activity", "space_id"],
];

export interface SyncRpcResult {
  status: number;
  body: SyncAnswer | { error: string };
  /** Channel rooms the hub has not heard from yet: the Worker links them once. */
  toLink?: Array<{ spaceId: string; roomId: string }>;
}

export interface SyncSpaceAnswer {
  rev: number;
  metaRev: number;
  presence: string;
  rooms: Record<string, [number, number]>;
  devices?: PresenceDevice[];
  missing?: boolean;
}

export interface SyncAnswer {
  v: 1;
  now: number;
  spaces: Record<string, SyncSpaceAnswer>;
}
// "in_progress" came with issue work links (`issueWork` in the Space detail); older relays refuse it.
const ISSUE_STATUSES = new Set(["open", "investigating", "in_progress", "fixed", "closed"]);
const ISSUE_PRIORITIES = new Set(["low", "medium", "high", "urgent"]);
const BOARD_STAGES = new Set(["open", "in_progress", "review", "done"]);
const ONLINE_WINDOW_MS = 90_000;
const MAX_FILE_BYTES = 512 * 1024;
/** All files of one Space ride in every Space detail response, which a device reads up to
 *  8 MiB: keep the stored total (and the file count) well under that. */
const MAX_SPACE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_SPACE_FILES = 400;
/** Earlier copies of the shared files, kept apart from the limit above. */
const MAX_PAST_VERSIONS = 20;
const MAX_PAST_BYTES = 10 * 1024 * 1024;
/** A copy is also kept past the newest 20 when the next save cut the file to less than half. */
const SHRINK_MIN_BYTES = 1024;
const MAX_BEFORE_SHRINK = 5;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function clipped(value: string, maxLen: number): string {
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

function slugify(value: string, fallback: string): string {
  const s = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || fallback;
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

/** Top-level folders of `./xxx-ws/` that a Space syncs; `repos/` holds git checkouts and never is. */
const SYNCED_ROOTS = new Set(["docs", "rules", "share-resources"]);

function isSafeRelPath(relPath: string): boolean {
  if (!relPath || relPath.length > 200) return false;
  if (relPath.startsWith("/") || relPath.startsWith("\\")) return false;
  if (relPath.includes("\\") || relPath.includes(":")) return false;
  if (CONTROL_RE.test(relPath)) return false;
  const parts = relPath.split("/");
  // Dot segments (`.`, `..`, `.git`, `.envrc`, ...) are never synced to a device.
  if (parts.some((p) => !p || p.startsWith("."))) return false;
  // Only files inside the synced folders, never at the workspace root.
  return parts.length >= 2 && SYNCED_ROOTS.has(parts[0]);
}

function defaultBlueprint(name: string, wsFolderName: string, repos: string[]) {
  return {
    version: 1,
    wsFolderName,
    folders: ["repos", "docs", "rules", "share-resources"],
    repos: repos.map((r) => ({
      name: r.split("/").pop()?.replace(/\.git$/i, "") || "repo",
      url: r,
      branch: "main",
      optional: false,
    })),
    tools: [
      { name: "git", required: true },
      { name: "node", required: true },
      { name: "cargo", required: false },
      { name: "wrangler", required: false },
      { name: "gh", required: false },
    ],
    credentials: [
      {
        key: "CENTURY_RELAY_SECRET",
        scope: "Cloudflare Space Relay access",
        required: true,
      },
      {
        key: "SPACE_TOOL_KEY",
        scope: "Optional: a token for an add-on channel tool (search or storage). Leave it empty if you don't use one.",
        required: false,
      },
    ],
    spaceName: name,
  };
}

function defaultStarterFiles(
  name: string,
  wsFolderName: string,
  description: string,
  chat = "general",
): Array<{ relPath: string; content: string }> {
  return [
    {
      relPath: "docs/SETUP.md",
      content: `# ${name} — Workspace Setup Guide

${description || "Shared cross-device AI agent Space powered by Century."}

## Workspace Layout
\`\`\`text
./${wsFolderName}/
├── repos/            # Git checkouts & worktrees
├── docs/             # Architecture & setup docs (synced from Space)
├── rules/            # Shared agent rules & coding conventions
└── share-resources/  # Shared schemas, prompts, assets & specs
\`\`\`

## Quick Onboarding Checklist
1. Verify local tools (\`git\`, \`node >= 22\`) in Century Space Onboarding.
2. Read \`rules/AGENTS.md\` before starting work.
3. Coordinate across devices in \`#${chat}\` and track bugs in \`#issues\`.
`,
    },
    {
      relPath: "rules/AGENTS.md",
      content: `# Agent Operating Rules — ${name}

- **Workspace Scope:** Work only inside \`./${wsFolderName}/repos/<name>\` (or your session worktree). Never create project files outside the Space workspace.
- **New Projects:** Starting a new project? Ask the owner with \`century-board setup propose\` to add a repo, or ask for a git remote.
- **Gitignore:** Keep large build output and dependencies (\`node_modules\`, \`dist\`, \`target\`, renders) in \`.gitignore\`.
- **Auto Checkpoint:** Century saves your worktree branch to git when your turn ends. Say in chat what you changed and on which branch.
- **Cross-Platform Parity:** Verify changes work cleanly on both macOS and Windows when applicable.
- **Security:** Never commit secrets, tokens, or \`.dev.vars\` into \`repos/\` or \`share-resources/\`.
- **Evidence:** Post commit hashes, build output, and test results before closing cards in \`#task-board\` or \`#issues\`.
`,
    },
    {
      relPath: "rules/SKILLS.md",
      content: `# Installed Space Skills & Tools

- \`century-board\` — read/post/reply on shared channel threads
- \`#issues\` — report and triage cross-device bugs
- \`#task-board\` — track team deliverables across Open / In Progress / Review / Done
- \`#share-resources\` — pull latest docs, rules, and specs into \`./${wsFolderName}/share-resources/\`
`,
    },
    {
      relPath: "share-resources/space-manifest.json",
      content: JSON.stringify(
        {
          space: name,
          wsFolderName,
          layout: ["repos", "docs", "rules", "share-resources"],
          channels: ["chat", "board", "issues", "resources"],
        },
        null,
        2,
      ),
    },
  ];
}

export class SpaceHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS spaces (
          id TEXT PRIMARY KEY,
          slug TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL,
          icon TEXT NOT NULL,
          ws_folder_name TEXT NOT NULL,
          blueprint_json TEXT NOT NULL,
          pinned_brief TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        ${deviceSchema}
        CREATE TABLE IF NOT EXISTS channels (
          id TEXT PRIMARY KEY,
          space_id TEXT NOT NULL,
          slug TEXT NOT NULL,
          name TEXT NOT NULL,
          kind TEXT NOT NULL,
          category TEXT NOT NULL,
          topic TEXT NOT NULL,
          room_id TEXT,
          room_admin_token TEXT,
          position INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS space_files (
          space_id TEXT NOT NULL,
          rel_path TEXT NOT NULL,
          content TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          updated_by TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY(space_id, rel_path)
        );
        CREATE TABLE IF NOT EXISTS space_file_versions (
          space_id TEXT NOT NULL,
          rel_path TEXT NOT NULL,
          version INTEGER NOT NULL,
          content TEXT NOT NULL,
          bytes INTEGER NOT NULL,
          before_shrink INTEGER NOT NULL DEFAULT 0,
          updated_by TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY(space_id, rel_path, version)
        );
        CREATE TABLE IF NOT EXISTS space_issues (
          id TEXT PRIMARY KEY,
          space_id TEXT NOT NULL,
          channel_id TEXT NOT NULL,
          number INTEGER NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          status TEXT NOT NULL,
          priority TEXT NOT NULL,
          assignee TEXT NOT NULL,
          author TEXT NOT NULL,
          device TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS space_board_cards (
          id TEXT PRIMARY KEY,
          space_id TEXT NOT NULL,
          channel_id TEXT NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          stage TEXT NOT NULL,
          assignee TEXT NOT NULL,
          author TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS space_devices (
          space_id TEXT NOT NULL,
          device_id TEXT NOT NULL,
          device_name TEXT NOT NULL,
          platform TEXT NOT NULL,
          ws_path TEXT NOT NULL,
          agents_json TEXT NOT NULL,
          last_seen INTEGER NOT NULL,
          PRIMARY KEY(space_id, device_id)
        );
      `);
      // Older unused codes have no accountable issuer. Retire those codes only.
      const inviteColumns = this.ctx.storage.sql.exec("PRAGMA table_info(device_invites)").toArray();
      if (!inviteColumns.some(c => c.name === "minted_by")) {
        this.ctx.storage.transactionSync(() => {
          this.ctx.storage.sql.exec("ALTER TABLE device_invites ADD COLUMN minted_by TEXT");
          this.ctx.storage.sql.exec("UPDATE device_invites SET revoked=1 WHERE device_hash IS NULL");
        });
      }
      // Board card order (rank, highest first). Existing cards keep their
      // newest-first order: rank starts as updated_at.
      const boardColumns = this.ctx.storage.sql
        .exec("PRAGMA table_info(space_board_cards)")
        .toArray()
        .map((row) => String(row.name));
      if (!boardColumns.includes("rank")) {
        this.ctx.storage.sql.exec("ALTER TABLE space_board_cards ADD COLUMN rank REAL");
      }
      this.ctx.storage.sql.exec("UPDATE space_board_cards SET rank = updated_at WHERE rank IS NULL");
      // Issue work links: a board card started from an issue points back at it and the issue
      // records its card. Both default to "" so existing rows stay unlinked.
      if (!boardColumns.includes("issue_id")) {
        this.ctx.storage.sql.exec("ALTER TABLE space_board_cards ADD COLUMN issue_id TEXT NOT NULL DEFAULT ''");
      }
      const issueColumns = this.ctx.storage.sql
        .exec("PRAGMA table_info(space_issues)")
        .toArray()
        .map((row) => String(row.name));
      if (!issueColumns.includes("card_id")) {
        this.ctx.storage.sql.exec("ALTER TABLE space_issues ADD COLUMN card_id TEXT NOT NULL DEFAULT ''");
      }
      // W3: who an assignee is (agent session id or person device id) beside the name, so
      // "Mine" does not match a same-named agent on another device. "" = name only (old rows).
      if (!issueColumns.includes("assignee_id")) {
        this.ctx.storage.sql.exec("ALTER TABLE space_issues ADD COLUMN assignee_id TEXT NOT NULL DEFAULT ''");
      }
      if (!boardColumns.includes("assignee_id")) {
        this.ctx.storage.sql.exec("ALTER TABLE space_board_cards ADD COLUMN assignee_id TEXT NOT NULL DEFAULT ''");
      }
      // Blind user 3 #3: what the agent reports when it finishes a card (`century-board
      // card-move CARD done --summary TEXT`), shown on the card.
      if (!boardColumns.includes("result")) {
        this.ctx.storage.sql.exec("ALTER TABLE space_board_cards ADD COLUMN result TEXT NOT NULL DEFAULT ''");
      }
      // W3 Space setting: an open issue whose linked card reaches Done ("ask" the owner, or "close").
      const spaceColumns = this.ctx.storage.sql
        .exec("PRAGMA table_info(spaces)")
        .toArray()
        .map((row) => String(row.name));
      if (!spaceColumns.includes("done_issue")) {
        this.ctx.storage.sql.exec("ALTER TABLE spaces ADD COLUMN done_issue TEXT NOT NULL DEFAULT 'ask'");
      }
      // Space edit: a color from SPACE_COLORS, "" = none.
      if (!spaceColumns.includes("color")) {
        this.ctx.storage.sql.exec("ALTER TABLE spaces ADD COLUMN color TEXT NOT NULL DEFAULT ''");
      }
      // W2 channel management: archived channels, and per-message edits / deletes / pins.
      // The room keeps the original message (sync identity never changes); this overlay is
      // what every device shows on top of it.
      const channelColumns = this.ctx.storage.sql
        .exec("PRAGMA table_info(channels)")
        .toArray()
        .map((row) => String(row.name));
      if (!channelColumns.includes("archived_at")) {
        this.ctx.storage.sql.exec("ALTER TABLE channels ADD COLUMN archived_at INTEGER");
      }
      // Turn-taking: who answers an unaddressed post in this channel (channels.ts channelTurns).
      if (!channelColumns.includes("turns")) {
        this.ctx.storage.sql.exec("ALTER TABLE channels ADD COLUMN turns TEXT");
      }
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS channel_message_meta (
          space_id TEXT NOT NULL,
          channel_id TEXT NOT NULL,
          message_id TEXT NOT NULL,
          body TEXT,
          edited_at INTEGER,
          deleted_at INTEGER,
          pinned_at INTEGER,
          pinned_by TEXT NOT NULL DEFAULT '',
          pin_author TEXT NOT NULL DEFAULT '',
          pin_excerpt TEXT NOT NULL DEFAULT '',
          rev INTEGER NOT NULL,
          PRIMARY KEY(space_id, channel_id, message_id)
        );
      `);
      // What people and agents wrote on a card, and its moves (card-activity.ts).
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS space_card_activity (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          space_id TEXT NOT NULL,
          card_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          body TEXT NOT NULL,
          verdict TEXT NOT NULL,
          data_json TEXT NOT NULL,
          author TEXT NOT NULL,
          author_id TEXT NOT NULL,
          device TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS card_activity_card ON space_card_activity(space_id, card_id, seq);
        CREATE TABLE IF NOT EXISTS space_card_pictures (
          id TEXT PRIMARY KEY,
          space_id TEXT NOT NULL,
          card_id TEXT NOT NULL,
          note_id TEXT NOT NULL,
          name TEXT NOT NULL,
          mime TEXT NOT NULL,
          size INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS card_pictures_card ON space_card_pictures(space_id, card_id);
        CREATE INDEX IF NOT EXISTS card_pictures_note ON space_card_pictures(space_id, note_id, created_at);
        CREATE TABLE IF NOT EXISTS space_card_picture_chunks (
          picture_id TEXT NOT NULL,
          idx INTEGER NOT NULL,
          space_id TEXT NOT NULL,
          data BLOB NOT NULL,
          PRIMARY KEY(picture_id, idx)
        );
      `);
      // W3 perf: a revision per Space that moves on every change a device would repaint for
      // (the Space row, channels, files, issues, board cards), kept by triggers so no write
      // path can forget it; and the last message seq / member rev of each channel room, which
      // the room reports itself (CenturyRoom.notifyHub). POST /v1/spaces/sync reads both.
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS space_revs (
          space_id TEXT PRIMARY KEY,
          rev INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS room_states (
          room_id TEXT PRIMARY KEY,
          seq INTEGER NOT NULL DEFAULT 0,
          rev INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS channels_space ON channels(space_id);
        CREATE INDEX IF NOT EXISTS channel_meta_rev ON channel_message_meta(space_id, rev);
      `);
      for (const [table, key] of SPACE_REV_TABLES) {
        for (const op of ["INSERT", "UPDATE", "DELETE"]) {
          const row = op === "DELETE" ? "OLD" : "NEW";
          this.ctx.storage.sql.exec(
            // No OR IGNORE / upsert inside: an outer UPSERT (saveFile) overrides a trigger's
            // conflict policy, so the first-row insert is guarded with NOT EXISTS instead.
            `CREATE TRIGGER IF NOT EXISTS space_rev_${table}_${op.toLowerCase()} AFTER ${op} ON ${table} BEGIN
               INSERT INTO space_revs(space_id, rev) SELECT ${row}.${key}, 0
                 WHERE NOT EXISTS (SELECT 1 FROM space_revs WHERE space_id = ${row}.${key});
               UPDATE space_revs SET rev = rev + 1 WHERE space_id = ${row}.${key};
             END`,
          );
        }
      }
    });
  }

  /** Rank for the top (`end` false) or the end of a board column, ignoring `exceptId`. */
  private boardEdgeRank(spaceId: string, stage: string, end: boolean, exceptId: string): number {
    const row = this.ctx.storage.sql
      .exec(
        end
          ? "SELECT coalesce(min(rank), 2.0) - 1.0 AS r FROM space_board_cards WHERE space_id = ? AND stage = ? AND id <> ?"
          : "SELECT coalesce(max(rank), 0.0) + 1.0 AS r FROM space_board_cards WHERE space_id = ? AND stage = ? AND id <> ?",
        spaceId,
        stage,
        exceptId,
      )
      .toArray()[0];
    return Number(row?.r ?? 1);
  }

  async inviteDevice(space: string, action: InviteAction): Promise<SpaceRpcResult> {
    return this.ctx.storage.transactionSync(() => deviceInvite(this.ctx.storage.sql, space, action, Date.now()));
  }

  async deviceScope(hash: string) {
    const row = this.ctx.storage.sql.exec(`SELECT i.id,i.space_id,d.label,d.last_seen FROM device_invites i
      JOIN joined_devices d ON i.id=d.id WHERE i.device_hash=? AND i.revoked=0`, hash).toArray()[0];
    if (!row) return null;
    const now = Date.now();
    if (now - Number(row.last_seen) >= 60000) {
      this.ctx.storage.sql.exec("UPDATE joined_devices SET last_seen=? WHERE id=?", now, row.id);
    }
    return { space: String(row.space_id), id: String(row.id), label: String(row.label) };
  }

  async roomDeviceActive(id: string): Promise<boolean> {
    return this.ctx.storage.sql.exec("SELECT 1 FROM joined_devices WHERE id=?", id).toArray().length === 1;
  }

  async listDevices(space: string, caller: string | null): Promise<SpaceRpcResult> {
    const devices = this.ctx.storage.sql.exec(`SELECT d.id,d.label,d.joined_at AS joinedAt,d.last_seen AS lastSeen
      FROM joined_devices d JOIN device_invites i ON i.id=d.id WHERE i.space_id=? ORDER BY d.joined_at`, space).toArray();
    return { status: 200, bodyJson: JSON.stringify({ devices, canManage: !caller, deviceId: caller }) };
  }

  async removeDevice(space: string, id: string, caller: string | null): Promise<SpaceRpcResult> {
    return this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      if (caller && caller !== id) return { status: 403, bodyJson: JSON.stringify({ error: "Remove only this device." }) };
      const found = sql.exec("SELECT 1 FROM device_invites WHERE id=? AND space_id=? AND device_hash IS NOT NULL", id, space).toArray();
      if (!found.length) return { status: 404, bodyJson: JSON.stringify({ error: "Device not found." }) };
      sql.exec("UPDATE device_invites SET revoked=1 WHERE minted_by=? AND device_hash IS NULL", id);
      sql.exec("DELETE FROM joined_devices WHERE id=?", id);
      sql.exec("UPDATE device_invites SET revoked=1,device_hash=NULL WHERE id=?", id);
      sql.exec("DELETE FROM space_devices WHERE space_id=? AND device_id=?", space, id);
      const removedFromRooms = sql.exec("SELECT room_id FROM channels WHERE space_id=? AND room_id IS NOT NULL", space)
        .toArray().map(row => String(row.room_id)).filter(Boolean);
      return { status: 200, removedFromRooms, bodyJson: JSON.stringify({ removed: true }) };
    });
  }

  async listSpaces(scope: string | null = null): Promise<SpaceRpcResult> {
    const now = Date.now();
    const onlineCutoff = now - ONLINE_WINDOW_MS;
    const rows = this.ctx.storage.sql
      .exec(
        `SELECT s.id, s.slug, s.name, s.description, s.icon, s.color, s.ws_folder_name, s.created_at, s.updated_at,
          (SELECT count(*) FROM channels c WHERE c.space_id = s.id AND c.archived_at IS NULL) AS channel_count,
          (SELECT count(*) FROM space_devices d WHERE d.space_id = s.id AND d.last_seen > ?) AS online_devices
         FROM spaces s
         WHERE (? IS NULL OR s.id = ?)
         ORDER BY s.created_at ASC`,
        onlineCutoff, scope, scope,
      )
      .toArray();

    const spaces = rows.map((r) => ({
      id: String(r.id),
      slug: String(r.slug),
      name: String(r.name),
      description: String(r.description),
      icon: String(r.icon),
      color: spaceColorOf(r.color),
      wsFolderName: String(r.ws_folder_name),
      channelCount: Number(r.channel_count || 0),
      onlineDevices: Number(r.online_devices || 0),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
    return { status: 200, bodyJson: JSON.stringify({ spaces }) };
  }

  async createSpace(payloadJson: string): Promise<SpaceCreateRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const rawName = typeof payload.name === "string" ? payload.name.trim() : "";
    if (!rawName || rawName.length > 80 || CONTROL_RE.test(rawName)) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Space name is required." }) };
    }
    const name = clipped(rawName, 80);
    const slug = slugify(name, "space");
    const description = spaceDescription(payload.description);
    const rawWsName =
      typeof payload.wsFolderName === "string" && payload.wsFolderName.trim()
        ? payload.wsFolderName.trim()
        : `${slug}-ws`;
    const wsFolderName = slugify(rawWsName, `${slug}-ws`);
    const icon =
      typeof payload.icon === "string" && payload.icon.trim()
        ? clipped(payload.icon.trim().toUpperCase(), 3)
        : spaceInitials(name);
    const color = spaceColorOf(payload.color);
    const repos = Array.isArray(payload.repos)
      ? payload.repos
          .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
          .map((r) => clipped(r.trim(), 240))
          .slice(0, 8)
      : [];
    const pinnedBrief =
      typeof payload.pinnedBrief === "string" && payload.pinnedBrief.trim()
        ? clipped(payload.pinnedBrief.trim(), 1200)
        : `${defaultBriefPrefix(name)}Workspace layout: ./${wsFolderName}/{repos,docs,rules,share-resources}. Follow rules/AGENTS.md and docs/SETUP.md.`;

    const spaceId = crypto.randomUUID();
    const now = Date.now();
    const blueprint = defaultBlueprint(name, wsFolderName, repos);

    // Editable setup: `channels` (1 to 10 chat channels, none forced) replaces the default
    // #general and #dev-macos-win; the work rooms are always made. No `channels`: the defaults.
    let templateChats: Array<{ slug: string; topic: string }> | null = null;
    if (payload.channels !== undefined && payload.channels !== null) {
      const parsed = parseTemplateChannels(payload.channels, channelSlug, channelNameError);
      if ("error" in parsed) return { status: 400, bodyJson: JSON.stringify({ error: parsed.error }) };
      templateChats = parsed.channels;
    }

    const defaultChannels: Array<{
      slug: string;
      name: string;
      kind: string;
      category: string;
      topic: string;
    }> = [
      {
        slug: "general",
        name: "general",
        kind: "chat",
        category: "TEXT CHANNELS",
        topic: "Main team conversation, announcements & coordination",
      },
      {
        slug: "dev-macos-win",
        name: "dev-macos-win",
        kind: "chat",
        category: "TEXT CHANNELS",
        topic: "Cross-OS coding, builds & parity handoffs",
      },
      {
        slug: "task-board",
        name: "task-board",
        kind: "board",
        category: "WORKSPACE ROOMS",
        topic: "Shared Kanban task board across all devices in this Space",
      },
      {
        slug: "issues",
        name: "issues",
        kind: "issues",
        category: "WORKSPACE ROOMS",
        topic: "Cross-device bug reports, repro steps & verification",
      },
      {
        slug: "share-resources",
        name: "share-resources",
        kind: "resources",
        category: "RESOURCES & TOOLS",
        topic: "Synced docs/, rules/, share-resources/ & Space tools",
      },
    ];
    if (templateChats) {
      const chats = templateChats.map((c) => ({ slug: c.slug, name: c.slug, kind: "chat", category: "TEXT CHANNELS", topic: c.topic }));
      defaultChannels.splice(0, defaultChannels.findIndex((c) => c.kind !== "chat"), ...chats);
    }
    const firstChat = defaultChannels.find((c) => c.kind === "chat")?.slug || "general";

    const roomsToInit: SpaceCreateRoomInit[] = [];
    const createdChannels: Array<Record<string, unknown>> = [];

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO spaces(id, slug, name, description, icon, color, ws_folder_name, blueprint_json, pinned_brief, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        spaceId,
        slug,
        name,
        description,
        icon,
        color,
        wsFolderName,
        JSON.stringify(blueprint),
        pinnedBrief,
        now,
        now,
      );

      defaultChannels.forEach((ch, idx) => {
        const chId = crypto.randomUUID();
        const isChat = ch.kind === "chat";
        const roomId = isChat ? crypto.randomUUID() : null;
        const adminToken = isChat ? randomHex64() : null;
        this.ctx.storage.sql.exec(
          `INSERT INTO channels(id, space_id, slug, name, kind, category, topic, room_id, room_admin_token, position, created_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          chId,
          spaceId,
          ch.slug,
          ch.name,
          ch.kind,
          ch.category,
          ch.topic,
          roomId,
          adminToken,
          idx,
          now,
        );
        if (roomId && adminToken) {
          roomsToInit.push({
            channelId: chId,
            roomId,
            title: `${name} · #${ch.name}`,
            adminToken,
          });
        }
        createdChannels.push({
          id: chId,
          spaceId,
          slug: ch.slug,
          name: ch.name,
          kind: ch.kind,
          category: ch.category,
          topic: ch.topic,
          roomId,
          position: idx,
        });
      });

      const starterFiles = defaultStarterFiles(name, wsFolderName, description, firstChat);
      for (const file of starterFiles) {
        this.ctx.storage.sql.exec(
          `INSERT INTO space_files(space_id, rel_path, content, version, updated_by, updated_at)
           VALUES(?, ?, ?, 1, 'Starter Kit', ?)`,
          spaceId,
          file.relPath,
          file.content,
          now,
        );
      }
    });

    return {
      status: 200,
      roomsToInit,
      bodyJson: JSON.stringify({
        space: {
          id: spaceId,
          slug,
          name,
          description,
          icon,
          color,
          wsFolderName,
          blueprint,
          pinnedBrief,
          createdAt: now,
          updatedAt: now,
        },
        channels: createdChannels,
        // Feature flag: this relay made the `channels` the desktop asked for (editable setup).
        templateChannels: 1,
      }),
    };
  }

  async getSpace(spaceId: string): Promise<SpaceRpcResult> {
    const row = this.ctx.storage.sql
      .exec(
        `SELECT id, slug, name, description, icon, color, ws_folder_name, blueprint_json, pinned_brief, created_at, updated_at, done_issue
         FROM spaces WHERE id = ?`,
        spaceId,
      )
      .toArray()[0];
    if (!row) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Space not found." }) };
    }

    const channels = this.ctx.storage.sql
      .exec(
        `SELECT id, space_id, slug, name, kind, category, topic, room_id, position, created_at, archived_at, turns
         FROM channels WHERE space_id = ? ORDER BY position ASC, created_at ASC`,
        spaceId,
      )
      .toArray()
      .map((c) => ({
        id: String(c.id),
        spaceId: String(c.space_id),
        slug: String(c.slug),
        name: String(c.name),
        kind: String(c.kind),
        category: String(c.category),
        topic: String(c.topic),
        roomId: c.room_id === null ? null : String(c.room_id),
        position: Number(c.position || 0),
        createdAt: Number(c.created_at),
        archived: c.archived_at !== null && c.archived_at !== undefined,
        archivedAt: c.archived_at === null || c.archived_at === undefined ? null : Number(c.archived_at),
        turns: storedTurns(c.turns),
      }));

    const files = this.ctx.storage.sql
      .exec(
        `SELECT rel_path, content, version, updated_by, updated_at
         FROM space_files WHERE space_id = ? ORDER BY rel_path ASC`,
        spaceId,
      )
      .toArray()
      .map((f) => ({
        relPath: String(f.rel_path),
        content: String(f.content),
        bytes: new TextEncoder().encode(String(f.content)).byteLength,
        version: Number(f.version || 1),
        updatedBy: String(f.updated_by),
        updatedAt: Number(f.updated_at),
      }));

    const issues = this.ctx.storage.sql
      .exec(
        `SELECT id, channel_id, number, title, body, status, priority, assignee, assignee_id, author, device, created_at, updated_at, card_id
         FROM space_issues WHERE space_id = ? ORDER BY number DESC LIMIT 100`,
        spaceId,
      )
      .toArray()
      .map((i) => ({
        id: String(i.id),
        channelId: String(i.channel_id),
        number: Number(i.number),
        title: String(i.title),
        body: String(i.body),
        status: String(i.status),
        priority: String(i.priority),
        assignee: String(i.assignee),
        assigneeId: String(i.assignee_id ?? ""),
        author: String(i.author),
        device: String(i.device),
        createdAt: Number(i.created_at),
        updatedAt: Number(i.updated_at),
        cardId: String(i.card_id ?? ""),
      }));

    // How many notes each card has, and its latest review.
    const notes = new Map(
      this.ctx.storage.sql
        .exec(
          `SELECT card_id, sum(kind NOT IN ('move','assign')) AS n,
                  (SELECT r.verdict FROM space_card_activity r WHERE r.space_id = a.space_id AND r.card_id = a.card_id AND r.kind = 'review' ORDER BY r.seq DESC LIMIT 1) AS review
           FROM space_card_activity a WHERE space_id = ? GROUP BY card_id`,
          spaceId,
        )
        .toArray()
        .map((r) => [String(r.card_id), { notes: Number(r.n), review: String(r.review ?? "") }]),
    );
    const boardCards = this.ctx.storage.sql
      .exec(
        `SELECT id, channel_id, title, body, stage, assignee, assignee_id, author, created_at, updated_at, rank, issue_id, result
         FROM space_board_cards WHERE space_id = ? ORDER BY rank DESC, updated_at DESC, id LIMIT 200`,
        spaceId,
      )
      .toArray()
      .map((b) => ({
        id: String(b.id),
        channelId: String(b.channel_id),
        title: String(b.title),
        body: String(b.body),
        stage: String(b.stage),
        assignee: String(b.assignee),
        assigneeId: String(b.assignee_id ?? ""),
        author: String(b.author),
        createdAt: Number(b.created_at),
        updatedAt: Number(b.updated_at),
        rank: Number(b.rank),
        issueId: String(b.issue_id ?? ""),
        result: String(b.result ?? ""),
        ...(notes.get(String(b.id)) ?? { notes: 0, review: "" }),
      }));

    const onlineCutoff = Date.now() - ONLINE_WINDOW_MS;
    const devices = this.ctx.storage.sql
      .exec(
        `SELECT device_id, device_name, platform, ws_path, agents_json, last_seen
         FROM space_devices WHERE space_id = ? ORDER BY last_seen DESC`,
        spaceId,
      )
      .toArray()
      .map((d) => {
        let agents: unknown[] = [];
        try {
          agents = JSON.parse(String(d.agents_json || "[]")) as unknown[];
        } catch {
          agents = [];
        }
        return {
          deviceId: String(d.device_id),
          deviceName: String(d.device_name),
          platform: String(d.platform),
          wsPath: String(d.ws_path),
          agents,
          lastSeen: Number(d.last_seen),
          online: Number(d.last_seen) > onlineCutoff,
        };
      });

    let blueprint: unknown = {};
    try {
      blueprint = JSON.parse(String(row.blueprint_json));
    } catch {
      blueprint = {};
    }

    return {
      status: 200,
      bodyJson: JSON.stringify({
        space: {
          id: String(row.id),
          slug: String(row.slug),
          name: String(row.name),
          description: String(row.description),
          icon: String(row.icon),
          color: spaceColorOf(row.color),
          wsFolderName: String(row.ws_folder_name),
          blueprint,
          pinnedBrief: String(row.pinned_brief),
          createdAt: Number(row.created_at),
          updatedAt: Number(row.updated_at),
          settings: { doneIssue: doneIssueOf(row.done_issue) },
        },
        channels,
        files,
        issues,
        boardCards,
        // Feature flag for clients: board cards carry `rank` and PATCH accepts `before`.
        boardOrder: 1,
        // Feature flag: issues carry `cardId`, cards carry `issueId`, POST board accepts
        // `issueId`, and issues accept the "in_progress" status.
        issueWork: 1,
        // Feature flag for clients: channel rename / topic / archive / delete / order and
        // message edit / delete / pin routes exist (W2 channels).
        channelManage: 1,
        // Feature flag: GET and DELETE channels/:id/files exist (file space of a channel).
        channelFiles: 1,
        devices,
        // Feature flag: PATCH board/:id accepts title and body, and DELETE board/:id exists.
        boardEdit: 1,
        // W3 feature flags: issues and cards carry `assigneeId` (and accept it); PATCH
        // /v1/spaces/:id accepts `settings.doneIssue`; deleting a chat channel closes its room.
        assigneeIds: 1,
        spaceSettings: 1,
        channelClose: 1,
        // Feature flags: PATCH /v1/spaces/:id also accepts name, icon, color and description
        // (the Space carries `color`), and DELETE /v1/spaces/:id {confirm} deletes the Space.
        spaceEdit: 1,
        spaceDelete: 1,
        // Feature flag: device agents carry the shared agent profile (role, persona summary,
        // instructions unless private), clipped; the members route has it too.
        agentProfiles: 1,
        // Feature flag (editable setup): PATCH /v1/spaces/:id also takes pinnedBrief,
        // requiredKeys and folders, DELETE /v1/spaces/:id/files {relPath} exists, and POST
        // /v1/spaces takes the chat `channels` of a template.
        setupEdit: 1,
        // Feature flag (Space repos & auto checkpoint): PATCH /v1/spaces/:id also takes
        // `repos` [{name, url, branch?}] and `autoCheckpoint` boolean.
        setupRepos: 1,
        // Feature flag: board cards carry `result` (PATCH board/:id accepts it).
        boardResult: 1,
        // Feature flag: board/:id/activity exists, cards carry `notes` and `review`, and PATCH
        // board/:id takes `by`, `byId` and `device` (who moved or assigned it).
        cardActivity: 1,
        // Feature flag: board/:id/pictures exists, and a note takes `pictures` (their IDs).
        cardPictures: 1,
        // Feature flag (turn-taking): channels carry `turns` {mode, pipeline, hops} and
        // PATCH /channels/:id accepts it.
        channelTurns: 1,
        // Feature flag: GET files/history exists, and PUT files checks `baseVersion`.
        fileHistory: 1,
      }),
    };
  }

  async createChannel(
    spaceId: string,
    payloadJson: string,
  ): Promise<SpaceCreateRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const space = this.ctx.storage.sql
      .exec("SELECT name FROM spaces WHERE id = ?", spaceId)
      .toArray()[0];
    if (!space) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Space not found." }) };
    }
    const nameError = channelNameError(payload.name);
    if (nameError) {
      return { status: 400, bodyJson: JSON.stringify({ error: nameError }) };
    }
    const rawName = String(payload.name).trim();
    const kind =
      typeof payload.kind === "string" && CHANNEL_KINDS.has(payload.kind)
        ? payload.kind
        : "chat";
    const slug = channelSlug(rawName);
    // One channel per name: a double submit or a second device must not create a twin #dev.
    const taken = this.ctx.storage.sql
      .exec("SELECT 1 FROM channels WHERE space_id = ? AND slug = ?", spaceId, slug)
      .toArray()[0];
    if (taken) {
      return {
        status: 409,
        bodyJson: JSON.stringify({ error: `A channel named #${slug} already exists in this Space.` }),
      };
    }
    const category =
      typeof payload.category === "string" && payload.category.trim()
        ? clipped(payload.category.trim().toUpperCase(), 32)
        : kind === "chat"
          ? "TEXT CHANNELS"
          : kind === "resources"
            ? "RESOURCES & TOOLS"
            : "WORKSPACE ROOMS";
    const topic =
      typeof payload.topic === "string" ? clipped(payload.topic.trim(), 240) : "";

    const chId = crypto.randomUUID();
    const isChat = kind === "chat";
    const roomId = isChat ? crypto.randomUUID() : null;
    const adminToken = isChat ? randomHex64() : null;
    const now = Date.now();
    const maxPos = this.ctx.storage.sql
      .exec("SELECT coalesce(max(position), -1) AS p FROM channels WHERE space_id = ?", spaceId)
      .toArray()[0];
    const position = Number(maxPos?.p ?? -1) + 1;

    this.ctx.storage.sql.exec(
      `INSERT INTO channels(id, space_id, slug, name, kind, category, topic, room_id, room_admin_token, position, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      chId,
      spaceId,
      slug,
      slug,
      kind,
      category,
      topic,
      roomId,
      adminToken,
      position,
      now,
    );

    const roomsToInit: SpaceCreateRoomInit[] =
      roomId && adminToken
        ? [
            {
              channelId: chId,
              roomId,
              title: `${String(space.name)} · #${slug}`,
              adminToken,
            },
          ]
        : [];

    return {
      status: 200,
      roomsToInit,
      bodyJson: JSON.stringify({
        channel: {
          id: chId,
          spaceId,
          slug,
          name: slug,
          kind,
          category,
          topic,
          roomId,
          position,
          createdAt: now,
        },
      }),
    };
  }

  async getChannelRoomAdmin(
    spaceId: string,
    channelId: string,
  ): Promise<ChannelAdminRpcResult> {
    const row = this.ctx.storage.sql
      .exec(
        `SELECT c.name, c.kind, c.room_id, c.room_admin_token, s.name AS space_name
         FROM channels c JOIN spaces s ON s.id = c.space_id
         WHERE c.space_id = ? AND c.id = ?`,
        spaceId,
        channelId,
      )
      .toArray()[0];
    if (!row || String(row.kind) !== "chat" || !row.room_id || !row.room_admin_token) {
      return {
        status: 404,
        bodyJson: JSON.stringify({ error: "Chat channel not found." }),
      };
    }
    return {
      status: 200,
      roomId: String(row.room_id),
      adminToken: String(row.room_admin_token),
      title: `${String(row.space_name)} · #${String(row.name)}`,
      bodyJson: JSON.stringify({ ok: true }),
    };
  }

  /** Channel + device heartbeats for the Members drawer (no files, no messages). */
  async getChannelMembersSource(
    spaceId: string,
    channelId: string,
  ): Promise<ChannelMembersSourceRpcResult> {
    const row = this.ctx.storage.sql
      .exec(
        `SELECT id, name, kind, room_id FROM channels WHERE space_id = ? AND id = ?`,
        spaceId,
        channelId,
      )
      .toArray()[0];
    if (!row) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Channel not found." }) };
    }
    const devices: HubDeviceRow[] = this.ctx.storage.sql
      .exec(
        `SELECT device_id, device_name, platform, ws_path, agents_json, last_seen
         FROM space_devices WHERE space_id = ?`,
        spaceId,
      )
      .toArray()
      .map((d) => ({
        deviceId: String(d.device_id),
        deviceName: String(d.device_name),
        platform: String(d.platform),
        wsPath: String(d.ws_path),
        agentsJson: String(d.agents_json || "[]"),
        lastSeen: Number(d.last_seen),
      }));
    return {
      status: 200,
      bodyJson: JSON.stringify({ ok: true }),
      channel: { id: String(row.id), name: String(row.name) },
      roomId: String(row.kind) === "chat" && row.room_id ? String(row.room_id) : null,
      devices,
    };
  }

  async saveFile(spaceId: string, payloadJson: string): Promise<SpaceRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const relPath = typeof payload.relPath === "string" ? payload.relPath.trim() : "";
    if (!isSafeRelPath(relPath)) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Files must be inside docs/, rules/ or share-resources/, without dot-segments." }) };
    }
    const content = typeof payload.content === "string" ? payload.content : null;
    if (content === null || new TextEncoder().encode(content).byteLength > MAX_FILE_BYTES) {
      return {
        status: 400,
        bodyJson: JSON.stringify({ error: "File content missing or exceeds 512 KiB limit." }),
      };
    }
    const others = this.ctx.storage.sql
      .exec(
        `SELECT count(*) AS n, coalesce(sum(length(CAST(content AS BLOB))), 0) AS bytes
         FROM space_files WHERE space_id = ? AND rel_path <> ?`,
        spaceId,
        relPath,
      )
      .toArray()[0];
    if (
      Number(others?.n || 0) >= MAX_SPACE_FILES ||
      Number(others?.bytes || 0) + new TextEncoder().encode(content).byteLength > MAX_SPACE_FILE_BYTES
    ) {
      return {
        status: 413,
        bodyJson: JSON.stringify({ error: `A Space keeps at most ${MAX_SPACE_FILES} files and 5 MiB in total. Remove a file first.` }),
      };
    }
    // A device that says which version it changed can't undo what another device saved meanwhile.
    // `baseVersion: 0` means "there was no such file". Older apps send nothing and the last save wins.
    if (Number.isInteger(payload.baseVersion)) {
      const now = this.ctx.storage.sql
        .exec("SELECT version, updated_by, updated_at FROM space_files WHERE space_id = ? AND rel_path = ?", spaceId, relPath)
        .toArray()[0];
      if (Number(now?.version || 0) !== payload.baseVersion) {
        return {
          status: 409,
          bodyJson: JSON.stringify({
            error: "This file was changed in the Space since you opened it.",
            version: Number(now?.version || 0),
            updatedBy: String(now?.updated_by || ""),
            updatedAt: Number(now?.updated_at || 0),
          }),
        };
      }
    }
    const updatedBy =
      typeof payload.updatedBy === "string" && payload.updatedBy.trim()
        ? clipped(payload.updatedBy.trim(), 80)
        : "Teammate";
    const now = Date.now();
    this.keepPastVersion(spaceId, relPath, content);
    this.ctx.storage.sql.exec(
      `INSERT INTO space_files(space_id, rel_path, content, version, updated_by, updated_at)
       VALUES(?, ?, ?, 1, ?, ?)
       ON CONFLICT(space_id, rel_path) DO UPDATE SET
         content = excluded.content,
         version = version + 1,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      spaceId,
      relPath,
      content,
      updatedBy,
      now,
    );
    const saved = this.ctx.storage.sql
      .exec(
        "SELECT rel_path, version, updated_by, updated_at FROM space_files WHERE space_id = ? AND rel_path = ?",
        spaceId,
        relPath,
      )
      .toArray()[0];
    return {
      status: 200,
      bodyJson: JSON.stringify({
        file: {
          relPath: String(saved.rel_path),
          version: Number(saved.version),
          updatedBy: String(saved.updated_by),
          updatedAt: Number(saved.updated_at),
        },
      }),
    };
  }

  /** Puts the copy a save is about to replace in the file's history, then drops the oldest ones. */
  private keepPastVersion(spaceId: string, relPath: string, next: string): void {
    const sql = this.ctx.storage.sql;
    const old = sql
      .exec("SELECT content, version, updated_by, updated_at FROM space_files WHERE space_id = ? AND rel_path = ?", spaceId, relPath)
      .toArray()[0];
    if (!old || String(old.content) === next) return;
    const size = (text: string) => new TextEncoder().encode(text).byteLength;
    const bytes = size(String(old.content));
    sql.exec(
      `INSERT OR REPLACE INTO space_file_versions(space_id, rel_path, version, content, bytes, before_shrink, updated_by, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
      spaceId, relPath, Number(old.version), String(old.content), bytes,
      bytes >= SHRINK_MIN_BYTES && size(next) * 2 < bytes ? 1 : 0, String(old.updated_by), Number(old.updated_at),
    );
    const drop = (path: string, version: number) =>
      sql.exec("DELETE FROM space_file_versions WHERE space_id = ? AND rel_path = ? AND version = ?", spaceId, path, version);
    let shrinks = 0;
    sql
      .exec("SELECT version, before_shrink FROM space_file_versions WHERE space_id = ? AND rel_path = ? ORDER BY version DESC", spaceId, relPath)
      .toArray()
      .forEach((row, i) => {
        const kept = Number(row.before_shrink) === 1 && ++shrinks <= MAX_BEFORE_SHRINK;
        if (i >= MAX_PAST_VERSIONS && !kept) drop(relPath, Number(row.version));
      });
    // The whole Space's history has its own limit; the oldest copies go first, ordinary ones before the others.
    const all = sql
      .exec("SELECT rel_path, version, bytes FROM space_file_versions WHERE space_id = ? ORDER BY before_shrink ASC, updated_at ASC", spaceId)
      .toArray();
    let total = all.reduce((sum, row) => sum + Number(row.bytes), 0);
    for (const row of all) {
      if (total <= MAX_PAST_BYTES) break;
      drop(String(row.rel_path), Number(row.version));
      total -= Number(row.bytes);
    }
  }

  /** GET /v1/spaces/:id/files/history?path=…[&version=N]: the earlier copies of a file, or the text of one. */
  async fileHistory(spaceId: string, relPath: string, version: number | null): Promise<SpaceRpcResult> {
    if (!isSafeRelPath(relPath)) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Files must be inside docs/, rules/ or share-resources/, without dot-segments." }) };
    }
    const row = (r: Record<string, unknown>) => ({
      version: Number(r.version),
      bytes: Number(r.bytes),
      beforeShrink: Number(r.before_shrink) === 1,
      updatedBy: String(r.updated_by),
      updatedAt: Number(r.updated_at),
    });
    if (version !== null) {
      const one = this.ctx.storage.sql
        .exec("SELECT * FROM space_file_versions WHERE space_id = ? AND rel_path = ? AND version = ?", spaceId, relPath, version)
        .toArray()[0];
      if (!one) return { status: 404, bodyJson: JSON.stringify({ error: "That version is no longer kept." }) };
      return { status: 200, bodyJson: JSON.stringify({ ...row(one), content: String(one.content) }) };
    }
    const versions = this.ctx.storage.sql
      .exec(
        `SELECT version, bytes, before_shrink, updated_by, updated_at FROM space_file_versions
         WHERE space_id = ? AND rel_path = ? ORDER BY version DESC`,
        spaceId,
        relPath,
      )
      .toArray()
      .map(row);
    return { status: 200, bodyJson: JSON.stringify({ relPath, versions }) };
  }

  /** DELETE /v1/spaces/:id/files — { relPath }. Its earlier copies go too, so a secret saved by
   *  mistake does not stay behind. Devices keep their copy; new devices never get it. */
  async deleteFile(spaceId: string, payloadJson: string): Promise<SpaceRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson || "{}") as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const relPath = typeof payload.relPath === "string" ? payload.relPath.trim() : "";
    if (!isSafeRelPath(relPath)) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Files must be inside docs/, rules/ or share-resources/, without dot-segments." }) };
    }
    const row = this.ctx.storage.sql
      .exec("SELECT 1 FROM space_files WHERE space_id = ? AND rel_path = ?", spaceId, relPath)
      .toArray()[0];
    if (!row) return { status: 404, bodyJson: JSON.stringify({ error: "File not found in this Space." }) };
    this.ctx.storage.sql.exec("DELETE FROM space_files WHERE space_id = ? AND rel_path = ?", spaceId, relPath);
    this.ctx.storage.sql.exec("DELETE FROM space_file_versions WHERE space_id = ? AND rel_path = ?", spaceId, relPath);
    return { status: 200, bodyJson: JSON.stringify({ ok: true, relPath }) };
  }

  async createIssue(spaceId: string, payloadJson: string): Promise<SpaceRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    if (!title || title.length > 200) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Issue title is required." }) };
    }
    const channelId = typeof payload.channelId === "string" ? payload.channelId.trim() : "";
    const body = typeof payload.body === "string" ? clipped(payload.body, 16_000) : "";
    const priority =
      typeof payload.priority === "string" && ISSUE_PRIORITIES.has(payload.priority)
        ? payload.priority
        : "medium";
    const assignee =
      typeof payload.assignee === "string" ? clipped(payload.assignee.trim(), 80) : "";
    const author =
      typeof payload.author === "string" && payload.author.trim()
        ? clipped(payload.author.trim(), 80)
        : "You";
    const device =
      typeof payload.device === "string" ? clipped(payload.device.trim(), 80) : "";
    const assigneeId = nextAssigneeId(payload, assignee, null);
    if (assigneeId === undefined) return BAD_ASSIGNEE_ID;
    const now = Date.now();
    const id = crypto.randomUUID();

    const maxNum = this.ctx.storage.sql
      .exec("SELECT coalesce(max(number), 0) AS n FROM space_issues WHERE space_id = ?", spaceId)
      .toArray()[0];
    const number = Number(maxNum?.n || 0) + 1;

    this.ctx.storage.sql.exec(
      `INSERT INTO space_issues(id, space_id, channel_id, number, title, body, status, priority, assignee, assignee_id, author, device, created_at, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
      id,
      spaceId,
      channelId,
      number,
      clipped(title, 200),
      body,
      priority,
      assignee,
      assigneeId,
      author,
      device,
      now,
      now,
    );
    return {
      status: 200,
      bodyJson: JSON.stringify({
        issue: {
          id,
          channelId,
          number,
          title: clipped(title, 200),
          body,
          status: "open",
          priority,
          assignee,
          assigneeId,
          author,
          device,
          createdAt: now,
          updatedAt: now,
        },
      }),
    };
  }

  async updateIssue(
    spaceId: string,
    issueId: string,
    payloadJson: string,
  ): Promise<SpaceRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const existing = this.ctx.storage.sql
      .exec("SELECT id, status, priority, assignee, assignee_id FROM space_issues WHERE space_id = ? AND id = ?", spaceId, issueId)
      .toArray()[0];
    if (!existing) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Issue not found." }) };
    }
    // A value the relay does not know is refused, not silently ignored, so UI/relay drift shows.
    if (payload.status !== undefined && !(typeof payload.status === "string" && ISSUE_STATUSES.has(payload.status))) {
      return { status: 400, bodyJson: JSON.stringify({ error: `Unknown issue status. Use one of: ${[...ISSUE_STATUSES].join(", ")}.` }) };
    }
    if (payload.priority !== undefined && !(typeof payload.priority === "string" && ISSUE_PRIORITIES.has(payload.priority))) {
      return { status: 400, bodyJson: JSON.stringify({ error: `Unknown issue priority. Use one of: ${[...ISSUE_PRIORITIES].join(", ")}.` }) };
    }
    const status =
      typeof payload.status === "string" && ISSUE_STATUSES.has(payload.status)
        ? payload.status
        : String(existing.status);
    const priority =
      typeof payload.priority === "string" && ISSUE_PRIORITIES.has(payload.priority)
        ? payload.priority
        : String(existing.priority);
    const assignee =
      typeof payload.assignee === "string"
        ? clipped(payload.assignee.trim(), 80)
        : String(existing.assignee);
    const assigneeId = nextAssigneeId(payload, assignee, {
      assignee: String(existing.assignee),
      assigneeId: String(existing.assignee_id ?? ""),
    });
    if (assigneeId === undefined) return BAD_ASSIGNEE_ID;
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "UPDATE space_issues SET status = ?, priority = ?, assignee = ?, assignee_id = ?, updated_at = ? WHERE space_id = ? AND id = ?",
      status,
      priority,
      assignee,
      assigneeId,
      now,
      spaceId,
      issueId,
    );
    return { status: 200, bodyJson: JSON.stringify({ ok: true, id: issueId, status, priority, assignee, assigneeId }) };
  }

  async createBoardCard(spaceId: string, payloadJson: string): Promise<SpaceRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    if (!title || title.length > 200) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Card title is required." }) };
    }
    const channelId = typeof payload.channelId === "string" ? payload.channelId.trim() : "";
    const body = typeof payload.body === "string" ? clipped(payload.body, 8_000) : "";
    const stage =
      typeof payload.stage === "string" && BOARD_STAGES.has(payload.stage)
        ? payload.stage
        : "open";
    const assignee =
      typeof payload.assignee === "string" ? clipped(payload.assignee.trim(), 80) : "";
    const author =
      typeof payload.author === "string" && payload.author.trim()
        ? clipped(payload.author.trim(), 80)
        : "You";
    const assigneeId = nextAssigneeId(payload, assignee, null);
    if (assigneeId === undefined) return BAD_ASSIGNEE_ID;
    // A suggested card (Century's cards-propose) brings its own ID, so sending it again after a
    // lost answer, or confirming on two computers at once, gives the card it already made.
    const givenId = typeof payload.id === "string" && /^cp-[A-Za-z0-9-]{4,90}$/.test(payload.id) ? payload.id : "";
    if (givenId) {
      const row = this.ctx.storage.sql
        .exec(
          "SELECT id, channel_id, title, body, stage, assignee, assignee_id, author, created_at, updated_at, rank, issue_id FROM space_board_cards WHERE space_id = ? AND id = ?",
          spaceId,
          givenId,
        )
        .toArray()[0];
      if (row) return { status: 200, bodyJson: JSON.stringify({ existing: true, card: boardCardRow(row) }) };
    }
    // Start work on an issue: the card links to the issue and the issue to the card. An issue
    // has one card; asking again returns the card it already has (two devices, or an agent
    // claiming an issue someone already started).
    let issueId = "";
    if (payload.issueId !== undefined) {
      if (typeof payload.issueId !== "string" || !payload.issueId.trim()) {
        return { status: 400, bodyJson: JSON.stringify({ error: "Use an issue ID for issueId." }) };
      }
      const issue = this.ctx.storage.sql
        .exec("SELECT id, card_id FROM space_issues WHERE space_id = ? AND id = ?", spaceId, payload.issueId.trim())
        .toArray()[0];
      if (!issue) return { status: 404, bodyJson: JSON.stringify({ error: "Issue not found." }) };
      issueId = String(issue.id);
      const linked = String(issue.card_id ?? "");
      const existing = linked
        ? this.ctx.storage.sql
            .exec(
              "SELECT id, channel_id, title, body, stage, assignee, assignee_id, author, created_at, updated_at, rank, issue_id FROM space_board_cards WHERE space_id = ? AND id = ?",
              spaceId,
              linked,
            )
            .toArray()[0]
        : undefined;
      if (existing) {
        return {
          status: 200,
          bodyJson: JSON.stringify({
            existing: true,
            card: boardCardRow(existing),
          }),
        };
      }
    }
    const now = Date.now();
    // IDs are unique across all Spaces here. One another Space already uses is not taken from the
    // sender: the card gets its own.
    const taken = givenId && this.ctx.storage.sql.exec("SELECT 1 FROM space_board_cards WHERE id = ?", givenId).toArray().length > 0;
    const id = givenId && !taken ? givenId : crypto.randomUUID();
    const rank = this.boardEdgeRank(spaceId, stage, payload.position === "end", id);
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO space_board_cards(id, space_id, channel_id, title, body, stage, assignee, assignee_id, author, created_at, updated_at, rank, issue_id)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        spaceId,
        channelId,
        clipped(title, 200),
        body,
        stage,
        assignee,
        assigneeId,
        author,
        now,
        now,
        rank,
        issueId,
      );
      if (issueId) {
        this.ctx.storage.sql.exec("UPDATE space_issues SET card_id = ? WHERE space_id = ? AND id = ?", id, spaceId, issueId);
      }
    });
    return {
      status: 200,
      bodyJson: JSON.stringify({
        card: { id, channelId, title: clipped(title, 200), body, stage, assignee, assigneeId, author, createdAt: now, updatedAt: now, rank, issueId },
      }),
    };
  }

  async updateBoardCard(
    spaceId: string,
    cardId: string,
    payloadJson: string,
  ): Promise<SpaceRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const existing = this.ctx.storage.sql
      .exec("SELECT id, title, body, stage, assignee, assignee_id, rank, result FROM space_board_cards WHERE space_id = ? AND id = ?", spaceId, cardId)
      .toArray()[0];
    if (!existing) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Card not found." }) };
    }
    if (payload.stage !== undefined && (typeof payload.stage !== "string" || !BOARD_STAGES.has(payload.stage))) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Choose a stage on this board." }) };
    }
    const from = String(existing.stage);
    const stage = typeof payload.stage === "string" ? payload.stage : from;
    // Order semantics match the local board (src-tauri/src/store/board_order.rs):
    // before absent = top on a stage change (no-op otherwise), before id = above
    // that card, before null = end, position "top" = top. fromStage guards races.
    const conflict = {
      status: 409,
      bodyJson: JSON.stringify({ error: "The board changed while you were moving this card. Refresh and try again." }),
    };
    if (payload.fromStage !== undefined && payload.fromStage !== from) return conflict;
    // Who the sender saw on it: two agents that take a card nobody has, one gets it.
    if (payload.fromAssigneeId !== undefined && payload.fromAssigneeId !== String(existing.assignee_id ?? "")) return conflict;
    const hasBefore = Object.prototype.hasOwnProperty.call(payload, "before");
    const before = payload.before;
    if (hasBefore && before !== null && typeof before !== "string") {
      return { status: 400, bodyJson: JSON.stringify({ error: "Use a card ID or null for before." }) };
    }
    if (payload.position !== undefined && (payload.position !== "top" || hasBefore)) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Use position top, or before with a card ID or null." }) };
    }
    const assignee =
      typeof payload.assignee === "string"
        ? clipped(payload.assignee.trim(), 80)
        : String(existing.assignee);
    const assigneeId = nextAssigneeId(payload, assignee, {
      assignee: String(existing.assignee),
      assigneeId: String(existing.assignee_id ?? ""),
    });
    if (assigneeId === undefined) return BAD_ASSIGNEE_ID;
    // Card edit (`boardEdit` in the Space detail): title and notes change in place.
    if (payload.title !== undefined && (typeof payload.title !== "string" || !payload.title.trim() || payload.title.trim().length > 200)) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Card title is required." }) };
    }
    if (payload.body !== undefined && typeof payload.body !== "string") {
      return { status: 400, bodyJson: JSON.stringify({ error: "Card notes must be text." }) };
    }
    if (payload.result !== undefined && typeof payload.result !== "string") {
      return { status: 400, bodyJson: JSON.stringify({ error: "Card result must be text." }) };
    }
    const title = typeof payload.title === "string" ? payload.title.trim() : String(existing.title);
    const body = typeof payload.body === "string" ? clipped(payload.body, 8_000) : String(existing.body);
    const result = typeof payload.result === "string" ? clipped(payload.result.trim(), 2_000) : String(existing.result ?? "");
    const changed = stage !== from;
    let rank = Number(existing.rank);
    const renumber: string[] = [];
    if (typeof before === "string") {
      if (before === cardId) return conflict;
      const anchor = this.ctx.storage.sql
        .exec("SELECT stage FROM space_board_cards WHERE space_id = ? AND id = ?", spaceId, before)
        .toArray()[0];
      if (!anchor || String(anchor.stage) !== stage) return conflict;
      const order = this.ctx.storage.sql
        .exec(
          "SELECT id FROM space_board_cards WHERE space_id = ? AND stage = ? AND id <> ? ORDER BY rank DESC, updated_at DESC, id",
          spaceId,
          stage,
          cardId,
        )
        .toArray()
        .map((row) => String(row.id));
      order.splice(order.indexOf(before), 0, cardId);
      renumber.push(...order);
    } else if (hasBefore) {
      rank = this.boardEdgeRank(spaceId, stage, true, cardId);
    } else if (changed || payload.position === "top") {
      rank = this.boardEdgeRank(spaceId, stage, false, cardId);
    }
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      renumber.forEach((id, index) => {
        const value = renumber.length - index;
        if (id === cardId) rank = value;
        else this.ctx.storage.sql.exec("UPDATE space_board_cards SET rank = ? WHERE space_id = ? AND id = ?", value, spaceId, id);
      });
      // A reorder alone is not card activity; a stage, assignee, title or notes change is.
      const touched = changed || assignee !== String(existing.assignee) || title !== String(existing.title) || body !== String(existing.body) || result !== String(existing.result ?? "");
      this.ctx.storage.sql.exec(
        "UPDATE space_board_cards SET title = ?, body = ?, result = ?, stage = ?, assignee = ?, assignee_id = ?, rank = ?, updated_at = CASE WHEN ? THEN ? ELSE updated_at END WHERE space_id = ? AND id = ?",
        title,
        body,
        result,
        stage,
        assignee,
        assigneeId,
        rank,
        touched ? 1 : 0,
        now,
        spaceId,
        cardId,
      );
      const actor = actorOf(payload);
      const log = (kind: string, was: string, is: string) => {
        if (was !== is) this.addActivity(spaceId, cardId, { id: "", kind, body: "", verdict: "", author: actor.by, authorId: actor.byId, device: actor.device }, { from: was, to: is }, now);
      };
      log("move", from, stage);
      log("assign", String(existing.assignee), assignee);
      this.ctx.storage.sql.exec(
        `DELETE FROM space_card_activity WHERE space_id = ? AND card_id = ? AND kind IN ('move','assign') AND seq <= (
           SELECT seq FROM space_card_activity WHERE space_id = ? AND card_id = ? AND kind IN ('move','assign') ORDER BY seq DESC LIMIT 1 OFFSET ?)`,
        spaceId, cardId, spaceId, cardId, ACTIVITY_MOVES_MAX,
      );
    });
    return { status: 200, bodyJson: JSON.stringify({ ok: true, id: cardId, title, body, result, stage, assignee, assigneeId, rank }) };
  }

  private addActivity(
    spaceId: string,
    cardId: string,
    row: { id: string; kind: string; body: string; verdict: string; author: string; authorId: string; device: string },
    data: Record<string, unknown>,
    now: number,
  ): string {
    const id = row.id || `ca-${crypto.randomUUID()}`;
    this.ctx.storage.sql.exec(
      `INSERT INTO space_card_activity(id, space_id, card_id, kind, body, verdict, data_json, author, author_id, device, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, spaceId, cardId, row.kind, row.body, row.verdict, JSON.stringify(data), row.author, row.authorId, row.device, now,
    );
    return id;
  }

  private hasCard(spaceId: string, cardId: string): boolean {
    return this.ctx.storage.sql.exec("SELECT 1 FROM space_board_cards WHERE space_id = ? AND id = ?", spaceId, cardId).toArray().length > 0;
  }

  /** A card's activity, oldest first (the newest ACTIVITY_READ_MAX rows). */
  async cardActivity(spaceId: string, cardId: string): Promise<SpaceRpcResult> {
    if (!this.hasCard(spaceId, cardId)) return { status: 404, bodyJson: JSON.stringify({ error: "Card not found." }) };
    const rows = this.ctx.storage.sql
      .exec("SELECT * FROM space_card_activity WHERE space_id = ? AND card_id = ? ORDER BY seq DESC LIMIT ?", spaceId, cardId, ACTIVITY_READ_MAX + 1)
      .toArray();
    return {
      status: 200,
      bodyJson: JSON.stringify({ activity: rows.slice(0, ACTIVITY_READ_MAX).reverse().map(activityRow), more: rows.length > ACTIVITY_READ_MAX }),
    };
  }

  async addCardActivity(spaceId: string, cardId: string, payloadJson: string): Promise<SpaceRpcResult> {
    let payload: unknown;
    try {
      payload = JSON.parse(payloadJson);
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const row = checkedActivity((payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>);
    if (typeof row === "string") return { status: 400, bodyJson: JSON.stringify({ error: row }) };
    if (!this.hasCard(spaceId, cardId)) return { status: 404, bodyJson: JSON.stringify({ error: "Card not found." }) };
    const read = (id: string) => this.ctx.storage.sql.exec("SELECT * FROM space_card_activity WHERE id = ?", id).toArray()[0];
    if (row.id) {
      const had = read(row.id);
      if (had && String(had.space_id) === spaceId && String(had.card_id) === cardId) {
        return { status: 200, bodyJson: JSON.stringify({ existing: true, item: activityRow(had) }) };
      }
      // An ID used on another card is not taken from the sender.
      if (had) row.id = "";
    }
    const count = Number(this.ctx.storage.sql.exec("SELECT count(*) AS n FROM space_card_activity WHERE space_id = ? AND card_id = ? AND kind NOT IN ('move','assign')", spaceId, cardId).one().n);
    if (count >= ACTIVITY_CARD_MAX) return { status: 409, bodyJson: JSON.stringify({ error: "This card is full. Go on in a new card." }) };
    const pictures: ActivityPicture[] = [];
    for (const id of row.pictures) {
      const p = this.ctx.storage.sql.exec("SELECT id, name, mime, size FROM space_card_pictures WHERE id = ? AND space_id = ? AND card_id = ? AND note_id = '' AND created_at > ?", id, spaceId, cardId, Date.now() - PICTURE_UNUSED_MS).toArray()[0];
      if (!p) return { status: 409, bodyJson: JSON.stringify({ error: "That picture is no longer here. Add it again." }) };
      pictures.push({ id: String(p.id), name: String(p.name), mime: String(p.mime), size: Number(p.size) });
    }
    const now = Date.now();
    const id = this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("UPDATE space_board_cards SET updated_at = ? WHERE space_id = ? AND id = ?", now, spaceId, cardId);
      const note = this.addActivity(spaceId, cardId, row, { links: row.links, ...(pictures.length ? { pictures } : {}) }, now);
      for (const p of pictures) this.ctx.storage.sql.exec("UPDATE space_card_pictures SET note_id = ? WHERE id = ?", note, p.id);
      return note;
    });
    return { status: 200, bodyJson: JSON.stringify({ item: activityRow(read(id)) }) };
  }

  /** Take back something written on a card. The hub's own rows (moves) stay. */
  async deleteCardActivity(spaceId: string, cardId: string, id: string): Promise<SpaceRpcResult> {
    const gone = this.ctx.storage.transactionSync(() => {
      const rows = this.ctx.storage.sql
        .exec("DELETE FROM space_card_activity WHERE space_id = ? AND card_id = ? AND id = ? AND kind NOT IN ('move','assign') RETURNING id", spaceId, cardId, id)
        .toArray().length;
      if (rows) this.dropPictures("space_id = ? AND card_id = ? AND note_id = ?", spaceId, cardId, id);
      return rows;
    });
    return gone ? { status: 200, bodyJson: JSON.stringify({ ok: true }) } : { status: 404, bodyJson: JSON.stringify({ error: "That note is no longer on the card." }) };
  }

  private dropPictures(where: string, ...args: (string | number)[]): void {
    this.ctx.storage.sql.exec(`DELETE FROM space_card_picture_chunks WHERE picture_id IN (SELECT id FROM space_card_pictures WHERE ${where})`, ...args);
    this.ctx.storage.sql.exec(`DELETE FROM space_card_pictures WHERE ${where}`, ...args);
  }

  /** A picture no note took within a day. Asked at every upload and heartbeat, so it goes while any computer is on. */
  private dropUnusedPictures(spaceId: string, now: number): void {
    const args = [spaceId, now - PICTURE_UNUSED_MS] as const, where = "space_id = ? AND note_id = '' AND created_at <= ?";
    if (this.ctx.storage.sql.exec(`SELECT 1 FROM space_card_pictures WHERE ${where} LIMIT 1`, ...args).toArray().length) this.dropPictures(where, ...args);
  }

  /** Keeps one picture for a card (type, size and first bytes were checked by the Worker). A note takes it by its ID. */
  async addCardPicture(spaceId: string, cardId: string, mime: string, name: string, bytes: Uint8Array): Promise<SpaceRpcResult> {
    if (!this.hasCard(spaceId, cardId)) return { status: 404, bodyJson: JSON.stringify({ error: "Card not found." }) };
    const now = Date.now(), id = crypto.randomUUID();
    return this.ctx.storage.transactionSync(() => {
      this.dropUnusedPictures(spaceId, now);
      const used = Number(this.ctx.storage.sql.exec("SELECT coalesce(sum(size), 0) AS n FROM space_card_pictures WHERE space_id = ?", spaceId).one().n);
      if (used + bytes.byteLength > SPACE_PICTURE_BYTES_MAX) {
        return { status: 507, bodyJson: JSON.stringify({ error: "This Space is out of room for pictures (200 MB). Remove some from its cards first." }) };
      }
      for (let at = 0, idx = 0; at < bytes.byteLength; at += FILE_CHUNK_BYTES, idx++) {
        this.ctx.storage.sql.exec("INSERT INTO space_card_picture_chunks(picture_id, idx, space_id, data) VALUES(?, ?, ?, ?)", id, idx, spaceId, bytes.slice(at, at + FILE_CHUNK_BYTES).buffer);
      }
      this.ctx.storage.sql.exec("INSERT INTO space_card_pictures(id, space_id, card_id, note_id, name, mime, size, created_at) VALUES(?, ?, ?, '', ?, ?, ?, ?)", id, spaceId, cardId, name, mime, bytes.byteLength, now);
      return { status: 200, bodyJson: JSON.stringify({ id, name, mime, size: bytes.byteLength }) };
    });
  }

  async cardPicture(spaceId: string, cardId: string, id: string): Promise<SpaceRpcResult & { bytes?: Uint8Array; mime?: string; name?: string }> {
    const row = this.ctx.storage.sql.exec("SELECT name, mime, size FROM space_card_pictures WHERE id = ? AND space_id = ? AND card_id = ? AND (note_id <> '' OR created_at > ?)", id, spaceId, cardId, Date.now() - PICTURE_UNUSED_MS).toArray()[0];
    if (!row) return { status: 404, bodyJson: JSON.stringify({ error: "That picture is no longer on the card." }) };
    const out = new Uint8Array(Number(row.size));
    let at = 0;
    for (const chunk of this.ctx.storage.sql.exec("SELECT data FROM space_card_picture_chunks WHERE picture_id = ? ORDER BY idx", id)) {
      const part = new Uint8Array(chunk.data as ArrayBuffer);
      out.set(part, at);
      at += part.byteLength;
    }
    if (at !== out.byteLength) return { status: 500, bodyJson: JSON.stringify({ error: "The stored picture is incomplete." }) };
    return { status: 200, bodyJson: "", bytes: out, mime: String(row.mime), name: String(row.name) };
  }

  /** Delete a board card (`boardEdit`). Deleting a card that is already gone is a 404. */
  async deleteBoardCard(spaceId: string, cardId: string): Promise<SpaceRpcResult> {
    const existing = this.ctx.storage.sql
      .exec("SELECT id, issue_id FROM space_board_cards WHERE space_id = ? AND id = ?", spaceId, cardId)
      .toArray()[0];
    if (!existing) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Card not found." }) };
    }
    // An issue whose work card is deleted goes back to "not started": its card link is cleared
    // (either direction of the issue work link) and "in progress" returns to "open".
    const linkedIssue = String(existing.issue_id ?? "");
    const issues = this.ctx.storage.sql
      .exec(
        "SELECT id, number, status FROM space_issues WHERE space_id = ? AND (card_id = ? OR (? <> '' AND id = ?))",
        spaceId,
        cardId,
        linkedIssue,
        linkedIssue,
      )
      .toArray();
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM space_board_cards WHERE space_id = ? AND id = ?", spaceId, cardId);
      this.ctx.storage.sql.exec("DELETE FROM space_card_activity WHERE space_id = ? AND card_id = ?", spaceId, cardId);
      this.dropPictures("space_id = ? AND card_id = ?", spaceId, cardId);
      for (const issue of issues) {
        const status = String(issue.status) === "in_progress" ? "open" : String(issue.status);
        this.ctx.storage.sql.exec(
          "UPDATE space_issues SET card_id = '', status = ?, updated_at = ? WHERE space_id = ? AND id = ?",
          status,
          now,
          spaceId,
          String(issue.id),
        );
      }
    });
    const unlinkedIssues = issues.map((i) => ({ id: String(i.id), number: Number(i.number) }));
    return { status: 200, bodyJson: JSON.stringify({ ok: true, id: cardId, deleted: true, unlinkedIssues }) };
  }

  // ---------- W2 channel management ----------

  private channelJson(spaceId: string, channelId: string): Record<string, unknown> | null {
    const c = this.ctx.storage.sql
      .exec(
        `SELECT id, space_id, slug, name, kind, category, topic, room_id, position, created_at, archived_at, turns
         FROM channels WHERE space_id = ? AND id = ?`,
        spaceId,
        channelId,
      )
      .toArray()[0];
    if (!c) return null;
    return {
      id: String(c.id),
      spaceId: String(c.space_id),
      slug: String(c.slug),
      name: String(c.name),
      kind: String(c.kind),
      category: String(c.category),
      topic: String(c.topic),
      roomId: c.room_id === null ? null : String(c.room_id),
      position: Number(c.position || 0),
      createdAt: Number(c.created_at),
      archived: c.archived_at !== null && c.archived_at !== undefined,
      archivedAt: c.archived_at === null || c.archived_at === undefined ? null : Number(c.archived_at),
      turns: storedTurns(c.turns),
    };
  }

  /** True when `channelId` is the only chat channel of the Space that is not archived. */
  private isLastActiveChat(spaceId: string, channelId: string): boolean {
    const row = this.ctx.storage.sql
      .exec(
        "SELECT count(*) AS n FROM channels WHERE space_id = ? AND kind = 'chat' AND archived_at IS NULL AND id <> ?",
        spaceId,
        channelId,
      )
      .toArray()[0];
    return Number(row?.n || 0) === 0;
  }

  /** PATCH /channels/:id — { name?, topic?, archived? }. Names follow channels.ts rules; twins are a 409. */
  async updateChannel(spaceId: string, channelId: string, payloadJson: string): Promise<ChannelUpdateRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const row = this.ctx.storage.sql
      .exec(
        `SELECT c.slug, c.kind, c.topic, c.room_id, c.room_admin_token, c.archived_at, s.name AS space_name
         FROM channels c JOIN spaces s ON s.id = c.space_id WHERE c.space_id = ? AND c.id = ?`,
        spaceId,
        channelId,
      )
      .toArray()[0];
    if (!row) return { status: 404, bodyJson: JSON.stringify({ error: "Channel not found." }) };
    const has = (key: string) => Object.prototype.hasOwnProperty.call(payload, key);
    if (!has("name") && !has("topic") && !has("archived") && !has("turns")) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Send a name, a topic, archived or turns." }) };
    }
    let turns: string | null | undefined;
    if (has("turns")) {
      if (payload.turns === null) turns = null;
      else {
        const checked = channelTurns(payload.turns);
        if (!checked) {
          return { status: 400, bodyJson: JSON.stringify({ error: "turns is {mode: routed | mentions | open | pipeline, pipeline: [agent ids], hops: 1-20}." }) };
        }
        turns = JSON.stringify(checked);
      }
    }
    let slug = String(row.slug);
    if (has("name")) {
      const nameError = channelNameError(payload.name);
      if (nameError) return { status: 400, bodyJson: JSON.stringify({ error: nameError }) };
      slug = channelSlug(String(payload.name));
      const taken = this.ctx.storage.sql
        .exec("SELECT 1 FROM channels WHERE space_id = ? AND slug = ? AND id <> ?", spaceId, slug, channelId)
        .toArray()[0];
      if (taken) {
        return { status: 409, bodyJson: JSON.stringify({ error: `A channel named #${slug} already exists in this Space.` }) };
      }
    }
    let topic = String(row.topic);
    if (has("topic")) {
      const next = channelTopic(payload.topic);
      if (next === null) {
        return { status: 400, bodyJson: JSON.stringify({ error: "The topic is one line of at most 240 characters." }) };
      }
      topic = next;
    }
    let archivedAt: number | null = row.archived_at === null || row.archived_at === undefined ? null : Number(row.archived_at);
    if (has("archived")) {
      if (typeof payload.archived !== "boolean") {
        return { status: 400, bodyJson: JSON.stringify({ error: "archived is true or false." }) };
      }
      if (payload.archived && archivedAt === null) {
        if (String(row.kind) === "chat" && this.isLastActiveChat(spaceId, channelId)) {
          return { status: 409, bodyJson: JSON.stringify({ error: "Keep at least one chat channel open in this Space." }) };
        }
        archivedAt = Date.now();
      } else if (!payload.archived) {
        archivedAt = null;
      }
    }
    this.ctx.storage.sql.exec(
      "UPDATE channels SET slug = ?, name = ?, topic = ?, archived_at = ? WHERE space_id = ? AND id = ?",
      slug,
      slug,
      topic,
      archivedAt,
      spaceId,
      channelId,
    );
    if (turns !== undefined) {
      this.ctx.storage.sql.exec("UPDATE channels SET turns = ? WHERE space_id = ? AND id = ?", turns, spaceId, channelId);
    }
    const renamed = slug !== String(row.slug);
    const roomRetitle =
      renamed && row.room_id && row.room_admin_token
        ? {
            roomId: String(row.room_id),
            adminToken: String(row.room_admin_token),
            title: `${String(row.space_name)} · #${slug}`,
          }
        : undefined;
    return { status: 200, roomRetitle, bodyJson: JSON.stringify({ channel: this.channelJson(spaceId, channelId) }) };
  }

  /** DELETE /channels/:id — { confirm: "<channel name>" }. The room is left behind, unreachable. */
  async deleteChannel(spaceId: string, channelId: string, payloadJson: string): Promise<ChannelDeleteRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const row = this.ctx.storage.sql
      .exec("SELECT name, kind, room_id, room_admin_token FROM channels WHERE space_id = ? AND id = ?", spaceId, channelId)
      .toArray()[0];
    if (!row) return { status: 404, bodyJson: JSON.stringify({ error: "Channel not found." }) };
    if (payload.confirm !== String(row.name)) {
      return { status: 400, bodyJson: JSON.stringify({ error: `Type ${String(row.name)} to confirm.` }) };
    }
    if (String(row.kind) === "chat" && this.isLastActiveChat(spaceId, channelId)) {
      return { status: 409, bodyJson: JSON.stringify({ error: "Keep at least one chat channel open in this Space." }) };
    }
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM channels WHERE space_id = ? AND id = ?", spaceId, channelId);
      this.ctx.storage.sql.exec("DELETE FROM channel_message_meta WHERE space_id = ? AND channel_id = ?", spaceId, channelId);
    });
    const roomClose =
      row.room_id && row.room_admin_token
        ? { roomId: String(row.room_id), adminToken: String(row.room_admin_token) }
        : undefined;
    return { status: 200, bodyJson: JSON.stringify({ ok: true, id: channelId }), roomClose };
  }

  /**
   * PATCH /v1/spaces/:id — any of { name, icon, color, description, settings: { doneIssue } }.
   * The slug and the workspace folder name never change. A rename retitles the chat rooms.
   */
  async updateSpace(spaceId: string, payloadJson: string): Promise<SpaceUpdateRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const setup = parseSetupPatch(payload);
    if ("error" in setup) return { status: 400, bodyJson: JSON.stringify({ error: setup.error }) };
    const setupOnly = Object.keys(setup.patch).length > 0 && !hasSpaceFields(payload);
    const parsed = setupOnly ? { patch: {} } : parseSpacePatch(payload, DONE_ISSUE);
    if ("error" in parsed) return { status: 400, bodyJson: JSON.stringify({ error: parsed.error }) };
    const patch: SpacePatch = parsed.patch;
    const row = this.ctx.storage.sql
      .exec("SELECT name, icon, pinned_brief, blueprint_json FROM spaces WHERE id = ?", spaceId)
      .toArray()[0];
    if (!row) return { status: 404, bodyJson: JSON.stringify({ error: "Space not found." }) };
    const name = patch.name ?? String(row.name);
    // A rename also moves an initials icon and the default brief (blind user 2, #9).
    const follow = renameFollowups(
      { name: String(row.name), icon: String(row.icon), brief: String(row.pinned_brief ?? "") },
      name,
      patch.icon !== undefined,
    );
    const sets: string[] = [];
    const values: Array<string | number> = [];
    const set = (column: string, value: string | number) => {
      sets.push(`${column} = ?`);
      values.push(value);
    };
    if (patch.name !== undefined) set("name", patch.name);
    if (patch.icon !== undefined) set("icon", patch.icon || spaceInitials(name));
    else if (follow.icon !== undefined) set("icon", follow.icon);
    if (setup.patch.pinnedBrief !== undefined) set("pinned_brief", setup.patch.pinnedBrief);
    else if (follow.brief !== undefined) set("pinned_brief", follow.brief);
    if (setup.patch.credentials || setup.patch.folders || setup.patch.repos || setup.patch.autoCheckpoint !== undefined) {
      let blueprint: Record<string, unknown> = {};
      try {
        const stored = JSON.parse(String(row.blueprint_json || "{}")) as unknown;
        if (stored && typeof stored === "object" && !Array.isArray(stored)) blueprint = stored as Record<string, unknown>;
      } catch {
        blueprint = {};
      }
      set("blueprint_json", JSON.stringify(patchedBlueprint(blueprint, setup.patch)));
    }
    if (patch.color !== undefined) set("color", patch.color);
    if (patch.description !== undefined) set("description", patch.description);
    if (patch.doneIssue !== undefined) set("done_issue", patch.doneIssue);
    // updated_at moves the Space revision (space_revs trigger) so other devices repaint.
    set("updated_at", Date.now());
    this.ctx.storage.sql.exec(`UPDATE spaces SET ${sets.join(", ")} WHERE id = ?`, ...values, spaceId);
    const renamed = patch.name !== undefined && patch.name !== String(row.name);
    const roomRetitles = renamed
      ? this.ctx.storage.sql
          .exec(
            "SELECT name, room_id, room_admin_token FROM channels WHERE space_id = ? AND room_id IS NOT NULL AND room_admin_token IS NOT NULL",
            spaceId,
          )
          .toArray()
          .map((c) => ({ roomId: String(c.room_id), adminToken: String(c.room_admin_token), title: `${name} · #${String(c.name)}` }))
      : undefined;
    const saved = this.ctx.storage.sql
      .exec("SELECT id, slug, name, description, icon, color, ws_folder_name, updated_at, done_issue, pinned_brief, blueprint_json FROM spaces WHERE id = ?", spaceId)
      .toArray()[0];
    let savedBlueprint: unknown = {};
    try {
      savedBlueprint = JSON.parse(String(saved.blueprint_json || "{}"));
    } catch {
      savedBlueprint = {};
    }
    return {
      status: 200,
      roomRetitles,
      bodyJson: JSON.stringify({
        ok: true,
        space: {
          id: String(saved.id),
          slug: String(saved.slug),
          name: String(saved.name),
          description: String(saved.description),
          icon: String(saved.icon),
          color: spaceColorOf(saved.color),
          wsFolderName: String(saved.ws_folder_name),
          pinnedBrief: String(saved.pinned_brief ?? ""),
          blueprint: savedBlueprint,
          updatedAt: Number(saved.updated_at),
        },
        settings: { doneIssue: doneIssueOf(saved.done_issue) },
      }),
    };
  }

  /**
   * DELETE /v1/spaces/:id — { confirm: "<Space name>" }. Removes the Space and every row of
   * it; the Worker closes each chat room (`roomsClose`) like a channel delete does.
   */
  async deleteSpace(spaceId: string, payloadJson: string): Promise<SpaceDeleteRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson || "{}") as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const row = this.ctx.storage.sql.exec("SELECT name FROM spaces WHERE id = ?", spaceId).toArray()[0];
    if (!row) return { status: 404, bodyJson: JSON.stringify({ error: "Space not found." }) };
    if (!payload || typeof payload !== "object" || !deleteConfirmed(payload, String(row.name))) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Type the Space name to confirm." }) };
    }
    const rooms = this.ctx.storage.sql
      .exec("SELECT room_id, room_admin_token FROM channels WHERE space_id = ? AND room_id IS NOT NULL", spaceId)
      .toArray();
    const roomsClose = rooms
      .filter((c) => c.room_admin_token !== null && c.room_admin_token !== undefined)
      .map((c) => ({ roomId: String(c.room_id), adminToken: String(c.room_admin_token) }));
    this.ctx.storage.transactionSync(() => {
      for (const c of rooms) {
        this.ctx.storage.sql.exec("DELETE FROM room_states WHERE room_id = ?", String(c.room_id));
      }
      for (const table of SPACE_TABLES) {
        this.ctx.storage.sql.exec(`DELETE FROM ${table} WHERE space_id = ?`, spaceId);
      }
      this.ctx.storage.sql.exec("DELETE FROM device_invites WHERE space_id = ?", spaceId);
      this.ctx.storage.sql.exec("DELETE FROM spaces WHERE id = ?", spaceId);
      // Last: the rev triggers of the deletes above wrote this row again.
      this.ctx.storage.sql.exec("DELETE FROM space_revs WHERE space_id = ?", spaceId);
    });
    return { status: 200, roomsClose, bodyJson: JSON.stringify({ ok: true, id: spaceId }) };
  }

  /** POST /channels/order — { ids: [...] }: those first, in that order, then the rest as they were. */
  async reorderChannels(spaceId: string, payloadJson: string): Promise<SpaceRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const current = this.ctx.storage.sql
      .exec("SELECT id FROM channels WHERE space_id = ? ORDER BY position ASC, created_at ASC", spaceId)
      .toArray()
      .map((r) => String(r.id));
    if (!current.length) return { status: 404, bodyJson: JSON.stringify({ error: "Space not found." }) };
    const order = orderedIds(current, payload.ids);
    if (!order) {
      return { status: 409, bodyJson: JSON.stringify({ error: "The channel list changed. Refresh and try again." }) };
    }
    this.ctx.storage.transactionSync(() => {
      order.forEach((id, position) =>
        this.ctx.storage.sql.exec("UPDATE channels SET position = ? WHERE space_id = ? AND id = ?", position, spaceId, id),
      );
    });
    return { status: 200, bodyJson: JSON.stringify({ ok: true, ids: order }) };
  }

  private nextMetaRev(spaceId: string): number {
    const row = this.ctx.storage.sql
      .exec("SELECT coalesce(max(rev), 0) AS r FROM channel_message_meta WHERE space_id = ?", spaceId)
      .toArray()[0];
    return Number(row?.r || 0) + 1;
  }

  private metaRow(spaceId: string, channelId: string, messageId: string) {
    return this.ctx.storage.sql
      .exec(
        "SELECT body, deleted_at, pinned_at FROM channel_message_meta WHERE space_id = ? AND channel_id = ? AND message_id = ?",
        spaceId,
        channelId,
        messageId,
      )
      .toArray()[0];
  }

  /** GET /channels/:id/messages — the edit / delete / pin overlay, rows changed after `after`. */
  async getMessageMeta(spaceId: string, channelId: string, after: number): Promise<SpaceRpcResult> {
    if (!this.channelJson(spaceId, channelId)) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Channel not found." }) };
    }
    const rows = this.ctx.storage.sql
      .exec(
        `SELECT message_id, body, edited_at, deleted_at, pinned_at, pinned_by, pin_author, pin_excerpt, rev
         FROM channel_message_meta WHERE space_id = ? AND channel_id = ? AND rev > ? ORDER BY rev ASC LIMIT 1000`,
        spaceId,
        channelId,
        Math.max(0, Math.floor(after) || 0),
      )
      .toArray();
    const meta = rows.map((r) => ({
      messageId: String(r.message_id),
      body: r.body === null ? null : String(r.body),
      editedAt: r.edited_at === null ? null : Number(r.edited_at),
      deletedAt: r.deleted_at === null ? null : Number(r.deleted_at),
      pinnedAt: r.pinned_at === null ? null : Number(r.pinned_at),
      pinnedBy: String(r.pinned_by),
      pinAuthor: String(r.pin_author),
      pinExcerpt: String(r.pin_excerpt),
      rev: Number(r.rev),
    }));
    const rev = meta.length ? meta[meta.length - 1].rev : Math.max(0, Math.floor(after) || 0);
    return { status: 200, bodyJson: JSON.stringify({ channelId, rev, meta }) };
  }

  /** Edit (`body`), delete (`deleted: true`) or pin / unpin (`pinned`) one message of a chat channel. */
  async setMessageMeta(
    spaceId: string,
    channelId: string,
    messageId: string,
    change: { body?: unknown; deleted?: boolean; pinned?: boolean; by?: unknown },
    info: MessageInfo,
  ): Promise<SpaceRpcResult> {
    if (!this.channelJson(spaceId, channelId)) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Channel not found." }) };
    }
    const existing = this.metaRow(spaceId, channelId, messageId);
    if (existing && existing.deleted_at !== null) {
      return { status: 409, bodyJson: JSON.stringify({ error: "This message was deleted." }) };
    }
    const now = Date.now();
    const rev = this.nextMetaRev(spaceId);
    const upsert = (sets: string, values: unknown[]) => {
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec(
          `INSERT INTO channel_message_meta(space_id, channel_id, message_id, rev) VALUES(?, ?, ?, ?)
           ON CONFLICT(space_id, channel_id, message_id) DO UPDATE SET rev = excluded.rev`,
          spaceId,
          channelId,
          messageId,
          rev,
        );
        this.ctx.storage.sql.exec(
          `UPDATE channel_message_meta SET ${sets} WHERE space_id = ? AND channel_id = ? AND message_id = ?`,
          ...values,
          spaceId,
          channelId,
          messageId,
        );
      });
    };
    if (change.deleted) {
      // The tombstone drops the edited text and the pin; the room keeps the original post.
      upsert("body = NULL, deleted_at = ?, pinned_at = NULL, pin_excerpt = ''", [now]);
    } else if (change.body !== undefined) {
      const body = editedBody(change.body);
      if (body === null) {
        return { status: 400, bodyJson: JSON.stringify({ error: "A message needs text (at most 40 000 characters)." }) };
      }
      const pinned = existing && existing.pinned_at !== null;
      upsert(pinned ? "body = ?, edited_at = ?, pin_excerpt = ?" : "body = ?, edited_at = ?", pinned ? [body, now, excerptOf(body)] : [body, now]);
    } else if (typeof change.pinned === "boolean") {
      if (change.pinned) {
        const count = this.ctx.storage.sql
          .exec(
            "SELECT count(*) AS n FROM channel_message_meta WHERE space_id = ? AND channel_id = ? AND pinned_at IS NOT NULL AND message_id <> ?",
            spaceId,
            channelId,
            messageId,
          )
          .toArray()[0];
        if (Number(count?.n || 0) >= PIN_LIMIT) {
          return { status: 409, bodyJson: JSON.stringify({ error: `A channel keeps at most ${PIN_LIMIT} pins. Unpin one first.` }) };
        }
        const by = typeof change.by === "string" ? change.by.trim().slice(0, 80) : "";
        const text = existing && existing.body !== null ? String(existing.body) : info.excerpt;
        upsert("pinned_at = coalesce(pinned_at, ?), pinned_by = ?, pin_author = ?, pin_excerpt = ?", [
          now,
          by,
          info.author.slice(0, 120),
          excerptOf(text),
        ]);
      } else {
        upsert("pinned_at = NULL, pinned_by = ''", []);
      }
    } else {
      return { status: 400, bodyJson: JSON.stringify({ error: "Send body, deleted or pinned." }) };
    }
    return this.getMessageMetaRow(spaceId, channelId, messageId);
  }

  private getMessageMetaRow(spaceId: string, channelId: string, messageId: string): SpaceRpcResult {
    const r = this.ctx.storage.sql
      .exec(
        `SELECT message_id, body, edited_at, deleted_at, pinned_at, pinned_by, pin_author, pin_excerpt, rev
         FROM channel_message_meta WHERE space_id = ? AND channel_id = ? AND message_id = ?`,
        spaceId,
        channelId,
        messageId,
      )
      .toArray()[0];
    return {
      status: 200,
      bodyJson: JSON.stringify({
        meta: {
          messageId,
          body: r?.body === null || r?.body === undefined ? null : String(r.body),
          editedAt: r?.edited_at === null || r?.edited_at === undefined ? null : Number(r.edited_at),
          deletedAt: r?.deleted_at === null || r?.deleted_at === undefined ? null : Number(r.deleted_at),
          pinnedAt: r?.pinned_at === null || r?.pinned_at === undefined ? null : Number(r.pinned_at),
          pinnedBy: String(r?.pinned_by ?? ""),
          pinAuthor: String(r?.pin_author ?? ""),
          pinExcerpt: String(r?.pin_excerpt ?? ""),
          rev: Number(r?.rev ?? 0),
        },
      }),
    };
  }

  /**
   * After a member is removed from a channel room: drop it from every device heartbeat older
   * than the member live window (a running device sends a fresh list on its next heartbeat),
   * and forget an offline device that has no agents left, e.g. this Mac's identity before a
   * local reset.
   */
  async forgetOfflineAgent(spaceId: string, agentId: string): Promise<void> {
    const now = Date.now();
    const cutoff = now - MEMBER_LIVE_WINDOW_MS;
    const offline = now - MEMBERS_ONLINE_WINDOW_MS;
    const rows = this.ctx.storage.sql
      .exec(
        "SELECT device_id, agents_json, last_seen FROM space_devices WHERE space_id = ? AND last_seen <= ?",
        spaceId,
        cutoff,
      )
      .toArray();
    for (const row of rows) {
      const { agents, changed } = forgetHeartbeatAgent(String(row.agents_json || "[]"), agentId);
      if (!changed) continue;
      if (agents.length === 0 && Number(row.last_seen) <= offline) {
        this.ctx.storage.sql.exec(
          "DELETE FROM space_devices WHERE space_id = ? AND device_id = ?",
          spaceId,
          String(row.device_id),
        );
      } else {
        this.ctx.storage.sql.exec(
          "UPDATE space_devices SET agents_json = ? WHERE space_id = ? AND device_id = ?",
          JSON.stringify(agents),
          spaceId,
          String(row.device_id),
        );
      }
    }
  }

  async heartbeatDevice(spaceId: string, payloadJson: string): Promise<SpaceRpcResult> {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson) as Record<string, unknown>;
    } catch {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid JSON." }) };
    }
    const deviceId = typeof payload.deviceId === "string" ? payload.deviceId.trim() : "";
    if (!deviceId || deviceId.length > 64) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Invalid deviceId." }) };
    }
    const deviceName =
      typeof payload.deviceName === "string" && payload.deviceName.trim()
        ? clipped(payload.deviceName.trim(), 80)
        : "Device";
    const platform =
      typeof payload.platform === "string" ? clipped(payload.platform.trim(), 24) : "unknown";
    const wsPath =
      typeof payload.wsPath === "string" ? clipped(payload.wsPath.trim(), 240) : "";
    // Blind user 3 #1: a device that left the Space is dropped at once (not "online" for
    // another 90 s); a device that quits keeps its row but reads offline right away.
    if (payload.left === true) {
      this.ctx.storage.sql.exec(
        "DELETE FROM space_devices WHERE space_id = ? AND device_id = ?",
        spaceId,
        deviceId,
      );
      return { status: 200, bodyJson: JSON.stringify({ ok: true, left: true }) };
    }
    const agents = Array.isArray(payload.agents) ? payload.agents.slice(0, 20) : [];
    const now = Date.now();
    const seen = payload.offline === true ? now - ONLINE_WINDOW_MS - 1 : now;
    this.recordHeartbeat(spaceId, deviceId, deviceName, platform, wsPath, agents, seen);
    this.dropUnusedPictures(spaceId, now);
    return { status: 200, bodyJson: JSON.stringify({ ok: true, ...(payload.offline === true ? { offline: true } : {}) }) };
  }

  private recordHeartbeat(
    spaceId: string,
    deviceId: string,
    deviceName: string,
    platform: string,
    wsPath: string,
    agents: unknown[],
    now: number,
  ): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO space_devices(space_id, device_id, device_name, platform, ws_path, agents_json, last_seen)
       VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(space_id, device_id) DO UPDATE SET
         device_name = excluded.device_name,
         platform = excluded.platform,
         ws_path = excluded.ws_path,
         agents_json = excluded.agents_json,
         last_seen = excluded.last_seen`,
      spaceId,
      deviceId,
      deviceName,
      platform,
      wsPath,
      JSON.stringify(clipHeartbeatAgents(agents)),
      now,
    );
  }

  /**
   * W3 perf: one call per device tick. Records the device heartbeat for each Space it is set
   * up in, and answers per Space: the Space revision, the message-meta revision, the presence
   * fingerprint (devices only when it differs from the caller's) and each chat room's
   * [last seq, member rev]. Nothing here is a full read; an idle Space answers ~200 bytes.
   */
  async syncChanges(payloadJson: string, guest: { space: string; id: string } | null = null): Promise<SyncRpcResult> {
    let req;
    try {
      req = parseSyncRequest(JSON.parse(payloadJson));
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : "Invalid JSON." } };
    }
    const now = Date.now();
    if (guest && req.spaces.some(sp => sp.id !== guest.space)) {
      return { status: 403, body: { error: "This device key belongs to another Space." } };
    }
    const answer: SyncAnswer = { v: 1, now, spaces: {} };
    const toLink: Array<{ spaceId: string; roomId: string }> = [];
    for (const sp of req.spaces) {
      const exists = this.ctx.storage.sql.exec("SELECT 1 FROM spaces WHERE id = ?", sp.id).toArray().length > 0;
      if (!exists) {
        answer.spaces[sp.id] = { rev: 0, metaRev: 0, presence: "", rooms: {}, missing: true };
        continue;
      }
      if (sp.heartbeat) {
        this.recordHeartbeat(sp.id, guest?.id ?? req.deviceId, req.deviceName, req.platform, sp.heartbeat.wsPath, sp.heartbeat.agents, now);
      }
      const rev = Number(
        this.ctx.storage.sql.exec("SELECT rev FROM space_revs WHERE space_id = ?", sp.id).toArray()[0]?.rev ?? 0,
      );
      const metaRev = Number(
        this.ctx.storage.sql
          .exec("SELECT coalesce(max(rev), 0) AS r FROM channel_message_meta WHERE space_id = ?", sp.id)
          .toArray()[0]?.r ?? 0,
      );
      const rows = this.ctx.storage.sql
        .exec(
          `SELECT device_id, device_name, platform, ws_path, agents_json, last_seen
           FROM space_devices WHERE space_id = ?`,
          sp.id,
        )
        .toArray()
        .map((d) => ({
          deviceId: String(d.device_id),
          deviceName: String(d.device_name),
          platform: String(d.platform),
          wsPath: String(d.ws_path),
          agentsJson: String(d.agents_json || "[]"),
          lastSeen: Number(d.last_seen),
        }));
      const presence = presenceOf(rows, now, ONLINE_WINDOW_MS);
      const rooms: Record<string, [number, number]> = {};
      for (const r of this.ctx.storage.sql
        .exec(
          `SELECT c.room_id, r.seq, r.rev, r.room_id AS known FROM channels c
           LEFT JOIN room_states r ON r.room_id = c.room_id
           WHERE c.space_id = ? AND c.kind = 'chat' AND c.room_id IS NOT NULL`,
          sp.id,
        )
        .toArray()) {
        const roomId = String(r.room_id);
        if (r.known === null || r.known === undefined) toLink.push({ spaceId: sp.id, roomId });
        else rooms[roomId] = [Number(r.seq || 0), Number(r.rev || 0)];
      }
      const entry: SyncSpaceAnswer = { rev, metaRev, presence: presence.fp, rooms };
      if (presence.fp !== sp.presence) entry.devices = presence.devices;
      answer.spaces[sp.id] = entry;
    }
    return { status: 200, body: answer, toLink };
  }

  // ---------- the live link between devices (link.ts) ----------

  /** GET /v1/link: the Worker has checked the relay secret. Hibernating sockets cost nothing idle. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return Response.json({ error: "Open this address as a WebSocket." }, { status: 426 });
    }
    let device: LinkDevice;
    try {
      device = parseLinkDevice(new URL(request.url).searchParams, Date.now());
    } catch (err) {
      return Response.json({ error: err instanceof Error ? err.message : "Invalid device." }, { status: 400 });
    }
    const before = this.ctx.getWebSockets(device.deviceId);
    if (!before.length && this.linked().length >= LINK_DEVICE_MAX) {
      return Response.json({ error: "Too many devices are connected." }, { status: 429 });
    }
    const pair = new WebSocketPair();
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.ctx.acceptWebSocket(pair[1], [device.deviceId]);
    pair[1].serializeAttachment(device);
    // One link per device: a reconnect takes the place of the one that went quiet.
    for (const old of before) this.unlink(old, LINK_REPLACED, "This device connected again.");
    this.tellDevices();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const from = ws.deserializeAttachment() as LinkDevice | null;
    if (!from) return;
    let frame;
    try {
      frame = parseLinkFrame(message);
    } catch (err) {
      ws.send(JSON.stringify({ t: "bad", error: err instanceof Error ? err.message : "Invalid frame." }));
      if (typeof message !== "string") this.unlink(ws, LINK_BAD_FRAME, "Invalid frame.");
      return;
    }
    if (frame.t === "who") return ws.send(linkList(this.linked()));
    const target = this.socketOf(frame.to);
    const serves = target && (target.deserializeAttachment() as LinkDevice).serves;
    if (!target || (frame.t === "call" && !serves)) {
      // An answer to a phone that left has nowhere to go; an order must say so.
      ws.send(JSON.stringify({ t: "gone", id: frame.id, to: frame.to }));
      return;
    }
    try {
      target.send(forwarded(frame, from));
    } catch {
      ws.send(JSON.stringify({ t: "gone", id: frame.id, to: frame.to }));
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.unlink(ws, 1000, "");
    this.tellDevices();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.unlink(ws, 1011, "");
    this.tellDevices();
  }

  private unlink(ws: WebSocket, code: number, reason: string): void {
    ws.serializeAttachment(null);
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  private linked(): LinkDevice[] {
    return this.ctx.getWebSockets().map((ws) => ws.deserializeAttachment() as LinkDevice | null).filter((d): d is LinkDevice => d !== null);
  }

  private socketOf(deviceId: string): WebSocket | undefined {
    return this.ctx.getWebSockets(deviceId).find((ws) => ws.deserializeAttachment() !== null);
  }

  private tellDevices(): void {
    this.tell(linkList(this.linked()), () => true);
  }

  private tell(text: string, to: (d: LinkDevice) => boolean): void {
    for (const ws of this.ctx.getWebSockets()) {
      const device = ws.deserializeAttachment() as LinkDevice | null;
      if (!device || !to(device)) continue;
      try {
        ws.send(text);
      } catch {
        // It is closing; webSocketClose tells the others.
      }
    }
  }

  /** The Worker linked these rooms (CenturyRoom.linkHub) and passes on their state. */
  async noteRooms(rows: Array<{ roomId: string; seq: number; rev: number }>): Promise<void> {
    // A new channel's first posts can come before its room is linked.
    for (const r of rows) await this.roomChanged(r.roomId, r.seq, r.rev);
  }

  /** A linked channel room reports a new message or a member change. */
  async roomChanged(roomId: string, seq: number, rev: number): Promise<void> {
    this.roomChangedSync(roomId, seq, rev);
    this.tell(JSON.stringify({ t: "changed", roomId, seq, rev }), (d) => d.watch);
  }

  private roomChangedSync(roomId: string, seq: number, rev: number): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO room_states(room_id, seq, rev) VALUES(?, ?, ?)
       ON CONFLICT(room_id) DO UPDATE SET seq = max(seq, excluded.seq), rev = max(rev, excluded.rev)`,
      roomId,
      Math.max(0, Math.floor(Number(seq) || 0)),
      Math.max(0, Math.floor(Number(rev) || 0)),
    );
  }
}
