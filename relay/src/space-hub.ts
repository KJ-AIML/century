import { DurableObject } from "cloudflare:workers";
import type { HubDeviceRow } from "./members";

export interface SpaceRpcResult {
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

const CHANNEL_KINDS = new Set(["chat", "board", "issues", "resources"]);
// "in_progress" came with issue work links (`issueWork` in the Space detail); older relays refuse it.
const ISSUE_STATUSES = new Set(["open", "investigating", "in_progress", "fixed", "closed"]);
const ISSUE_PRIORITIES = new Set(["low", "medium", "high", "urgent"]);
const BOARD_STAGES = new Set(["open", "in_progress", "review", "done"]);
const ONLINE_WINDOW_MS = 90_000;
const MAX_FILE_BYTES = 512 * 1024;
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

function makeIcon(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "SP";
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
        scope: "Optional channel query/storage tool token (kept local)",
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
3. Coordinate across devices in \`#general\` and track bugs in \`#issues\`.
`,
    },
    {
      relPath: "rules/AGENTS.md",
      content: `# Agent Operating Rules — ${name}

- **Workspace Scope:** Operate inside \`./${wsFolderName}/\` and keep unrelated project context out of this Space.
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

  async listSpaces(): Promise<SpaceRpcResult> {
    const now = Date.now();
    const onlineCutoff = now - ONLINE_WINDOW_MS;
    const rows = this.ctx.storage.sql
      .exec(
        `SELECT s.id, s.slug, s.name, s.description, s.icon, s.ws_folder_name, s.created_at, s.updated_at,
          (SELECT count(*) FROM channels c WHERE c.space_id = s.id) AS channel_count,
          (SELECT count(*) FROM space_devices d WHERE d.space_id = s.id AND d.last_seen > ?) AS online_devices
         FROM spaces s
         ORDER BY s.created_at ASC`,
        onlineCutoff,
      )
      .toArray();

    const spaces = rows.map((r) => ({
      id: String(r.id),
      slug: String(r.slug),
      name: String(r.name),
      description: String(r.description),
      icon: String(r.icon),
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
    const description =
      typeof payload.description === "string"
        ? clipped(payload.description.trim(), 320)
        : "Cross-device AI agent Space with standardized workspace starter kit.";
    const rawWsName =
      typeof payload.wsFolderName === "string" && payload.wsFolderName.trim()
        ? payload.wsFolderName.trim()
        : `${slug}-ws`;
    const wsFolderName = slugify(rawWsName, `${slug}-ws`);
    const icon =
      typeof payload.icon === "string" && payload.icon.trim()
        ? clipped(payload.icon.trim().toUpperCase(), 3)
        : makeIcon(name);
    const repos = Array.isArray(payload.repos)
      ? payload.repos
          .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
          .map((r) => clipped(r.trim(), 240))
          .slice(0, 8)
      : [];
    const pinnedBrief =
      typeof payload.pinnedBrief === "string" && payload.pinnedBrief.trim()
        ? clipped(payload.pinnedBrief.trim(), 1200)
        : `Space "${name}" · Workspace layout: ./${wsFolderName}/{repos,docs,rules,share-resources}. Follow rules/AGENTS.md and docs/SETUP.md.`;

    const spaceId = crypto.randomUUID();
    const now = Date.now();
    const blueprint = defaultBlueprint(name, wsFolderName, repos);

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

    const roomsToInit: SpaceCreateRoomInit[] = [];
    const createdChannels: Array<Record<string, unknown>> = [];

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO spaces(id, slug, name, description, icon, ws_folder_name, blueprint_json, pinned_brief, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        spaceId,
        slug,
        name,
        description,
        icon,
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

      const starterFiles = defaultStarterFiles(name, wsFolderName, description);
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
          wsFolderName,
          blueprint,
          pinnedBrief,
          createdAt: now,
          updatedAt: now,
        },
        channels: createdChannels,
      }),
    };
  }

  async getSpace(spaceId: string): Promise<SpaceRpcResult> {
    const row = this.ctx.storage.sql
      .exec(
        `SELECT id, slug, name, description, icon, ws_folder_name, blueprint_json, pinned_brief, created_at, updated_at
         FROM spaces WHERE id = ?`,
        spaceId,
      )
      .toArray()[0];
    if (!row) {
      return { status: 404, bodyJson: JSON.stringify({ error: "Space not found." }) };
    }

    const channels = this.ctx.storage.sql
      .exec(
        `SELECT id, space_id, slug, name, kind, category, topic, room_id, position, created_at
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
        `SELECT id, channel_id, number, title, body, status, priority, assignee, author, device, created_at, updated_at, card_id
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
        author: String(i.author),
        device: String(i.device),
        createdAt: Number(i.created_at),
        updatedAt: Number(i.updated_at),
        cardId: String(i.card_id ?? ""),
      }));

    const boardCards = this.ctx.storage.sql
      .exec(
        `SELECT id, channel_id, title, body, stage, assignee, author, created_at, updated_at, rank, issue_id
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
        author: String(b.author),
        createdAt: Number(b.created_at),
        updatedAt: Number(b.updated_at),
        rank: Number(b.rank),
        issueId: String(b.issue_id ?? ""),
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
          wsFolderName: String(row.ws_folder_name),
          blueprint,
          pinnedBrief: String(row.pinned_brief),
          createdAt: Number(row.created_at),
          updatedAt: Number(row.updated_at),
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
        devices,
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
    const rawName = typeof payload.name === "string" ? payload.name.trim() : "";
    if (!rawName || rawName.length > 60 || CONTROL_RE.test(rawName)) {
      return { status: 400, bodyJson: JSON.stringify({ error: "Channel name is required." }) };
    }
    const kind =
      typeof payload.kind === "string" && CHANNEL_KINDS.has(payload.kind)
        ? payload.kind
        : "chat";
    const slug = slugify(rawName, "channel");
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
    const updatedBy =
      typeof payload.updatedBy === "string" && payload.updatedBy.trim()
        ? clipped(payload.updatedBy.trim(), 80)
        : "Teammate";
    const now = Date.now();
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
    const now = Date.now();
    const id = crypto.randomUUID();

    const maxNum = this.ctx.storage.sql
      .exec("SELECT coalesce(max(number), 0) AS n FROM space_issues WHERE space_id = ?", spaceId)
      .toArray()[0];
    const number = Number(maxNum?.n || 0) + 1;

    this.ctx.storage.sql.exec(
      `INSERT INTO space_issues(id, space_id, channel_id, number, title, body, status, priority, assignee, author, device, created_at, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)`,
      id,
      spaceId,
      channelId,
      number,
      clipped(title, 200),
      body,
      priority,
      assignee,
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
      .exec("SELECT id, status, priority, assignee FROM space_issues WHERE space_id = ? AND id = ?", spaceId, issueId)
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
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "UPDATE space_issues SET status = ?, priority = ?, assignee = ?, updated_at = ? WHERE space_id = ? AND id = ?",
      status,
      priority,
      assignee,
      now,
      spaceId,
      issueId,
    );
    return { status: 200, bodyJson: JSON.stringify({ ok: true, id: issueId, status, priority, assignee }) };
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
              "SELECT id, channel_id, title, body, stage, assignee, author, created_at, updated_at, rank, issue_id FROM space_board_cards WHERE space_id = ? AND id = ?",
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
            card: {
              id: String(existing.id),
              channelId: String(existing.channel_id),
              title: String(existing.title),
              body: String(existing.body),
              stage: String(existing.stage),
              assignee: String(existing.assignee),
              author: String(existing.author),
              createdAt: Number(existing.created_at),
              updatedAt: Number(existing.updated_at),
              rank: Number(existing.rank),
              issueId: String(existing.issue_id ?? ""),
            },
          }),
        };
      }
    }
    const now = Date.now();
    const id = crypto.randomUUID();
    const rank = this.boardEdgeRank(spaceId, stage, payload.position === "end", id);
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO space_board_cards(id, space_id, channel_id, title, body, stage, assignee, author, created_at, updated_at, rank, issue_id)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        spaceId,
        channelId,
        clipped(title, 200),
        body,
        stage,
        assignee,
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
        card: { id, channelId, title: clipped(title, 200), body, stage, assignee, author, createdAt: now, updatedAt: now, rank, issueId },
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
      .exec("SELECT id, stage, assignee, rank FROM space_board_cards WHERE space_id = ? AND id = ?", spaceId, cardId)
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
      // A reorder alone is not card activity; a stage or assignee change is.
      const touched = changed || assignee !== String(existing.assignee);
      this.ctx.storage.sql.exec(
        "UPDATE space_board_cards SET stage = ?, assignee = ?, rank = ?, updated_at = CASE WHEN ? THEN ? ELSE updated_at END WHERE space_id = ? AND id = ?",
        stage,
        assignee,
        rank,
        touched ? 1 : 0,
        now,
        spaceId,
        cardId,
      );
    });
    return { status: 200, bodyJson: JSON.stringify({ ok: true, id: cardId, stage, assignee, rank }) };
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
    const agents = Array.isArray(payload.agents) ? payload.agents.slice(0, 20) : [];
    const now = Date.now();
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
      JSON.stringify(agents),
      now,
    );
    return { status: 200, bodyJson: JSON.stringify({ ok: true }) };
  }
}
