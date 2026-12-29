// Hand work to agents across two devices (loki/w2-agent-issues): A assigns an issue to B's
// agent, the brief reaches that agent's inbox on B through the relay, B's agent claims it and
// moves the linked card to done with century-board, and A sees the issue ready to close.
// Backend steps run with the other flows; UI steps run on device A's real UI.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { targetDir, waitFor } from "./lib.mjs";

const boardBin = join(targetDir, "debug", process.platform === "win32" ? "century-board.exe" : "century-board");

/** The scripted agent on a device; the issue commands reach the local relay, so trust its cert. */
function agent(device, relay, sessionId, args) {
  const out = execFileSync(boardBin, args, {
    env: { ...process.env, HOME: device.home, CENTURY_BOARD_DB: device.db, CENTURY_SESSION_ID: sessionId, NODE_EXTRA_CA_CERTS: relay.certPath },
    encoding: "utf8",
    timeout: 30_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return out.trim() ? JSON.parse(out) : null;
}

const spaceOf = async (dev) => (await dev.invoke("desktop.spaceList")).spaces.find((x) => x.name === "Launch Crew").id;

export function agentWorkFlows({ relay, A, B }) {
  const s = {};
  const detail = async (dev) => dev.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
  return [
    ["agent work: A's picker lists B's agent as reachable through #general", async () => {
      s.spaceId = await spaceOf(A);
      const res = await A.invoke("desktop.spaceAgents", { spaceId: s.spaceId });
      const b = res.agents.find((x) => x.name === "Claude-B");
      assert.ok(b, JSON.stringify(res.agents));
      assert.equal(b.device, B.name);
      assert.equal(b.isThisDevice, false);
      assert.equal(b.reachable, true);
      assert.equal(res.agents.find((x) => x.name === "Claude-A")?.isThisDevice, true);
      assert.equal(res.thisDevice, A.name);
      s.agentB = b.id;
    }],

    ["agent work: a card B's agent adds is on the Space's board on A, and A's agent takes it", async () => {
      const sessionOn = async (dev, id) => (await dev.invoke("snapshot")).sessions.find((x) => x.id === id);
      const before = (await B.invoke("snapshot")).tasks.length;
      const ws = (await sessionOn(B, s.agentB)).workspaceId;
      const added = await B.agent(s.agentB, ["card-add", ws, "--title", "Write the release notes", "--goal", "One page"]);
      assert.equal(added.board, "space");
      const seen = (await detail(A)).boardCards.find((c) => c.id === added.card.id);
      assert.deepEqual([seen.title, seen.body, seen.stage, seen.author, seen.assignee], ["Write the release notes", "One page", "open", "Claude-B", ""]);
      assert.equal((await B.invoke("snapshot")).tasks.length, before, "no second copy on B");
      const agentA = (await A.invoke("desktop.spaceAgents", { spaceId: s.spaceId })).agents.find((x) => x.name === "Claude-A").id;
      await A.agent(agentA, ["card-claim", added.card.id]);
      const taken = (await B.agent(s.agentB, ["cards"])).cards.find((c) => c.id === added.card.id);
      assert.deepEqual([taken.stage, taken.assignee], ["in_progress", "Claude-A"], "B sees who has it");
      await assert.rejects(async () => B.agent(s.agentB, ["card-claim", added.card.id]), /Claude-A is working on this card/);
      // Two agents on two computers go for one card at the same moment: one gets it, the other is told.
      // Also a card that is in progress with nobody on it.
      for (const stage of ["open", "in_progress", "open", "in_progress"]) {
        await A.invoke("desktop.spaceBoardUpdate", { spaceId: s.spaceId, cardId: added.card.id, stage, assignee: "", assigneeId: "" });
        const tries = await Promise.allSettled([[A, agentA], [B, s.agentB]].map(async ([dev, id]) => dev.agent(id, ["card-claim", added.card.id])));
        assert.deepEqual(tries.map((x) => x.status).sort(), ["fulfilled", "rejected"], JSON.stringify(tries.map((x) => x.value?.card || x.reason?.message)));
        const lost = tries.findIndex((x) => x.status === "rejected");
        assert.match(tries[lost].reason.message, /is working on this card|took this card just now/);
        assert.equal((await detail(A)).boardCards.find((c) => c.id === added.card.id).assignee, ["Claude-B", "Claude-A"][lost], "the first one keeps it");
      }
      await A.invoke("desktop.spaceBoardUpdate", { spaceId: s.spaceId, cardId: added.card.id, stage: "review" });
      const holder = (await detail(A)).boardCards.find((c) => c.id === added.card.id).assigneeId;
      await assert.rejects(async () => holder === agentA ? B.agent(s.agentB, ["card-claim", added.card.id]) : A.agent(agentA, ["card-claim", added.card.id]), /in review or done already/);
      // The board is as it was for the steps that follow.
      await A.invoke("desktop.spaceBoardDelete", { spaceId: s.spaceId, cardId: added.card.id });
    }],

    ["agent work: A assigns an issue to B's agent; the brief reaches its inbox on B", async () => {
      const issues = (await detail(A)).channels.find((c) => c.kind === "issues");
      const created = await A.invoke("desktop.spaceIssueCreate", {
        spaceId: s.spaceId, channelId: issues.id, title: "Members drawer polls while hidden", body: "Open Members, switch to #dev, watch the network.", priority: "medium", assignee: "", author: "KJ",
      });
      s.issue = created.issue || created;
      const res = await A.invoke("desktop.spaceIssueAssign", { spaceId: s.spaceId, issueId: s.issue.id, agentId: s.agentB, assignee: "Claude-B", card: true });
      assert.equal(res.delivered.channel, "general");
      assert.equal(res.issue.assignee, "Claude-B");
      assert.equal(res.issue.assigneeId, s.agentB, "W3: the agent's session id beside its name");
      assert.equal(res.issue.status, "in_progress");
      assert.equal(res.card.issueId, s.issue.id);
      s.card = res.card.id;
      const onB = await detail(B);
      assert.equal(onB.issues.find((i) => i.id === s.issue.id).cardId, s.card, "B sees the issue linked to its card");
      assert.equal(onB.boardCards.find((c) => c.id === s.card).stage, "in_progress");
      assert.equal(onB.issues.find((i) => i.id === s.issue.id).assigneeId, s.agentB);
      assert.equal(onB.boardCards.find((c) => c.id === s.card).assigneeId, s.agentB);
      const brief = await waitFor("the brief in Claude-B's inbox", async () =>
        agent(B, relay, s.agentB, ["inbox"]).find((m) => m.body.startsWith(`Assigned issue #${s.issue.number} to @Claude-B:`)));
      assert.equal(brief.recipientId, s.agentB);
      assert.equal(brief.kind, "question");
      assert.match(brief.body, /century-board issue-claim/);
      s.brief = brief;
    }],

    ["agent work: B's agent claims the issue and moves the linked card to done (century-board)", async () => {
      const list = await B.agent(s.agentB, ["issues"]);
      const row = list.issues.find((i) => i.id === s.issue.id);
      assert.equal(row.yours, true);
      assert.equal(row.card.id, s.card);
      const claimed = await B.agent(s.agentB, ["issue-claim", String(s.issue.number)]);
      assert.equal(claimed.claimedBy, "Claude-B");
      assert.equal(claimed.issue.card.id, s.card, "claim reuses the card A started");
      await B.agent(s.agentB, ["issue-move", `#${s.issue.number}`, "review"]);
      const moved = await B.agent(s.agentB, ["issue-move", String(s.issue.number), "done"]);
      assert.equal(moved.issue.card.stage, "done");
      assert.equal(moved.issue.closable, true);
      await assert.rejects(B.agent(s.agentB, ["issue-move", String(s.issue.number), "shipped"]), /open, in_progress, review or done/);
      // The agent answers the brief; A sees the reply in #general.
      agent(B, relay, s.agentB, ["reply", s.brief.id, "--body", "Fixed: the drawer stops polling when hidden."]);
      const gA = (await A.invoke("snapshot")).tasks.find((t) => t.title === "#general · Launch Crew").id;
      await waitFor("the agent's reply on A", async () =>
        (await A.invoke("task.thread", { taskId: gA })).find((m) => m.body === "Fixed: the drawer stops polling when hidden."));
    }],

    ["agent work: A sees the issue ready to close (card done, issue still open)", async () => {
      const d = await detail(A);
      const issue = d.issues.find((i) => i.id === s.issue.id);
      const card = d.boardCards.find((c) => c.id === s.card);
      assert.equal(card.stage, "done");
      assert.equal(card.issueId, issue.id);
      assert.equal(issue.cardId, card.id);
      assert.equal(issue.status, "in_progress");
      assert.ok(!["fixed", "closed"].includes(issue.status) && card.stage === "done", "closable");
    }],

    ["agent work: with the Space set to close automatically, B's agent moving the card to done closes the issue (W3)", async () => {
      const issues = (await detail(A)).channels.find((c) => c.kind === "issues");
      assert.deepEqual((await detail(B)).space.settings, { doneIssue: "ask" }, "default: ask the owner");
      await A.invoke("desktop.spaceSettingsUpdate", { spaceId: s.spaceId, doneIssue: "close" });
      assert.deepEqual((await detail(B)).space.settings, { doneIssue: "close" }, "a Space setting, seen on every device");
      try {
        const created = await A.invoke("desktop.spaceIssueCreate", { spaceId: s.spaceId, channelId: issues.id, title: "Closes itself", body: "", priority: "low", assignee: "", author: "KJ" });
        const issue = created.issue || created;
        const claimed = await B.agent(s.agentB, ["issue-claim", String(issue.number)]);
        assert.equal(claimed.issue.assigneeId, s.agentB);
        const moved = await B.agent(s.agentB, ["issue-move", String(issue.number), "done"]);
        assert.equal(moved.closedAutomatically, true);
        assert.equal(moved.issue.status, "fixed");
        const onA = (await detail(A)).issues.find((i) => i.id === issue.id);
        assert.equal(onA.status, "fixed");
        // "yours" is by id: B's agent sees it; A's own Claude-A does not.
        const mine = (await B.agent(s.agentB, ["issues", "--all"])).issues.find((i) => i.id === issue.id);
        assert.equal(mine.yours, true);
      } finally {
        await A.invoke("desktop.spaceSettingsUpdate", { spaceId: s.spaceId, doneIssue: "ask" });
      }
      await assert.rejects(A.invoke("desktop.spaceSettingsUpdate", { spaceId: s.spaceId, doneIssue: "delete" }), /ask or close/);
    }],

    ["agent work: Start work on A links one card; a second start returns it", async () => {
      const issues = (await detail(A)).channels.find((c) => c.kind === "issues");
      const created = await B.invoke("desktop.spaceIssueCreate", { spaceId: s.spaceId, channelId: issues.id, title: "Start work twice", body: "", priority: "low", assignee: "", author: "KJ" });
      const issue = created.issue || created;
      const first = await A.invoke("desktop.spaceIssueStart", { spaceId: s.spaceId, issueId: issue.id });
      const again = await B.invoke("desktop.spaceIssueStart", { spaceId: s.spaceId, issueId: issue.id });
      assert.equal(first.created, true);
      assert.equal(again.created, false);
      assert.equal(again.card.id, first.card.id);
      assert.match(first.card.body, new RegExp(`^From issue #${issue.number}`));
      assert.equal((await detail(B)).boardCards.filter((c) => c.issueId === issue.id).length, 1);
      // Assigning to an agent that shares no channel with this device is refused before anything changes.
      const lonely = await A.invoke("session.create", { workspaceId: (await detail(A)).local.workspaceId, provider: "Claude", mode: "linked", name: "Claude-Solo", locator: "E2E" });
      await assert.rejects(A.invoke("desktop.spaceIssueAssign", { spaceId: s.spaceId, issueId: issue.id, agentId: lonely.id, assignee: "Claude-Solo" }), /not in a channel/);
      assert.equal((await detail(A)).issues.find((i) => i.id === issue.id).assignee, "");
    }],

    ["agent work: deleting an issue's card puts the issue back to not started on both devices (QA play)", async () => {
      const issues = (await detail(A)).channels.find((c) => c.kind === "issues");
      const created = await A.invoke("desktop.spaceIssueCreate", { spaceId: s.spaceId, channelId: issues.id, title: "Card gets deleted", body: "", priority: "low", assignee: "", author: "KJ" });
      const issue = created.issue || created;
      const started = await A.invoke("desktop.spaceIssueStart", { spaceId: s.spaceId, issueId: issue.id });
      assert.equal((await detail(B)).issues.find((i) => i.id === issue.id).cardId, started.card.id);
      const res = await A.invoke("desktop.spaceBoardDelete", { spaceId: s.spaceId, cardId: started.card.id });
      assert.deepEqual(res.unlinkedIssues, [{ id: issue.id, number: issue.number }]);
      const onB = await detail(B);
      const after = onB.issues.find((i) => i.id === issue.id);
      assert.equal(after.cardId, "", "no card link");
      assert.notEqual(after.status, "in_progress", "not in progress any more");
      assert.ok(!onB.boardCards.some((c) => c.issueId === issue.id), "no card on the board");
      // Start work again makes a fresh card.
      const again = await B.invoke("desktop.spaceIssueStart", { spaceId: s.spaceId, issueId: issue.id });
      assert.equal(again.created, true);
      assert.notEqual(again.card.id, started.card.id);
    }],
  ].map(([name, run]) => ({ name, run, state: s }));
}

/** UI steps on device A (ui.mjs passes its page helpers). */
export function agentWorkUi({ A, B, relay, ev, click, until, openChannel }) {
  const s = {};
  const issueOn = async (dev, title) => {
    const spaceId = await spaceOf(dev);
    return (await dev.invoke("desktop.spaceDetail", { spaceId })).issues.find((i) => i.title === title);
  };
  return [
    ["agent work: the issue whose card is done offers Close; closing it reaches B", async () => {
      // The previous UI step ends in the Space it created; come back to Launch Crew.
      await click('.server-pill[data-act="select-space"][title^="Launch Crew"]');
      await until("Launch Crew channels", `document.querySelectorAll('.space-ch-btn').length >= 6`);
      await openChannel("issues");
      const issue = await issueOn(A, "Members drawer polls while hidden");
      assert.ok(issue, "the issue from the backend steps");
      await click(`#page [data-act="space-issue-select"][data-id="${issue.id}"]`);
      await until("the close offer", `!!document.querySelector('#page .aw-offer [data-act="aw-close-issue"][data-id="${issue.id}"]')`);
      const work = await ev(`document.querySelector('#page .aw-work')?.innerText || ""`);
      assert.match(work, /The card is done/);
      assert.match(work, /Done/);
      await click(`#page .aw-offer [data-act="aw-close-issue"]`);
      await waitFor("fixed on B", async () => (await issueOn(B, "Members drawer polls while hidden"))?.status === "fixed");
    }],
    ["agent work: Assign to agent from the UI sends B's agent the brief; the board shows From issue", async () => {
      const spaceId = await spaceOf(A);
      const channelId = (await A.invoke("desktop.spaceDetail", { spaceId })).channels.find((c) => c.kind === "issues").id;
      await A.invoke("desktop.spaceIssueCreate", { spaceId, channelId, title: "Assigned from the UI", body: "Repro in the UI", priority: "high", assignee: "", author: "KJ" });
      await click('#page [data-act="refresh-space"]');
      const issue = await waitFor("issue on A", () => issueOn(A, "Assigned from the UI"));
      await click(`#page [data-act="space-issue-select"][data-id="${issue.id}"]`);
      await click(`#page .aw-work [data-act="aw-assign"]`);
      await until("Claude-B in the picker, reachable", `!!document.querySelector('#modal form[data-form="aw-assign"] .aw-opt:not(.is-far) input[value^="agent:"]') && [...document.querySelectorAll('#modal .aw-opt')].some((o) => o.innerText.includes("Claude-B") && o.innerText.includes("Gets the brief"))`);
      await ev(`[...document.querySelectorAll('#modal .aw-opt')].find((o) => o.innerText.includes("Claude-B")).querySelector('input').click()`);
      await ev(`document.querySelector('#modal form[data-form="aw-assign"]').requestSubmit()`);
      await until("the issue shows its card", `!!document.querySelector('#page .aw-work [data-act="aw-open-card"]')`);
      const agentB = (await A.invoke("desktop.spaceAgents", { spaceId })).agents.find((x) => x.name === "Claude-B").id;
      await waitFor("the UI brief in Claude-B's inbox", async () =>
        agent(B, relay, agentB, ["inbox"]).find((m) => m.body.startsWith(`Assigned issue #${issue.number} to @Claude-B:`)));
      await click(`#page .aw-work [data-act="aw-open-card"]`);
      await until("board with the From issue chip", `[...document.querySelectorAll('#page .aw-chip')].some((c) => c.innerText.includes("From issue #${issue.number}"))`);
    }],
    ["agent work: Space settings (Space menu > Space settings > When an issue is done) switch done cards to close issues; B sees it (W3)", async () => {
      const spaceId = await spaceOf(A);
      await click(`.server-pill[data-act="select-space"][data-id="${A.localSpaceId(spaceId)}"]`);
      await until("the Space menu", `!!document.querySelector('#space-rail .sb-menu summary')`);
      await click(`#space-rail .sb-menu summary`);
      await click(`#space-rail .sb-menu-list [data-act="space-settings"]`);
      await until("the Space settings page", `!!document.querySelector('#page .sx-settings [data-act="aw-space-settings"]')`);
      await click(`#page [data-act="aw-space-settings"]`);
      await until("the settings dialog", `!!document.querySelector('#modal form[data-form="aw-space-settings"] input[value="ask"]:checked')`);
      await ev(`document.querySelector('#modal input[name="doneIssue"][value="close"]').click()`);
      await ev(`document.querySelector('#modal form[data-form="aw-space-settings"]').requestSubmit()`);
      await waitFor("close on B", async () => (await B.invoke("desktop.spaceDetail", { spaceId })).space.settings?.doneIssue === "close");
      await until("the dialog closed", `!document.getElementById("modal").open`);
      await A.invoke("desktop.spaceSettingsUpdate", { spaceId, doneIssue: "ask" });
    }],
  ].map(([name, run]) => ({ name, run }));
}
