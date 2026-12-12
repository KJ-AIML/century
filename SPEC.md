# Century Windows prototype

## Team Group Chat across devices (opt-in)

The unit of membership is a named session. A host invitation binds one actual session on another Century installation to the existing group. Its device ID, name and OS accompany the session UUID. The host's card sequence orders messages. Each machine retains its own SQLite file, runtime and provider approvals.

Native participant controls handle invitations and joining. The bridge exchanges member metadata, board messages, recipient IDs and reply IDs. Local import, targeted delivery, deduplication and the sequence cursor commit together. An offline peer catches up when it reconnects. Earlier history does not start new turns. Removing a participant on the host revokes the paired session. See [Cross-device team setup](docs/CROSS_DEVICE.md).

One local Tauri 2 window backed by Rust and SQLite. Open the sample on first launch. A real workspace is a physical folder. Sessions can share that folder without a lease. The first structured live integration is Codex app-server over private stdio. Claude and Grok can run in their native terminal or be registered as existing, read-only sessions. Agents can read and post to a card through a local board CLI. Sample runs are explicitly marked.

## Modules

- `ui/` contains static HTML, CSS and JS for the original Century desktop. The frontend invokes `window.__TAURI__.core.invoke("dispatch",{op,payload})` and listens for `century-changed` events. Listen before the first snapshot. Mutations can return an error string. Keep the current workspace, selection and in-progress input stable when refreshing.
- `src-tauri/src/store.rs` exports `#[derive(Clone)] pub struct Store`, `Store::open(path: &std::path::Path) -> Result<Self,String>` and `pub fn apply(&self, op: &str, p: serde_json::Value) -> Result<serde_json::Value,String>`. SQLite writes, task validation and request transitions are transactional. New local databases get one clearly marked sample workspace id `sample`, three named sessions and several useful task cards for the retry/consumer example, one pending approval and an existing conversation. Seeding is idempotent. The store also serves a separate CLI process. A single SQLite database holds multiple workspaces. All identifiers treat text as opaque.
- `src-tauri/src/runtime.rs` exports `pub struct Runtime`, `pub enum RunEvent { Status(String), Text{role:String,body:String}, Approval{key:String,label:String,detail:String}, Resolved{key:String} }`, `pub type Sink=std::sync::Arc<dyn Fn(RunEvent)+Send+Sync>`. Methods `Runtime::new() -> Self`, `start(&self,session_id:&str,run_id:&str,cwd:&Path,db:&Path,sink:Sink)->Result<(),String>`, `send(&self,session_id:&str,run_id:&str,text:&str)->Result<(),String>`, `answer(&self,session_id:&str,run_id:&str,key:&str,allow:bool)->Result<(),String>`, and `stop(&self,session_id:&str,run_id:&str)->Result<(),String>`. Only managed Codex uses this adapter. Launch the installed provider with fixed arguments. Resolve the actual executable or npm installation without passing prompts to a shell. Preserve provider settings. Route a one-time approval reply only on the original live connection. One provider process per run. A disconnect releases it and reports status. Keep stdout and stderr drained and bounded. The core handles real app persistence.
- `src-tauri/src/lib.rs`, `main.rs`, `controller.rs` and desktop configuration bind the modules. Public commands validate operation and input. Runtime events persist through Store before notifying the UI. `src-tauri/src/bin/century-board.rs` is the CLI for agents. No remote service is used by the board.

## Record shapes

All responses and payloads use camelCase. Timestamps are Unix milliseconds. Optional foreign keys can be null. All text is plain text. The public `snapshot` returns `{workspaces,sessions,tasks,messages,requests}` arrays. Snapshot messages can contain a recent excerpt for the overview. With `signalWorkspace`, the snapshot adds `signalLogBins`, a list of retained transcript counts grouped by session and five-minute bucket in that workspace. It also returns `overviewWorkspace` and `overviewMessages`, with the most recent hundred posts in that workspace and the original questions for their replies. The overview links directly to the displayed post and distinguishes a finished turn from an outstanding approval. `task.thread` returns full ordered messages for one task.

- workspace `{id,name,path,sample:bool}`
- session `{id,workspaceId,name,provider,mode,status,runId,taskId,locator,updatedAt}`. Providers are `Codex|Claude|Grok|Other`. Modes are `managed|linked|sample`. Status values are `starting|ready|working|waiting|review|offline|unknown|stopped|failed|connected`. A known live native process is shown as **Terminal open**. Reading its exit code supplies its terminal state while Century has its handle.
- task `{id,workspaceId,title,goal,stage,updatedAt}`. Stages are `open|in_progress|review|done`.
- message `{id,taskId,author,sessionId,recipientId,kind,body,createdAt}`. Kinds are `note|question|reference|decision|result|handoff`. Sender and addressee sessions must belong to the task workspace.
- approval `{id,sessionId,runId,providerKey,label,detail,status,createdAt}`. Statuses are `pending|sending|resolved|expired`. Keep one row per run and provider request.
- log `{role,body,createdAt}`. Store a bounded recent transcript per session. Fetch only for the selected session.

## Public operations

| op | payload | result |
| --- | --- | --- |
| snapshot | {signalWorkspace?} | snapshot |
| workspace.pick | {} | selected absolute folder as a string, null on cancellation |
| workspace.create | {name,path} | workspace |
| task.create | {workspaceId,title,goal?,stage?} | task |
| task.move | {taskId,stage} | task |
| task.thread | {taskId} | array of messages, ascending |
| task.context | {taskId} | formatted handoff string with goal and selected recent evidence |
| message.post | {taskId,body,kind,recipientId?} | saved message. Human author is You |
| session.create | {workspaceId,name,provider,mode,taskId?,locator?,openTerminal?:bool} | session. Real in-app managed mode supports Codex. With linked mode, openTerminal may launch Claude or Grok in a native terminal. Existing linked sessions need a locator. Sample workspace may create sample sessions and task cards. |
| session.logs | {sessionId, preview?} | ordered logs; preview rows carry a sequence number, a bounded body and a hasMore flag |
| session.log | {sessionId, seq} | full body of one retained log entry belonging to the session |
| request.get | {id} | full permission detail, including the run ID used to bind the review |
| session.send | {sessionId,runId,text} | true on submission for live managed sessions |
| session.stop | {sessionId,runId} | true, only managed |
| approval.answer | {id,runId,allow:bool} | true. For demo, resolves the single request and runs the sample test outcome. For managed, wait for the provider resolution. |
| task.handoff | {taskId,sessionId} | {context,delivery} where delivery is sent, copied or sample. For a linked destination display the copyable context. For a managed destination send context as its next turn when ready. |

Internal store ops share the public names for simple record reads/writes. Additional internal ops are `session.get {sessionId}`, `workspace.get {workspaceId}`, `request.get {id}`, `session.status {sessionId,runId,status}`, `log.add {sessionId,runId,role,body}`, `request.open {sessionId,runId,providerKey,label,detail}`, `request.begin {id,runId}` (only pending → sending, return row), `request.resolve {sessionId,runId,providerKey}`, `request.reopen {id,runId}` (only when local validation proves nothing was sent), `request.expire {sessionId,runId}`, `session.attach {taskId,sessionId}` and `startup.reconcile {}` (mark stale managed runs disconnected and expire only their old requests). Store's raw `session.create` performs persistence only. `message.post` internally also accepts author and sessionId for authenticated-to-the-desktop user/agent context. Local board access uses the current Windows user's file permissions. The board CLI exposes workspace, session and task lists, participation, threads, context, cursor-based inbox reads, posts and replies. The desktop and each provider own approval decisions.

## Turn-taking in Space channels

A Space chat channel has a mode (Routed by default, Mentions only, Open floor, Pipeline): a person's post that names no agent goes to one agent (or to nobody with a "Who should take this?" chip), follow-ups in a thread go to its owner, a second agent's question joins the open card, and agent handoffs stop after a hop limit. The posting device decides once and records it in the post (`century-route:` line); later choices are `century-turn:` posts. See [Turn-taking](docs/team/2026-12-12-loki-turn-taking.md).

## Working together on a task

A task is a shared conversation in one workspace. A session may participate in several tasks. Several sessions using the same provider can participate in the same task. A session's existing `taskId` identifies its current focus. Adding it to another conversation keeps its current focus. A handoff still changes focus explicitly.

Schema v3 adds task membership, a parent question on replies, and durable per-recipient board deliveries. Upgrade v2 atomically, preserving existing IDs, task history and approvals. Seed memberships from current focus. The three built-in sample sessions use the names Claude 1, Codex 1 and Grok 1 and collaborate on `sample-retry`. On existing boards, update only baselines belonging to those sample sessions. Leave personal names, real workspaces, customized focus and existing posts intact. Older releases can use a pre-upgrade copy.

| Board operation | Contract |
| --- | --- |
| `snapshot` | Includes `participants:[{taskId,sessionId}]`. Board and List use membership for their rosters. |
| `task.create` | Accepts optional `participantIds:string[]` in the workspace. Create the task and initial memberships in one transaction. |
| `task.participate` | `{taskId,sessionId,joined:bool}` changes one membership idempotently. `task.members {taskId}` returns session rows. Creating a session with a task and completing a handoff also join the task. An empty session name gets a unique provider-number label in that workspace. |
| `session.rename` | `{sessionId,name}` trims the name and requires 1–100 characters on one line. Only the display name changes: `updatedAt` stays, and earlier posts keep the `author` they were written with. |
| `session.delete` | `{sessionId}` is a soft delete recorded in `deleted_sessions`. The session leaves `snapshot`, task membership and every session lookup, so it can no longer post, join or be addressed. Its posts, logs, approvals and usage rows stay for history. Open approvals for its run expire, queued deliveries return to the inbox and its open input requests leave the queue. The desktop stops a live managed run first. Sample sessions cannot be deleted. |
| `message.post` | The existing fields also accept `replyTo`, the ID of a question. A reply derives its task and addressee from the question, sets kind `reply`, and rejects conflicting task or recipient. The task thread returns `replyTo` on replies. Replies to a human question return to the thread. |
| `session.inbox` | Existing latest-200 ascending behavior without a cursor. With integer `after` (zero or greater), return the first 200 newer messages in ascending `seq`. Expose `seq` and `replyTo`. Direct messages go to the addressee. A post without a recipient that @mentions sessions goes only to them. A person's post that names no one goes to the current task participants except its author; an agent's post that names no one goes to no one. Joining later allows reading all thread history. Preserve existing direct messages and handoff visibility rules. |

A post, its recipients, and its reply link commit together. Only a new question or a reply to an agent's question can start a turn in an eligible managed recipient. Notes, references, and results stay in the inbox. Never echo back to the author or start the same delivery a second time after an ambiguous submit. Match the exact session and run, wait for a ready or review state with no open approval, and use the provider's ordinary permissions. Native and linked tools use the same board through the CLI. A bounded `wait` supports listening from those sessions.

The desktop worker uses private operations `board.claim {}` (next eligible record or null) and `board.finish {claimId,messageId,sessionId,runId,outcome}`. Claim returns `claimId,messageId,sessionId,runId,taskId,title,goal,author,kind,body,replyTo`. The opaque claim ID distinguishes successive attempts on the same run. Outcomes are `delivered` for a confirmed local submission, `queued` for a definite transient rejection, `uncertain` for an ambiguous submission and `inbox` for inbox-only delivery. Startup reconciles old claims without sending twice. Task-thread message fields `queuedCount`, `deliveredCount`, and `uncertainCount` describe provider submission, independent of agent authorship and actual replies.

The CLI supports `members TASK_ID`, `joined [SESSION_ID]`, `join TASK_ID [--session ID]`, `leave TASK_ID [--session ID]`, `reply QUESTION_ID --body TEXT [--session ID]`, and `inbox [SESSION_ID] [--after SEQ]`. `wait [SESSION_ID] --after SEQ [--timeout SECONDS]` returns the same JSON rows, or an empty list at timeout. The default timeout is 30 seconds. Century-launched tools inherit the board database and session ID. `session.connection {sessionId}` gives the desktop a copyable session-specific PowerShell introduction for an existing terminal, including the two environment variables, the board CLI path and the inbox/reply commands. When launching Claude, Century appends a board guide to its normal system instructions. Managed Codex receives a guide with its next human request when its task memberships change. Provider sign-in and approval policy belong to the installed tool.

In the drawer, users add or remove task participants, post to everyone or address one session, and reply to a specific question in context. The UI distinguishes a pending or submitted provider turn from an answer that an agent actually posted. Ordinary session creation and optional handoffs remain available.

## Acceptance

The controller prepares a durable handoff before it submits text to a live run. Each handoff stores the original context, destination, and run. A saved submission links its session and updates the task audit in one transaction. A lost confirmation stays pending. The task thread exposes the saved context and delivery outcome, and a repeated unresolved submission is rejected.

Exercise same-checkout concurrent sessions, cross-process card messages, read-only linked context, a different agent receiving a handoff, single-run approval with a double-click and expired run, and persistence after reopen. Verify a genuine local Codex initialization separately from deterministic test fixtures for provider approvals. Exercise the packaged WebView and everyday UI controls. Keep sample data and verification data separate from real user sessions. Performance targets in the brief require measurements on a representative live workload.

## 0.6 Windows command center

Start in a global Projects view. A project can have a real folder or begin without one. Show real project stages, task counts, session activity, approvals, and open questions with their original project, card and recipient. Keep the sample explicitly separate. Offer quick idea capture before project selection. Boards remain collaborative and preserve their existing CLI and managed-provider semantics. Each real task with an attached folder can open an interactive, in-window PowerShell in its own checkout. Switching cards keeps the terminal alive until it exits, is closed, or Century exits.

### Storage and public command contracts

- Keep existing workspace and task IDs and run-bound approvals. Snapshot adds arrays `projectStages` (rows with `workspaceId,stage,label,position,done`), `ideas` (`id,title,createdAt`, unassigned only), and `inputs` (open records with `id,workspaceId,taskId,sessionId,runId,target,label,questionId,createdAt`). Expose workspace `folderless` as a boolean. Preserve canonical existing stage IDs and default labels for legacy projects. Custom workflows use stable stage IDs and an explicitly defined final stage.
- `project.create {name,stages?:string[],path?:string}` creates a project, with or without an existing folder. `project.attach {workspaceId,path}` binds a folder to its original project after validation. `idea.capture {title}`, `idea.assign {id,workspaceId}` transactionally converts an idea to a task in that project's initial stage. Completed counts use the project's configured final stage.
- `input.create {taskId,sessionId,target,label}` records a request from a registered session in that project. Targets are `you` or a named external party. The board CLI exposes `ask TASK_ID --session SESSION_ID --for TARGET --body TEXT`. `input.answer {id,body}` posts the owner's reply on that original card, anchored to the original question and addressed to the requesting session. Distinguish saving to the board from acknowledgment by a provider. Concurrent duplicate answers must not produce extra replies. Provider approvals still use `approval.answer {id,runId,allow}`.
- Terminal operations are `terminal.open {taskId,cols,rows}` returning `{terminalId,taskId}` (reuse the card's live terminal), `terminal.read {terminalId,after}` returning `{data,next,truncated,exited}` where data is base64 wire bytes and next is a byte cursor, `terminal.write {terminalId,data}` with UTF-8 keyboard input, `terminal.resize {terminalId,cols,rows}`, and `terminal.close {terminalId}`. Bind the working directory to the task's registered, existing folder in Rust. Restrict IPC to the local desktop, use bounded buffers and batch reads. Terminals do not inject approvals, claim a checkout, log secrets to the board or start a model automatically.
- The desktop task drawer has Open terminal. The UI calls `openTaskTerminal({taskId,title,workspaceName,invoke,onError})` exported from `ui/task-terminal.js`. The terminal dock is outside the patched page/drawer DOM. Treat this and managed provider transcripts as separate views. A card can ask another session to investigate with the existing board question/reply or Continue with flow. Results attach to that card.
- Desktop snapshots include `terminalTasks`, the task IDs with an open process-backed terminal. Projects links directly back to each open terminal. Runtime activity is read from the local terminal registry, without storing keystrokes or terminal transcripts on the board.

### Local rollout

Verify a version-3 board migration, two independent projects and sessions, an owner reply addressed to its exact question, scoped approvals and custom stages, idea persistence and an interactive Windows terminal with independent working directories and resize. Build and locally start the shipped executable. Back up the real board with SQLite's online backup before opening a new schema. A matching pre-upgrade database backup and the existing 0.5.1 executable are the rollback pair.
