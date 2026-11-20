# Century Windows prototype

One local Tauri 2 window backed by Rust and SQLite. Open the sample on first launch. A real workspace is a physical folder. Sessions can share that folder without a lease. The first structured live integration is Codex app-server over private stdio. Claude and Grok can run in their native terminal or be registered as existing, read-only sessions. Agents can read and post to a card through a local board CLI. Sample runs are explicitly marked.

## Modules

- `ui/` contains static HTML, CSS and JS for the original Century desktop. The frontend invokes `window.__TAURI__.core.invoke("dispatch",{op,payload})` and listens for `century-changed` events. Listen before the first snapshot. Mutations can return an error string. Keep the current workspace, selection and in-progress input stable when refreshing.
- `src-tauri/src/store.rs` exports `#[derive(Clone)] pub struct Store`, `Store::open(path: &std::path::Path) -> Result<Self,String>` and `pub fn apply(&self, op: &str, p: serde_json::Value) -> Result<serde_json::Value,String>`. SQLite writes, task validation and request transitions are transactional. New local databases get one clearly marked sample workspace id `sample`, three named sessions and several useful task cards for the retry/consumer example, one pending approval and an existing conversation. Seeding is idempotent. The store also serves a separate CLI process. A single SQLite database holds multiple workspaces. All identifiers treat text as opaque.
- `src-tauri/src/runtime.rs` exports `pub struct Runtime`, `pub enum RunEvent { Status(String), Text{role:String,body:String}, Approval{key:String,label:String,detail:String}, Resolved{key:String} }`, `pub type Sink=std::sync::Arc<dyn Fn(RunEvent)+Send+Sync>`. Methods `Runtime::new() -> Self`, `start(&self,session_id:&str,run_id:&str,cwd:&Path,db:&Path,sink:Sink)->Result<(),String>`, `send(&self,session_id:&str,run_id:&str,text:&str)->Result<(),String>`, `answer(&self,session_id:&str,run_id:&str,key:&str,allow:bool)->Result<(),String>`, and `stop(&self,session_id:&str,run_id:&str)->Result<(),String>`. Only managed Codex uses this adapter. Launch the installed provider with fixed arguments. Resolve the actual executable or npm installation without passing prompts to a shell. Preserve provider settings. Route a one-time approval reply only on the original live connection. One provider process per run. A disconnect releases it and reports status. Keep stdout and stderr drained and bounded. The core handles real app persistence.
- `src-tauri/src/lib.rs`, `main.rs`, `controller.rs` and desktop configuration bind the modules. Public commands validate operation and input. Runtime events persist through Store before notifying the UI. `src-tauri/src/bin/century-board.rs` is the CLI for agents. No remote service is used by the board.

## Record shapes

All responses and payloads use camelCase. Timestamps are Unix milliseconds. Optional foreign keys can be null. All text is plain text. The public `snapshot` returns `{workspaces,sessions,tasks,messages,requests}` arrays. Snapshot messages can contain a recent excerpt for the overview. With `signalWorkspace`, the snapshot adds `signalLogBins`, a list of retained transcript counts grouped by session and five-minute bucket in that workspace. `task.thread` returns full ordered messages for one task.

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
| session.logs | {sessionId} | array of logs, ascending |
| session.send | {sessionId,runId,text} | true on submission for live managed sessions |
| session.stop | {sessionId,runId} | true, only managed |
| approval.answer | {id,runId,allow:bool} | true. For demo, resolves the single request and runs the sample test outcome. For managed, wait for the provider resolution. |
| task.handoff | {taskId,sessionId} | {context,delivery} where delivery is sent, copied or sample. For a linked destination display the copyable context. For a managed destination send context as its next turn when ready. |

Internal store ops share the public names for simple record reads/writes. Additional internal ops are `session.get {sessionId}`, `workspace.get {workspaceId}`, `request.get {id}`, `session.status {sessionId,runId,status}`, `log.add {sessionId,runId,role,body}`, `request.open {sessionId,runId,providerKey,label,detail}`, `request.begin {id,runId}` (only pending → sending, return row), `request.resolve {sessionId,runId,providerKey}`, `request.reopen {id,runId}` (only when local validation proves nothing was sent), `request.expire {sessionId,runId}`, `session.attach {taskId,sessionId}` and `startup.reconcile {}` (mark stale managed runs disconnected and expire only their old requests). Store's raw `session.create` performs persistence only. `message.post` internally also accepts author and sessionId for authenticated-to-the-desktop user/agent context. Local board access uses the current Windows user's file permissions. The CLI exposes only workspace/session/task lists, threads, contexts, addressed inbox, and attributed posts. It cannot answer provider approvals.

## Acceptance

The controller prepares a durable handoff before it submits text to a live run. Each handoff stores the original context, destination, and run. A saved submission links its session and updates the task audit in one transaction. A lost confirmation stays pending. The task thread exposes the saved context and delivery outcome, and a repeated unresolved submission is rejected.

Exercise same-checkout concurrent sessions, cross-process card messages, read-only linked context, a different agent receiving a handoff, single-run approval with a double-click and expired run, and persistence after reopen. Verify a genuine local Codex initialization separately from deterministic test fixtures for provider approvals. Exercise the packaged WebView and everyday UI controls. Keep sample data and verification data separate from real user sessions. Performance targets in the brief require measurements on a representative live workload.
