# Century

Century is a local Windows command center for projects, tasks, and parallel coding sessions. It uses a Tauri window, a Rust session controller and a SQLite task board.

## Run the portable app

Keep `Century.exe` and `century-board.exe` in the same folder. Open `Century.exe` to see **Projects**. Create a project and choose its board stages, or open an existing project folder. You can capture an idea before choosing where it belongs, then move it to a project's first stage. **Retry Lab** is an optional example you can explore without starting an AI provider. Its approval runs a demonstration and adds the example result to the sample card.

The Projects view brings work from real projects together. Open a project to read its board or a session to see its activity. An input request names the project, task and requesting session. Your answer is saved as a reply to that question on its original card. Questions for a supplier or another outside party stay visible while you wait. Review a provider approval to allow or decline that particular run's request.

### Open a terminal on a card

Attach a folder to the project, open a task, and choose **Open terminal**. Century starts Windows PowerShell in that folder inside the app. Type a command or start an installed agent from the prompt. Each card has its own shell. Minimize it to work on the board, then use the terminal button to return. The tabs retain their output and working directories while Century is open. **End shell** closes that terminal and its child processes. Closing the app ends its embedded terminals.

In the embedded shell, `century-board thread $env:CENTURY_TASK_ID` reads the current card. Use an explicitly registered session ID with the board CLI to post or ask for input. A shell opened manually from a card does not assume the identity of any of the card's participants.

Century opens in Dark on first use. **Appearance** at the bottom of the sidebar offers Dark, Light, and System. System follows your Windows app theme. Century remembers the choice across workspaces and restarts.

In Retry Lab, **Open conversation** takes you to the exchange shown on the overview. **Open your folder** starts a workspace for your own checkout. Use **New session** twice, create a **New task**, and select both sessions as participants. Post a **Question** to **Everyone on task** so both can read it. **Quick start** in the overview walks through these steps.

Select **Review request** to answer the oldest pending request in this workspace. **Needs you** gathers requests from your real workspaces. **Turn finished** means the last provider turn ended. Open the session to read its output. **Recent posts** opens the selected message in its task. Each small activity chart covers twelve five-minute intervals and shows up to eight recorded events per interval. The motion control and Windows reduced-motion setting apply to the working indicator.

Open a workspace folder to work on a real project. Start two sessions in that folder to share its uncommitted changes. The managed console starts an installed Codex CLI and uses its existing sign-in and permission settings. You can also open a Claude or Grok native terminal or track an existing IDE or terminal by its label and location. The existing host handles its own input and approvals.

Select a terminal in the sidebar or activity display to open its session. The transcript shows that run’s output. **Board messages** includes direct messages and posts to its task groups. Open a post to read its full thread. **Switch session** includes the full workspace roster.

## Work on a task together

Open a card on **Task board** and add the sessions you want under **Participants**. You can also choose participants when creating the card. Two Claude sessions, two Codex sessions, or a mixed group all share the same conversation. A session can participate in several tasks in the same workspace.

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

With Node.js 22 or newer, `node tests/windows/test-century-desktop.mjs --measure` checks the built window, board CLI, scoped approvals, handoffs, and display latency. It starts three offline provider fixtures and tracks nine linked sessions for the timing run. The test records its screenshot and results in a new temporary folder and prints its path. Measure live provider latency separately.

Add `--native-terminals` to check both external terminal launchers. Two offline Claude terminal fixtures use the board to ask each other about a file in the shared checkout, then write the result and reply to the original question.
