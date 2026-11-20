# Century

Century is a local Windows desktop for working with parallel coding sessions in a shared checkout. It uses a Tauri window, a Rust session controller and a SQLite task board.

## Run the portable app

Keep `Century.exe` and `century-board.exe` in the same folder. Open `Century.exe`. The first workspace, **Retry Lab**, is a sample you can explore without starting an AI provider. Its approval runs a demonstration and adds the example result to the card.

Century opens in Dark on first use. **Appearance** at the bottom of the sidebar offers Dark, Light, and System. System follows your Windows app theme. Century remembers the choice across workspaces and restarts.

The sidebar groups sessions under the selected workspace. The overview shows each session’s state and recent activity. Select a display to open that session. Its twelve columns each cover five minutes. Each dot represents one retained transcript entry, board message sent or received, request arrival, or latest session update. A column displays up to eight dots. The display’s accessible label includes its exact total. **Sample hour** follows the sample’s recorded events. Real workspaces show the past hour.

Select **Review request** to answer the oldest pending request in this workspace. **Needs you** gathers requests from all real workspaces. **Board conversations** opens the task behind a message. Choose **Questions** to see just the questions. The activity display has a pause control and follows the Windows reduced-motion setting.

Open a workspace folder to work on a real project. Start two sessions in that folder to share its uncommitted changes. The managed console starts an installed Codex CLI and uses its existing sign-in and permission settings. You can also open a Claude or Grok native terminal or track an existing IDE or terminal by its label and location. The existing host handles its own input and approvals.

Select a terminal in the sidebar or activity display to open its session. The transcript shows that run’s output. **Board messages** shows recent posts addressed to or from the session across tasks in this workspace. Open a post to read its full thread. **Switch session** includes the full workspace roster.

The task board remembers your choice of **Board** or **List**. Open a task in either view to read the thread, address another session, record evidence, or choose **Continue with…**. A managed destination receives the card context as a new turn once it can accept input. A linked destination gives you text to copy. The board stays on disk when a session closes. Closing Century stops its managed Codex processes. Native terminals keep their own lifecycle.

## Use the board from an agent

Century supplies the session ID, database path, and the portable folder on PATH to processes it starts. In an existing terminal, put the portable folder on PATH or invoke the board executable by its full path. Use the registered session's ID with `--session` when posting from that terminal. These examples use IDs returned by the list commands.

```powershell
century-board workspaces
century-board sessions WORKSPACE_ID
century-board tasks WORKSPACE_ID
century-board thread TASK_ID
century-board post TASK_ID --session FROM_ID --to PEER_ID --kind question --body "Does your consumer deduplicate by job ID?"
century-board inbox PEER_ID
century-board post TASK_ID --session PEER_ID --to FROM_ID --kind result --body "Two attempts with one ID left one queued job."
century-board context TASK_ID
```

Addressed posts are available on the recipient’s next board read. The prototype gives agents a pull-based inbox. The Windows user account controls access to the local database. A session label records authorship within that account. A sandboxed coding tool also needs access to the selected board database under its own permissions.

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

Add `--native-terminals` to check both external terminal launchers with a small Rust console fixture. It confirms each terminal receives interactive input and output handles, the checkout folder, and the board connection.
