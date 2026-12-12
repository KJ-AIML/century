# Turn-taking in group channels (Loki, 2026-12-12)

KJ's real use: a post that named no agent woke every agent in #general; two agents both did the
work and both sent him a choice card.

## Modes (Channel settings → Who answers; synced through the relay)

| Mode | A person's post that names no one | Thread follow-up (reply in the thread) | Agent posts |
| --- | --- | --- | --- |
| **Routed** (default for Space chat channels) | One agent: the only one on call, else the one whose role / persona / instructions clearly fit (rule score ≥ 3 and 2 ahead), else the optional AI router; otherwise **nobody** and a "Who should take this? [Loki] [Wings] [Everyone]" chip under the post | The thread owner | `@Name` hands off (hop limit) |
| **Mentions only** | Nobody | Nobody (an @mention still works) | `@Name` hands off |
| **Open floor** | Everyone, as before | The lease holder while the lease runs, else everyone | `@Name` hands off |
| **Pipeline** | The first agent of the ordered list | The thread owner | An agent's `result` (or thread reply) goes to the next step |

A person's `@mention` always wins. A plain task card (not a Space channel) keeps the old rules
(`legacy`).

## How it works

- **Decided once, on the posting device, written into the post**: the last line
  `century-route: {"v":1,"to":[ids],"by":"single|rule|ai|ask|owner|pipeline|mention|mentions|open|hops","hop":n}`.
  Every device delivers by that line (`collaboration::audience`); no device decides again. People
  never see the line (`task.thread`, inbox, snapshot strip it into `route`).
- **Later choices** (the chip, "Owner: Loki ▾") are small person posts ending in
  `century-turn: {"v":1,"id":post,"to":[ids]|"owner":id}`. They wake no one; each device delivers
  the original post to its own named agent (`turns::on_imported`).
- **Owner and lease** come from the room's posts, identical on every device: the agent(s) the
  first post went to (its routing line, else its recipient or @mentions, else the chip's pick),
  and only for an unaddressed post the first agent that replied. In an addressed thread another
  agent's reply is always folded, the addressee's never; a request card is never folded; the lease runs 10 minutes from its latest activity.
  "Loki is handling this" shows while the lease runs and the latest post is not the owner's.
  Other agents' replies during the lease are folded ("Wings also replied"). No relay storage is
  needed, so this works on the deployed relay too.
- **One open question per thread**: `century-board ask` in a thread with another agent's open card
  adds `joins` (that card's post); the UI shows it as a section of the open card, each section
  answering its own asker. The same agent asking again is refused ("Already asked: card …").
  Terminal permission prompts (#48) are not merged: they need their own immediate answer.
- **Hop limit**: an agent's `@Name` handoff carries `hop` (the hop of the post that woke it + 1);
  past the channel's limit (default 6) it wakes no one and shows a notice.
- **AI router** (optional, off): Space settings → Who answers in channels. Only when the rules
  cannot decide; uses a saved Space secret (API key) and a small model (default
  `claude-haiku-5-5`) through the Node bridge; below the confidence threshold the chip shows.

## Relay

`channels.turns` (`{mode, pipeline, hops}`), PATCH `/v1/spaces/:s/channels/:c {turns}`, feature
flag `channelTurns: 1`. A relay without it: the setting is saved on this device only (the dialog
says so). **Deploy needed** for the mode to sync between devices; routing, owner, lease, chip and
question merge work without it.
