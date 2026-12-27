// Round 2: Space repos list, clone-on-join status, auto checkpoint toggle,
// setup propose with repos, and "Saved to git" checkpoint card with Continue here (EN + TH).
import assert from "node:assert/strict";
import { threadRows } from "../ui/views.js";
import { setChatLang } from "../ui/chat-th.js";
import { cleanSpec, requestCard } from "../ui/requests.js";
import { checkpointCard, checkpointFromPost, parseCheckpoint } from "../ui/checkpoints.js";
import { spaceSettingsPage } from "../ui/space-admin.js";
import {
  autoCheckpointSection,
  canEditRepos,
  deviceReposSection,
  repoBranchError,
  repoNameError,
  reposOf,
  reposSection,
  repoUrlError,
  spaceSetupSections,
  setupTarget,
  spaceSetupState,
  wsPathOf,
} from "../ui/setup-edit.js";

const now = Date.now();
setChatLang({ settings: { language: "en" } });

// 1. Validation rules match Rust + Relay
assert.equal(repoNameError("loom-pitch", []), "");
assert.notEqual(repoNameError("CON", []), "");
assert.notEqual(repoNameError("..", []), "");
assert.notEqual(repoNameError("loom-pitch", [{ name: "loom-pitch", url: "https://github.com/a/b.git" }]), "");
assert.equal(repoUrlError("https://github.com/org/loom-pitch.git"), "");
assert.equal(repoUrlError("git@github.com:org/loom-pitch.git"), "");
assert.equal(repoUrlError("ssh://git@github.com/org/loom-pitch.git"), "");
assert.notEqual(repoUrlError("https://user:ghp_secret@github.com/org/loom-pitch.git"), "");
assert.notEqual(repoUrlError("ssh://alice:pw@github.com/org/loom-pitch.git"), "");
assert.equal(repoBranchError("main"), "");
assert.notEqual(repoBranchError("a..b"), "");

// 2. Space settings › Space setup › Repos + Auto checkpoint + This device › Repos
const detail = {
  setupEdit: 1,
  setupRepos: 1,
  channelManage: 1,
  spaceEdit: 1,
  spaceDelete: 1,
  space: {
    id: "sp1",
    name: "Loom",
    icon: "LM",
    wsFolderName: "loom-ws",
    pinnedBrief: "Work in repos/.",
    blueprint: {
      folders: ["repos", "docs", "rules", "share-resources"],
      repos: [
        { name: "loom-pitch", url: "https://github.com/org/loom-pitch.git", branch: "main" },
        { name: "loom-api", url: "git@github.com:org/loom-api.git" },
      ],
      autoCheckpoint: true,
    },
  },
  channels: [{ id: "c1", name: "general", kind: "chat", topic: "" }],
  files: [{ relPath: "docs/SETUP.md", content: "# Setup" }],
  devices: [{ deviceId: "dev-mac", deviceName: "Mac A", isThisDevice: true, agents: [] }],
  local: { workspaceId: "w1", localWsPath: "/tmp/loom-ws" },
  secretKeys: [],
};

assert.equal(canEditRepos(detail), true);
assert.equal(reposOf(detail).length, 2);

const st = { settings: { language: "en" }, data: { sessions: [] }, spaceDetail: detail };
const draft = spaceSetupState(st, detail);
draft.repoStatus = {
  gitAvailable: true,
  repos: [
    { name: "loom-pitch", state: "missing", url: "https://github.com/org/loom-pitch.git" },
    { name: "loom-api", state: "cloned", url: "git@github.com:org/loom-api.git" },
  ],
};

const page = spaceSettingsPage(st, detail);
assert.match(page, /id="se-h-repos"/);
assert.match(page, /loom-pitch/);
assert.match(page, /data-act="se-repo-add"/);
assert.match(page, /Save agent work to git when a turn ends/);
assert.match(page, /data-act="se-repos-clone"/);
assert.match(page, /Clone missing/);
assert.match(page, /Cloned/);
assert.match(page, /Missing/);

// Old relay without setupRepos: read-only note
const oldDetail = { ...detail, setupRepos: 0 };
assert.equal(canEditRepos(oldDetail), false);
const oldHtml = reposSection({ detail: oldDetail }, false);
assert.doesNotMatch(oldHtml, /data-act="se-repo-add"/);
assert.match(oldHtml, /Update the relay/);

// Conflict & Git missing states + Thai
const conflictHtml = deviceReposSection({
  detail,
  repoStatus: {
    gitAvailable: false,
    repos: [{ name: "loom-pitch", state: "conflict" }, { name: "loom-api", state: "missing" }],
  },
}, false);
assert.match(conflictHtml, /Folder exists but different remote/);
assert.match(conflictHtml, /Git is not installed on this device/);
assert.match(conflictHtml, /data-act="so-recheck-tools"/);

const thSetup = spaceSetupSections(draft, true, "loom-ws", "Work in repos/.");
assert.match(thSetup, /บันทึกงานเอเจนต์ขึ้น git เมื่อจบรอบ/);
assert.match(autoCheckpointSection(draft, true), /บันทึกงานขึ้น git อัตโนมัติ/);
assert.match(deviceReposSection(draft, true), /โคลนที่ยังไม่มี/);

// Using a checkout this device already has: offer, match, mismatch, linked, broken
const devRepos = (extra, th = false) => deviceReposSection({ detail, repoStatus: draft.repoStatus, ...extra }, th);
assert.match(devRepos({}), /data-act="se-repo-pick" data-id="loom-pitch"/);
assert.doesNotMatch(devRepos({}), /data-act="se-repo-pick" data-id="loom-api"/, "a cloned repo needs no folder");
assert.doesNotMatch(devRepos({ detail: { ...detail, local: null } }), /se-repo-pick/, "nowhere to link before setup");
const pick = { name: "loom-pitch", state: "match", path: "/Users/me/code/loom-pitch", display: "~/code/loom-pitch", branch: "fix/login", changed: 3, origin: "git@github.com:org/loom-pitch.git" };
const matchHtml = devRepos({ repoPick: pick });
assert.match(matchHtml, /On branch fix\/login, with 3 uncommitted files\./);
assert.match(matchHtml, /data-act="se-repo-link"/);
assert.match(matchHtml, /Nothing is moved, copied or deleted/);
assert.match(devRepos({ repoPick: { ...pick, changed: 1 } }), /with 1 uncommitted file\./);
const diffHtml = devRepos({ repoPick: { ...pick, state: "different", origin: "https://github.com/org/<b>.git" } });
assert.match(diffHtml, /Different repository/);
assert.match(diffHtml, /org\/&lt;b&gt;\.git/);
assert.match(diffHtml, /data-act="se-repo-pick-add"/);
assert.doesNotMatch(diffHtml, /data-act="se-repo-link"/, "a different repo can't be linked");
const plainHtml = devRepos({ repoPick: { ...pick, state: "not-git", origin: undefined } });
assert.match(plainHtml, /Not a git repository/);
assert.doesNotMatch(plainHtml, /se-repo-link|se-repo-pick-add/);
assert.doesNotMatch(devRepos({ detail: { ...detail, canManage: false }, repoPick: { ...pick, state: "different" } }), /se-repo-pick-add/, "a guest can't add for everyone");
assert.match(devRepos({ repoPick: { ...pick, state: "different" }, confirm: { text: "Add it?", near: true } }), /se-picked[\s\S]*data-se-yes/, "the question is asked where the button is");
assert.doesNotMatch(devRepos({ repoPick: pick, repoCloning: "loom-pitch" }), /se-repo-link/, "no linking while a clone runs");
assert.doesNotMatch(devRepos({ detail: { ...detail, local: null }, type: "space-onboard", defaultBase: "./workspaces" }), /se-repo-pick/, "a relative folder can't be linked into");
const linkedStatus = (state) => ({ gitAvailable: true, repos: [{ name: "loom-pitch", state, linkedTo: "~/code/loom-pitch" }, { name: "loom-api", state: "cloned" }] });
const linkedHtml = devRepos({ repoStatus: linkedStatus("cloned") });
assert.match(linkedHtml, /Using your folder/);
assert.match(linkedHtml, /~\/code\/loom-pitch/);
assert.match(linkedHtml, /data-act="se-repo-unlink" data-id="loom-pitch"/);
assert.match(linkedHtml, /Your files stay where they are/);
assert.match(devRepos({ repoStatus: linkedStatus("broken") }), /Folder not found/);
assert.match(devRepos({ repoPick: pick }, true), /ใช้โฟลเดอร์นี้/);
assert.equal(setupTarget({ platform: "windows", pathMode: "custom", customBase: "D:\\work\\", wsFolderName: "loom-ws" }), "D:\\work\\loom-ws");
assert.equal(wsPathOf({ type: "space-onboard", defaultBase: "/base", wsFolderName: "new-ws", detail }), "/base/new-ws");
assert.equal(wsPathOf({ detail }), "/tmp/loom-ws");

// 3. Setup propose diff card with repos
const propSpec = cleanSpec({
  kind: "setup",
  title: "Add loom-pitch repo",
  spaceId: "sp1",
  proposal: {
    repos: { add: [{ name: "loom-pitch", url: "https://github.com/org/loom-pitch.git" }], remove: ["old-repo"] },
    autoCheckpoint: true,
  },
  before: { repos: [{ name: "old-repo", url: "https://github.com/org/old-repo.git" }] },
  options: [{ id: "apply", label: "Apply for everyone" }, { id: "reject", label: "Reject" }],
});
const propHtml = requestCard({ id: "p-repo", agent: "Cutter", spec: propSpec, status: "pending", remote: false });
assert.match(propHtml, /loom-pitch \(https:\/\/github\.com\/org\/loom-pitch\.git\)/);
assert.match(propHtml, /old-repo/);

// 4. Checkpoint card in thread ("Saved to git", Continue here only on other devices)
const cpPayload = {
  v: 1,
  repo: "loom-pitch",
  remote: "https://github.com/org/loom-pitch.git",
  branch: "century/cutter-pc",
  commit: "a1b2c3d",
  files: 2,
  changed: ["slides.md", "theme.css"],
  skippedLarge: ["render.mp4"],
  pushed: true,
  pushError: "",
  device: "Windows PC",
  deviceId: "dev-pc",
  agent: "Cutter",
  provider: "Claude",
  role: "Deck builder",
  sessionId: "sess-pc",
  at: now - 5000,
};
const cpPost = {
  id: "m-cp",
  seq: 10,
  taskId: "t1",
  author: "Cutter",
  sessionId: "sess-pc",
  kind: "result",
  createdAt: now - 5000,
  body: `Saved to git · loom-pitch (century/cutter-pc · a1b2c3d) · 2 files\ncentury-checkpoint: ${JSON.stringify(cpPayload)}`,
};
assert.equal(parseCheckpoint(cpPost.body)?.branch, "century/cutter-pc");

const sOther = {
  workspaceId: "w1",
  taskId: "t1",
  threadFor: "t1",
  thread: [cpPost],
  settings: { userName: "KJ", language: "en" },
  spaceDetail: detail,
  data: {
    thisDevice: "Mac A",
    thisDeviceId: "dev-mac",
    workspaces: [{ id: "w1", name: "Loom", path: "/tmp/loom-ws" }],
    sessions: [{ id: "sess-pc", workspaceId: "w1", provider: "Claude", name: "Cutter", status: "connected", mode: "linked" }],
    tasks: [{ id: "t1", workspaceId: "w1", title: "#general", goal: "", stage: "open" }],
    requests: [],
    inputs: [],
    prompts: [],
    projectStages: [{ workspaceId: "w1", stage: "open", label: "Open", position: 0 }],
    participants: [{ taskId: "t1", sessionId: "sess-pc" }],
    localSpaces: { channels: [] },
    messages: [],
  },
};
const threadHtml = threadRows(sOther, sOther.data.tasks[0]);
assert.match(threadHtml, /Saved to git/);
assert.match(threadHtml, /loom-pitch/);
assert.match(threadHtml, /century\/cutter-pc/);
assert.match(threadHtml, /a1b2c3d/);
assert.match(threadHtml, /render\.mp4/);
assert.match(threadHtml, /Not saved \(too large\)/);
assert.match(threadHtml, /data-act="checkpoint-continue"/);
assert.match(threadHtml, /Continue here/);
assert.match(threadHtml, /data-act="checkpoint-diff"/);
assert.match(threadHtml, /View diff/);
assert.doesNotMatch(threadHtml, /century-checkpoint:/);

// On the SAME device that created the checkpoint: Continue here is hidden!
const sSame = { ...sOther, data: { ...sOther.data, thisDevice: "Windows PC", thisDeviceId: "dev-pc" } };
const sameCp = checkpointFromPost(sSame, cpPost);
assert.equal(sameCp.isThisDevice, true);
const sameHtml = checkpointCard(sSame, sameCp);
assert.doesNotMatch(sameHtml, /data-act="checkpoint-continue"/);
assert.match(sameHtml, /data-act="checkpoint-diff"/);

// Thai checkpoint card
setChatLang({ settings: { language: "th" } });
const thCp = checkpointCard(sOther, checkpointFromPost(sOther, cpPost));
assert.match(thCp, /บันทึกขึ้น git แล้ว/);
assert.match(thCp, /ทำต่อที่นี่/);
assert.match(thCp, /ดู diff/);
setChatLang({ settings: { language: "en" } });

console.log("space-repos ok");
