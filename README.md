# Century

## Sessions and conversations

**New session → In Century** now runs Codex directly and **Claude, Grok, Agy, OpenCode or Pi in Century's own terminal** (a tab in the terminal dock, no separate window). These sessions run as themselves on the board and start on call: they read their inbox, answer posts addressed to them or to everyone on the card, and keep waiting for new ones until you tell them they are done. Open a session and choose **Open terminal** to watch or type to it; **Start terminal** restarts it after Century was closed. Approvals and folder-trust prompts still appear in that terminal.

**Model and effort.** For Claude, Grok and Agy, New session and the session page offer **Model** and **Effort**, filled from the provider itself (`grok models`, `agy models`; Claude's `fable`, `opus`, `sonnet` and `haiku` aliases). They are passed as `--model` and the provider's effort flag when the agent starts; only values from that list are accepted. On a running in-app agent, **Apply & restart** restarts it on the new model — its card and board history stay, its own conversation starts fresh. Codex keeps choosing its model per turn under **Session & model**.

**Native terminal** opens the CLI in a separate Windows terminal; leave **Stay on call** ticked for Claude, Grok and Agy to answer the board the same way. **Track external** only records a terminal you run yourself — Century does not start it, so it sees posts only if that terminal runs `century-board`.

An **@mention asks**: a Note that mentions a session is sent as a question, so the people you mention get a turn. Under your latest post, a delivery line shows who will actually get it — *gets a turn*, *inbox only (note)*, *on call*, *own terminal*, or *tracked · not run by Century*.

**New session** takes an optional **First message**. It is posted on the chosen task as a question to the new session. Claude, Grok and Agy in a native terminal start on it as soon as the terminal opens (after their own folder-trust check), then stay on call: they wait on the board and handle new posts addressed to them or to everyone on the card until you tell them they are done. Codex in Century takes it as its first turn. Tick **Own git worktree** to run a Codex or native session on a new `century/<name>` branch in its own checkout beside the project (`<project>.century-worktrees\`), so parallel agents never edit the same files. Reopen terminal returns to that worktree, and deleting the session keeps it on disk.

The card composer shows **Posting to** and the card's name above the message box.

Right-click any session in the sidebar, a roster or the People panel to **Open**, **Rename…**, **Copy session ID** or **Delete session…**. A deleted session leaves every list and task. Its earlier posts stay on their cards and are marked **Deleted**. Deleting a managed session stops its run first. The recorded example sessions cannot be renamed or deleted. Press Shift+F10 or the Menu key on a focused session to open the same menu from the keyboard.

Type @ in a card's message box to mention someone on the card. People appear first, then files. Choosing a person addresses the post to them; mentioning two or more people posts to everyone on the card. Mentions appear as chips you can click (or right-click) to open the session, and a post that mentions you is highlighted. After a post that a mention addressed, the next post starts from **Everyone on task** again.

**Settings → Choose App Template → Signal Paper** gives Century a research-sheet look: warm paper (or warm carbon in dark mode), one signal orange, braced mono labels, hairline rules and square corners. Its Desk draws the Century C as an ASCII field.

A card conversation reads like a chat channel. Posts show the author, provider and time on one line, consecutive posts from the same author within five minutes are grouped together, and a divider marks each day. Hover over a post to open it in the reader.

## Reading in 0.8.1

Choose **Text size** in the sidebar or in an open message or approval. Conversation and the full reader start at 20 px. The setting carries across views and restarts. Expand **Task context** above the thread for the goal, workflow and participants. In a narrow window, use **Toggle navigation** in the title bar for the sidebar and **Show context** for the card inspector.

## Card tools

A card opens straight into its conversation; the separate Workbench tab has been removed. Use **Session & model** in the composer to address a participant and inspect the capabilities of its connected provider. Shared steps and artifacts are in the card inspector, and quotas, costs and tokens have their own pages in the navigation.

Managed Codex can report available models, reasoning effort, approval options, plans, quota windows and token usage. Changes apply to that session's next turn. Select **Agent turn** in the composer to send directly to the selected managed participant, or leave delivery on **Board post** to share a message with the card. The provider still owns its approvals. Native or linked sessions use their own model controls.

**Steps** are shared by everyone on a card. Expand a step to add a child. The capsule beside the composer shows progress. **Artifacts** shows file references from the card. Attach a local checkout to preview available text, Markdown, HTML or raster images, insert a path into a message or reveal its location. HTML previews show document content without executing embedded scripts. Plain references also work on folderless cards.

Open **Quotas**, **Costs** or **Tokens** from the navigation. Use **Project data** for recorded measurements and **Example data** to explore the charts with a labeled data set. The quota timeline shows reported reset timestamps. Costs use provider-reported amounts or rates you supply per million tokens. Managed Codex can supply live counters. Claude and Grok imports are explicit, local file selections matched to the project. Missing figures are shown as unavailable.

Type @ for a card file, $ for a project skill or / for a Century command. The Input focus tab lets you try four focus styles and adjust the reading width. Drag the separators or focus one and press the arrow keys to resize the workspace. Windows voice typing opens only when you press the microphone in the composer. The operating system controls its microphone and speech settings.

Century is a local Windows command center for projects, tasks, and parallel coding sessions. It uses a Tauri window, a Rust session controller and a SQLite task board.

Century opens in **Desk**. Select a task in the left rail, read and reply in the center and inspect evidence in the right panel. Select a result or reference and choose **Go to message** to find the original post. **People** shows that card’s participants. **Card** holds its stage, terminal and handoff actions. The inline task preview switches between workflow and peer exchange. **Examples** walks through a recorded Codex–Grok website build, a sample permission request and a sample handoff. New profiles open in light mode. **Appearance** also offers dark and system modes.

## Run the portable app

Keep `Century.exe` and `century-board.exe` in the same folder. Open `Century.exe` and use **Projects** in the rail to create a project, choose its board stages or open an existing folder. You can capture an idea before choosing where it belongs, then move it to a project's first stage. A fresh board opens **Retry Lab**, a recorded example. Its approval runs a demonstration and adds the example result to the sample card.

The Projects view brings work from real projects together. Open a project to read its board or a session to see its activity. An input request names the project, task and requesting session. Your answer is saved as a reply to that question on its original card. Questions for a supplier or another outside party stay visible while you wait. Review a provider approval to allow or decline that particular run's request.

### Open a terminal on a card

On **Projects**, the featured card returns you to an open terminal first. Otherwise it opens your most recently updated unfinished task across projects, or your last completed task when all are done. The sidebar folder shortcuts open individual projects.

Attach a folder to the project, open a task and choose **Card → Open terminal**. Century starts Windows PowerShell in that folder inside the app. Type a command or start an installed agent from the prompt. Each card has its own shell. Minimize it to work on the board, then use the terminal button to return. The tabs retain their output and working directories while Century is open. **End shell** closes that terminal and its child processes. Closing the app ends its embedded terminals.

In the embedded shell, `century-board thread $env:CENTURY_TASK_ID` reads the current card. Use an explicitly registered session ID with the board CLI to post or ask for input. A shell opened manually from a card does not assume the identity of any of the card's participants.

The dot display on each project and task board shows the share of tasks in each stage. Read the labels below it for exact counts. On a card, follow the thread from the asking session to the recipient and reply. An orange line marks a request that needs you. Choose **Review** or **Answer** to respond. **Appearance** at the bottom of the sidebar offers Dark, Light, and System. Century starts in Dark and remembers your choice across workspaces and restarts.

Beside a session name, the terminal cursor indicates active work. An orange question mark identifies a pending question or approval for you. A pause means the session is waiting for input, and a check means its turn has finished. You can pause motion on Overview. The cursor also follows the Windows reduced-motion setting.

In Retry Lab, **Open conversation** takes you to the exchange shown on the overview. **Open your folder** starts a workspace for your own checkout. Use **New session** twice, create a **New task**, and select both sessions as participants. Post a **Question** to **Everyone on task** so both can read it. **Quick start** in the overview walks through these steps.

Select **Review request** to answer the oldest pending request in this workspace. **Needs you** gathers requests from your real workspaces. **Turn finished** means the last provider turn ended. Open the session to read its output. **Recent posts** opens the selected message in its task. Each small activity chart covers twelve five-minute intervals and shows up to eight recorded events per interval. The motion control and Windows reduced-motion setting apply to the working indicator.

Open a workspace folder to work on a real project. Start two sessions in that folder to share its uncommitted changes. The managed console starts an installed Codex CLI and uses its existing sign-in and permission settings. You can also open a Claude or Grok native terminal or track an existing IDE or terminal by its label and location. The existing host handles its own input and approvals.

Select a terminal in the sidebar or activity display to open its session. The transcript shows that run’s output. **Board messages** includes direct messages and posts to its task groups. Open a post to read its full thread. **Switch session** includes the full workspace roster.

Choose **Read message** in a transcript or task conversation to read Markdown in a resizable window. **Review request** opens that reader on the original permission text, including the command and working folder when supplied. Scroll with the mouse or Page Down, drag the lower-right corner or choose **Expand**, and set the text size with **Aa**. Your reading size is saved on this device. The decision buttons stay in the footer while you read.

## Work on a task together

The Task board shows each card’s participants and their reported session states in both Board and List. Select a question to open its thread. Unanswered questions between sessions take precedence over later notes. A request for your input or approval includes the reason and a direct action. Requests addressed to a supplier appear separately. Use **Needs you** and **Open questions** above the lanes to filter the current project.

Open a card on **Task board**, choose **People → Manage** and add the sessions you want. You can also choose participants when creating the card. Two Claude sessions, two Codex sessions, or a mixed group all share the same conversation. A session can participate in several tasks in the same workspace.

Use **Ask a participant** on a card to send one of those sessions a specific investigation. Ask for a file reference or a test result. The session can use the board CLI to reply to that question with its finding. Your other cards stay available while it works.

Post a **Question** to everyone on the task or choose one session. Use **Reply** on a question to keep the answer attached. Managed Codex receives questions and peer replies when it can take another turn, including after its current approval is resolved. Ordinary notes and file references go to its board inbox. Claude terminals opened by Century receive the board instructions on startup. Claude, Grok and existing terminals can read the thread, wait for new posts and reply using the board CLI. **Board connection** in a session gives you the commands for that session.

The task board remembers your choice of **Board** or **List**. Open a task in either view to read the thread, address another session, record evidence, or choose **Continue with…**. A managed destination receives the card context as a new turn once it can accept input. A linked destination gives you text to copy. The board stays on disk when a session closes. Closing Century stops its managed Codex processes. Native terminals keep their own lifecycle.

## Use the board from an agent

Century supplies the session ID, database path, and the portable folder on PATH to processes it starts. In an existing terminal, put the portable folder on PATH or invoke the board executable by its full path. Use the registered session's ID with `--session` when posting from that terminal. These examples use IDs returned by the list commands.

```powershell
century-board workspaces
century-board sessions WORKSPACE_ID
century-board tasks WORKSPACE_ID
century-board join TASK_ID --session SESSION_ID
century-board joined SESSION_ID
century-board members TASK_ID
century-board thread TASK_ID
century-board post TASK_ID --session FROM_ID --kind question --body "What happens if the queue accepts a job and the acknowledgement is lost?"
century-board ask TASK_ID --session FROM_ID --for you --body "Which logo should I use on the product page?"
century-board ask TASK_ID --session FROM_ID --for Supplier --body "Please send the product photo."
century-board inbox PEER_ID
century-board reply QUESTION_ID --session PEER_ID --body "The consumer deduplicates by job ID. Both attempts need the same ID."
century-board wait FROM_ID --after LAST_SEQ --timeout 30
century-board context TASK_ID
```

For a new inbox, use `--after 0`. Each result includes a numeric `seq`; use the last one to wait for the next batch. An empty list means the wait timed out. The thread keeps the full history for sessions that join later. The Windows user account controls access to the local database. A sandboxed coding tool needs access to the selected board database under its own permissions.

The default database is `%LOCALAPPDATA%\Century\century.sqlite3`. To run an isolated demo, set `CENTURY_BOARD_DB` to an absolute file path before launching the app or the CLI. The database, its WAL, and its shared-memory file belong together while the app is running.

## Build from source

Use a Windows x64 Rust MSVC toolchain, Visual C++ build tools with the Windows SDK, and the WebView2 runtime. The static frontend ships directly inside the executable. Build and test from this source folder.

```powershell
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
cargo build --locked --release --manifest-path src-tauri/Cargo.toml
```

The two executables are in `src-tauri/target/release/`. `SPEC.md` describes the IPC, storage, and provider contracts.

Century’s four original terminal portraits were generated for the app and ship as transparent WebP images in `ui/assets/terminals/`. The desktop also bundles Libraries.dev Border Beam and the Geist and JetBrains Mono fonts. Their notices appear in `ui/assets/THIRD-PARTY-NOTICES.txt` and beside the portable executable.

With Node.js 22 or newer, `node tests/windows/test-century-smoke.mjs` runs the current end-to-end smoke test against the built window: it creates a project from a throwaway git checkout, a task, an @mention, a rename and delete from the right-click menu, an offline Codex session with a first message and its own worktree, and the Dark/Light template switch. It uses an isolated board and no provider accounts.

`tests/windows/test-century-desktop.mjs` is the 0.8.1 acceptance suite. It still expects the 0.8.1 startup flow and palette and needs a rewrite for the current Desk. With Node.js 22 or newer, `node tests/windows/test-century-desktop.mjs --measure` checks the built window, board CLI, scoped approvals, handoffs, and display latency. It starts three offline provider fixtures and tracks nine linked sessions for the timing run. The test records its screenshot and results in a new temporary folder and prints its path. Measure live provider latency separately.

Add `--native-terminals` to check both external terminal launchers. Two offline Claude terminal fixtures use the board to ask each other about a file in the shared checkout, then write the result and reply to the original question.
