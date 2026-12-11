// Blind first-time-user test 2 (docs/team/2026-12-11-blind-user2-report.md), the work half, on
// the two real backends A and B of agent-work-flows (B's agent Claude-B is in #general):
// - #2: a #task-board card A assigns to B's agent reaches that agent's inbox on B (it did
//   nothing); the agent takes it and moves it to done with century-board.
// - #4/#14: the brief's first line is the short "Assigned a card to @Claude-B:" line; the
//   agent's "Done: ..." replies under it and reaches A.
// - #3: an issue set to Fixed on B moves its card to Done; reopening it moves the card back.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { targetDir, waitFor } from "./lib.mjs";

const boardBin = join(targetDir, "debug", process.platform === "win32" ? "century-board.exe" : "century-board");
function agent(device, relay, sessionId, args) {
  const out = execFileSync(boardBin, args, {
    env: { ...process.env, HOME: device.home, CENTURY_BOARD_DB: device.db, CENTURY_SESSION_ID: sessionId, NODE_EXTRA_CA_CERTS: relay.certPath },
    encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
  });
  return out.trim() ? JSON.parse(out) : null;
}

export function uxUser2Flows({ relay, A, B }) {
  const s = {};
  const detail = (dev) => dev.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
  return [
    ["ux2 #2: a card A assigns to B's agent reaches its inbox on B", async () => {
      s.spaceId = (await A.invoke("desktop.spaceList")).spaces.find((x) => x.name === "Launch Crew").id;
      s.agentB = (await A.invoke("desktop.spaceAgents", { spaceId: s.spaceId })).agents.find((x) => x.name === "Claude-B").id;
      const board = (await detail(A)).channels.find((c) => c.kind === "board");
      const made = await A.invoke("desktop.spaceBoardCreate", { spaceId: s.spaceId, channelId: board.id, title: "Release notes", body: "List what changed", stage: "open", author: "KJ" });
      s.card = (made.card || made).id;
      const res = await A.invoke("desktop.spaceCardAssign", { spaceId: s.spaceId, cardId: s.card, assignee: "Claude-B", assigneeId: s.agentB, agentId: s.agentB, author: "KJ" });
      assert.equal(res.delivered.channel, "general");
      const onB = (await detail(B)).boardCards.find((c) => c.id === s.card);
      assert.equal(onB.assignee, "Claude-B");
      assert.equal(onB.assigneeId, s.agentB);
      s.brief = await waitFor("the card brief in Claude-B's inbox on B", async () =>
        agent(B, relay, s.agentB, ["inbox"]).find((m) => m.body.startsWith("Assigned a card to @Claude-B: Release notes")));
      assert.match(s.brief.body, new RegExp(`century-board card-claim ${s.card} `));
      assert.match(s.brief.body, /Do not repeat this brief/);
    }],
    ["ux2 #2/#4: B's agent takes the card and finishes it; its Done line reaches A under the brief", async () => {
      const claimed = agent(B, relay, s.agentB, ["card-claim", s.card]);
      assert.equal(claimed.card.stage, "in_progress");
      assert.equal((await detail(A)).boardCards.find((c) => c.id === s.card).stage, "in_progress", "A's card shows it is being worked on");
      const done = agent(B, relay, s.agentB, ["card-move", s.card, "done"]);
      assert.equal(done.card.stage, "done");
      assert.equal(done.posted.replyTo, s.brief.id);
      const gA = (await A.invoke("snapshot")).tasks.find((t) => t.title === "#general · Launch Crew").id;
      const thread = await waitFor("the Done line on A", async () => {
        const rows = await A.invoke("task.thread", { taskId: gA });
        return rows.some((m) => m.body === "Done: card \"Release notes\"") && rows;
      });
      const line = thread.find((m) => m.body === "Done: card \"Release notes\"");
      const brief = thread.find((m) => m.id === line.replyTo);
      assert.ok(brief && brief.body.startsWith("Assigned a card to @Claude-B:"), "the Done line is a reply under A's brief");
      assert.equal((await detail(A)).boardCards.find((c) => c.id === s.card).stage, "done");
    }],
    ["ux2 #3: an issue Fixed on B moves its card to Done on A; reopening moves it back", async () => {
      const issues = (await detail(A)).channels.find((c) => c.kind === "issues");
      const created = await A.invoke("desktop.spaceIssueCreate", { spaceId: s.spaceId, channelId: issues.id, title: "Sync check", body: "", priority: "low", assignee: "", author: "KJ" });
      const issue = created.issue || created;
      const started = await A.invoke("desktop.spaceIssueStart", { spaceId: s.spaceId, issueId: issue.id });
      const card = started.card.id;
      const fixed = await B.invoke("desktop.spaceIssueUpdate", { spaceId: s.spaceId, issueId: issue.id, status: "fixed" });
      assert.equal(fixed.cardStage, "done");
      assert.equal((await detail(A)).boardCards.find((c) => c.id === card).stage, "done");
      await B.invoke("desktop.spaceIssueUpdate", { spaceId: s.spaceId, issueId: issue.id, status: "open" });
      assert.equal((await detail(A)).boardCards.find((c) => c.id === card).stage, "open");
      // Card back out of Done reopens a fixed issue; card Done leaves it to the owner (ask).
      await A.invoke("desktop.spaceIssueUpdate", { spaceId: s.spaceId, issueId: issue.id, status: "fixed" });
      const moved = await A.invoke("desktop.spaceBoardUpdate", { spaceId: s.spaceId, cardId: card, stage: "review", wasStage: "done" });
      assert.equal(moved.reopenedIssue.id, issue.id);
      assert.equal((await detail(B)).issues.find((i) => i.id === issue.id).status, "in_progress");
    }],
  ].map(([name, run]) => ({ name, run }));
}
