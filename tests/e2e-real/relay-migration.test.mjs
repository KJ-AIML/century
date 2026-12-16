// Build century-e2e-host first. Run with Node >=22.13 (node:sqlite).
// No Wrangler, live relay or native keyring required.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { startDevice, targetDir } from "./lib.mjs";

const home = "https://127.0.0.1:1";
const secret = "fixture-only-secret";

function database(file, fn, readOnly = true) {
  const db = new DatabaseSync(file, { readOnly });
  try { return fn(db); } finally { db.close(); }
}

async function upgrade(t, { configured = true, changed = false, locked = false } = {}) {
  const work = mkdtempSync(join(targetDir, "migration-"));
  const open = (lock) => startDevice(work, "Upgrade", { certPath: "" }, {
    env: { CENTURY_E2E_LOCKED_VAULT: lock ? "1" : undefined },
  });
  let device;
  t.after(async () => {
    if (device) await device.stop();
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  });
  device = await open(false);
  const { db: file, root } = device;
  const ws = await device.invoke("workspace.create", { name: "Upgrade", path: root });
  const task = await device.invoke("task.create", { workspaceId: ws.id, title: "General" });
  await device.stop();
  device = null;

  // Preserve the real workspace/task graph, reverting only the v5 relay schema.
  database(file, (db) => {
    db.exec(`BEGIN;
      DROP TABLE relay_upgrade;
      DROP TABLE relay_holds;
      DROP TABLE relay_known_ids;
      DROP INDEX local_spaces_relay_remote;
      ALTER TABLE local_spaces DROP COLUMN relay_id;
      ALTER TABLE local_spaces DROP COLUMN remote_space_id;
      DROP VIEW relay_profile_work;
      DROP TABLE relay_profile_refs;
      DROP TABLE relay_profiles;
      PRAGMA user_version=4;`);
    db.prepare("INSERT INTO local_spaces VALUES('s','s','Studio',?,?,'local',1)").run(ws.id, root);
    db.prepare("INSERT INTO local_space_channels VALUES('s','general',?,'room','channel')").run(task.id);
    if (configured) {
      db.prepare("INSERT INTO team_relay_config VALUES(1,?,?)").run(home, secret);
      const origin = changed ? "https://127.0.0.1:2" : home;
      db.prepare("INSERT INTO team_relay_rooms VALUES(?,'room',?,'fixture-admin',1)")
        .run(task.id, origin + "/r/room");
    }
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    db.exec("COMMIT");
  }, false);

  device = await open(locked);
  const dir = dirname(file);
  const backups = () => readdirSync(dir).filter((f) => /^century-before-relays-.*\.sqlite$/.test(f));
  assert.equal(backups().length, 1);
  database(join(dir, backups()[0]), (db) => {
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 4);
    assert.equal(db.prepare("SELECT secret FROM team_relay_config").get()?.secret, configured ? secret : undefined);
  });
  return {
    async invoke(op, payload) {
      const result = await device.invoke(op, payload);
      assert.ok(!JSON.stringify(result).includes(secret));
      return result;
    },
    async unlock() {
      await device.stop();
      device = null;
      device = await open(false);
      assert.equal(backups().length, 1);
    },
    inspect() {
      return database(file, (db) => {
        assert.equal(db.prepare("PRAGMA user_version").get().user_version, 5);
        assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
        return db.prepare(`SELECT relay_id, profile_id, (SELECT secret FROM team_relay_config) AS legacy
          FROM local_spaces CROSS JOIN relay_upgrade WHERE space_id='s'`).get();
      });
    },
  };
}

async function migrated(board) {
  assert.deepEqual(await board.invoke("relay.migrationRetry"), { state: "done", spaces: [], rooms: [] });
  const list = await board.invoke("relay.list");
  assert.equal(list.length, 1);
  assert.equal(list[0].spaces[0].localSpaceId, "s");
  const row = board.inspect();
  assert.equal(row.legacy, null);
  assert.equal(row.relay_id, list[0].id);
  assert.equal(row.profile_id, list[0].id);
}

async function held(board, reason) {
  const { spaces } = await board.invoke("relay.migrationStatus");
  assert.equal(spaces.length, 1);
  assert.equal(spaces[0].spaceId, "s");
  assert.equal(spaces[0].state, "attention");
  assert.equal(spaces[0].reason, reason);
  assert.equal(board.inspect().relay_id, null);
}

test("v4 configured relay binds a matching room once", async (t) => {
  const board = await upgrade(t);
  assert.equal((await board.invoke("relay.migrationStatus")).state, "done");
  await migrated(board);
});

test("v4 relay-less Space stays offline without inventing a profile", async (t) => {
  const board = await upgrade(t, { configured: false });
  await held(board, "missing_config");
  assert.deepEqual(await board.invoke("relay.list"), []);
  assert.equal(board.inspect().legacy, null);
});

test("v4 changed URL cannot redirect the old room even on confirmation", async (t) => {
  const board = await upgrade(t, { changed: true });
  await held(board, "conflicting_invite");
  const [profile] = await board.invoke("relay.list");
  await assert.rejects(board.invoke("relay.confirmSpace", { spaceId: "s", relayId: profile.id }),
    /cannot be confirmed/);
  await held(board, "conflicting_invite");
});

test("v4 locked vault keeps the secret until an explicit retry after unlock", async (t) => {
  const board = await upgrade(t, { locked: true });
  await held(board, "locked_vault");
  assert.deepEqual(await board.invoke("relay.list"), []);
  const staged = board.inspect();
  assert.equal(staged.legacy, secret);
  await board.unlock();
  await held(board, "locked_vault");
  await migrated(board);
  assert.equal(board.inspect().relay_id, staged.profile_id);
});
