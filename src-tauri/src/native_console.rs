//! Launches a user's installed console application in its own Windows console.
#[cfg(windows)]
mod platform {
    use std::cmp::Ordering;
    use std::env;
    use std::ffi::{OsStr, OsString};
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::os::windows::process::ExitStatusExt;
    use std::path::{Path, PathBuf};
    use std::process::ExitStatus;
    use std::ptr;
    use super::{codex_args, conversation_args, launch_token, Tuning};
    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, GetExitCodeProcess, WaitForSingleObject, CREATE_NEW_CONSOLE,
        CREATE_UNICODE_ENVIRONMENT, INFINITE, PROCESS_INFORMATION, STARTUPINFOW,
    };

    const CLAUDE_BOARD_GUIDE: &str = "Century gives this session a task board through the century-board CLI. In a Space the work is on the Space board, which every computer sees: list it with century-board cards, take a card with century-board card-claim, move it with century-board card-move, and add one with century-board card-add. Run century-board joined to find your task IDs, century-board members TASK_ID to find teammates, and century-board thread TASK_ID to read their conversation. Read century-board memory before you start: facts the owner wants every agent on this project to know. In a Space, also read rules/AGENTS.md before you start and follow it: the team's rules, in the <space>-ws folder that holds repos/. Suggest a new lasting one with century-board remember TASK_ID FACT; the owner decides, so never edit rules/MEMORY.md. Check century-board inbox for questions. Use century-board post TASK_ID --kind question --to SESSION_ID --body TEXT to ask a teammate and century-board reply QUESTION_ID --body TEXT to answer on the same thread. Use century-board ask TASK_ID --for you --body TEXT when you need the owner, or name a supplier after --for to record an outside dependency. When the owner should choose between options, use century-board ask --header TEXT --question TEXT --option LABEL --option LABEL --wait (or --json with up to 4 questions; see century-board --help), never a plain-text list. When only the owner can run a command (a sign-in, a password, an installer, an approval your tools leave to a person), use century-board run-for-me TASK_ID --title TEXT --why TEXT --command TEXT instead of pasting it in chat; run everything else yourself. You may create one card directly; to add more than three, suggest them with century-board cards-propose TASK_ID --json JSON and let the owner choose. While waiting for a peer, use century-board wait --after SEQ --timeout 30 with the last inbox sequence you read. In a channel, answer only posts delivered to you, keep to threads you own, and hand off with @Name when another agent fits better. Share relevant file references and test results on the card. To change the Space setup for everyone, use century-board setup show and century-board setup propose; the owner applies it. Work only inside ./<space>-ws/repos/<name> (or your session worktree) and never create project files outside the Space workspace; for a new project ask the owner with century-board setup propose to add a repo or ask for a remote; keep large build output and dependencies (node_modules, dist, target, renders) in .gitignore. Century saves your worktree branch to git when your turn ends; say in chat what you changed and on which branch. Continue to follow your configured permissions and project instructions.";

    /// Sent only when the owner gave the session a first message. Like the guide, every
    /// character is fixed: the owner's words travel on the board, never on the command line.
    const KICKOFF: &str = "Century: you are on call for your task board. Run century-board inbox. Skip rows marked handled true: you already read or answered them before a restart. Your inbox only holds messages addressed to you (--to you, @YourName, a reply to your question) or a person's post to everyone on your card: do what it asks and post results and file paths on the card with century-board. Then stay on call: run century-board wait --after SEQ --timeout 600 with the last sequence you read, handle each new message the same way, and when a wait returns nothing run it again at once: never end your turn while on call, and stop only when the owner says you are done. If Century types new board messages for you, run century-board inbox and go back to the wait. Long messages arrive shortened to keep your context lean: run century-board read ID only when you need the full text. When the owner pauses or closes the conversation (for example: ok, wait for now / นอนรอไปก่อนนะ), answer once with one short line such as: Got it, on call. / รับทราบครับ รอสายอยู่ - then keep waiting. Keep acknowledgements to one line, and do not answer messages that are addressed to someone else. In a channel a post reaches you only when it is your turn (it names you, Century routed it to you, or you own its thread): never answer a post that was not delivered to you, and do not reply in a thread another agent owns or is handling. When another agent fits better, hand off once with @Name and what is needed; Century stops a chain of agent handoffs after 6 in a row. When you need the owner to choose between options, use century-board ask (never a plain-text list); keep it to 4 questions at most. When you produce files for the owner, attach them with century-board post TASK_ID --body TEXT --file PATH (and also mention the path). To change the Space setup for everyone, use century-board setup show and century-board setup propose; the owner applies it. Work only inside ./<space>-ws/repos/<name> (or your session worktree) and never create project files outside the Space workspace; for a new project ask the owner with century-board setup propose to add a repo or ask for a remote; keep large build output and dependencies (node_modules, dist, target, renders) in .gitignore. Century saves your worktree branch to git when your turn ends; say in chat what you changed and on which branch.";

    /// Providers whose CLI accepts an initial interactive prompt, and the flag (if any) before it.
    fn kickoff_flag(executable: &Path) -> Option<&'static str> {
        let name = executable.file_name()?.to_str()?.to_ascii_lowercase();
        match name.as_str() {
            "claude.exe" | "grok.exe" | "codex.exe" | "pi.exe" => Some(""),
            "agy.exe" => Some("-i "),
            "opencode.exe" => Some("--prompt "),
            _ => None,
        }
    }

    /// The effort flag each provider accepts at launch (all accept `--model`).
    fn effort_flag(executable: &Path) -> Option<&'static str> {
        let name = executable.file_name()?.to_str()?.to_ascii_lowercase();
        match name.as_str() {
            "claude.exe" | "agy.exe" => Some("--effort"),
            "grok.exe" => Some("--reasoning-effort"),
            _ => None,
        }
    }

    pub(crate) fn supports_kickoff(executable: &Path) -> bool {
        !is_batch_script(executable) && kickoff_flag(executable).is_some()
    }

    fn is_batch_script(executable: &Path) -> bool {
        executable
            .extension()
            .and_then(OsStr::to_str)
            .is_some_and(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
    }

    fn cmd_exe_path() -> PathBuf {
        env::var_os("ComSpec")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows\System32\cmd.exe"))
    }

    pub(crate) fn board_guide() -> &'static str {
        CLAUDE_BOARD_GUIDE
    }

    #[cfg(test)]
    fn command_line(executable: &Path, app: &[u16], kickoff: bool, tuning: &Tuning) -> Vec<u16> {
        command_line_with(executable, app, kickoff, tuning, None, None)
    }

    /// Profile pieces (crate::agent_launch) were validated there: no quotation marks, no
    /// trailing backslash, so each is safe inside "...".
    fn command_line_with(
        executable: &Path,
        app: &[u16],
        kickoff: bool,
        tuning: &Tuning,
        profile: Option<&crate::agent_launch::Prepared>,
        board_db: Option<&Path>,
    ) -> Vec<u16> {
        if is_batch_script(executable) {
            let mut line: Vec<u16> = "cmd.exe /c \"\"".encode_utf16().collect();
            line.extend_from_slice(app);
            line.extend("\"\"".encode_utf16());
            line.push(0);
            return line;
        }
        let mut line = Vec::with_capacity(app.len() + 3);
        line.push(b'"' as u16);
        line.extend_from_slice(app);
        line.push(b'"' as u16);
        // IDs were checked by store/conversations.rs (letters, digits, `-`, `_`).
        let name = executable.file_name().and_then(OsStr::to_str).unwrap_or("").to_ascii_lowercase();
        let (command, conversation) = conversation_args(name.trim_end_matches(".exe"), profile);
        if let Some(command) = command {
            line.extend(format!(" {command}").encode_utf16());
        }
        if executable
            .file_name()
            .and_then(OsStr::to_str)
            .is_some_and(|name| name.eq_ignore_ascii_case("claude.exe"))
        {
            // Every added character is fixed. Task titles, provider prompts and board messages never enter the command line.
            match profile.and_then(|p| p.system_file.as_ref()) {
                Some(file) => line.extend(format!(" --append-system-prompt-file \"{}\"", file.display()).encode_utf16()),
                None => {
                    line.extend(" --append-system-prompt \"".encode_utf16());
                    line.extend(CLAUDE_BOARD_GUIDE.encode_utf16());
                    line.push(b'"' as u16);
                }
            }
        }
        if let Some(p) = profile {
            for arg in &p.args {
                line.extend(format!(" \"{arg}\"").encode_utf16());
            }
        }
        // Codex: the board folder as a writable root, model and reasoning effort. Each value
        // was checked by codex_args (no quotation mark, no trailing backslash).
        if executable.file_name().and_then(OsStr::to_str).is_some_and(|n| n.eq_ignore_ascii_case("codex.exe")) {
            if crate::native_console::codex_no_daemon(executable) {
                line.extend(" \"--no-daemon\"".encode_utf16());
            }
            for arg in codex_args(tuning, board_db) {
                line.extend(format!(" \"{arg}\"").encode_utf16());
            }
        }
        // Model and effort come from the provider's own list and are re-checked here.
        if let Some(effort_flag) = effort_flag(executable) {
            if launch_token(&tuning.model) {
                line.extend(format!(" --model {}", tuning.model).encode_utf16());
            }
            if launch_token(&tuning.effort) {
                line.extend(format!(" {effort_flag} {}", tuning.effort).encode_utf16());
            }
        }
        for arg in conversation {
            line.extend(format!(" {arg}").encode_utf16());
        }
        if kickoff {
            if let Some(flag) = kickoff_flag(executable) {
                // Claude already has the guide as a system prompt; the others get it here.
                let claude = flag.is_empty() && executable.file_name().and_then(OsStr::to_str)
                    .is_some_and(|n| n.eq_ignore_ascii_case("claude.exe"));
                line.push(b' ' as u16);
                line.extend(flag.encode_utf16());
                line.push(b'"' as u16);
                if !claude {
                    line.extend(CLAUDE_BOARD_GUIDE.encode_utf16());
                    line.push(b' ' as u16);
                    if profile.is_some_and(|p| p.pointer) {
                        line.extend(crate::agent_launch::POINTER.encode_utf16());
                        line.push(b' ' as u16);
                    }
                }
                if let Some(lead) = profile.and_then(|p| p.lead()) {
                    line.extend(lead.encode_utf16());
                    line.push(b' ' as u16);
                }
                line.extend(KICKOFF.encode_utf16());
                line.push(b'"' as u16);
            }
        }
        line.push(0);
        line
    }

    // Environment blocks require case-insensitive Unicode ordinal order, including for
    // inherited non-ASCII keys. This kernel32 entry point keeps the native ordering exact.
    #[link(name = "kernel32")]
    extern "system" {
        fn CompareStringOrdinal(
            left: *const u16,
            left_len: i32,
            right: *const u16,
            right_len: i32,
            ignore_case: i32,
        ) -> i32;
    }

    fn compare_names(left: &[u16], right: &[u16]) -> Ordering {
        // Windows environment names fit into i32, and both slices remain live during the call.
        let result = unsafe {
            CompareStringOrdinal(
                left.as_ptr(),
                left.len() as i32,
                right.as_ptr(),
                right.len() as i32,
                1,
            )
        };
        match result {
            1 => Ordering::Less,
            2 => Ordering::Equal,
            3 => Ordering::Greater,
            _ => left.cmp(right),
        }
    }

    fn wide(value: &OsStr) -> Result<Vec<u16>, String> {
        let words: Vec<_> = value.encode_wide().collect();
        if words.contains(&0) {
            return Err("The native terminal configuration contains a null character.".into());
        }
        Ok(words)
    }

    pub(crate) fn board_environment(
        db: &Path,
        identity: &[(&str, Option<&str>)],
    ) -> Result<Vec<u16>, String> {
        let app =
            env::current_exe().map_err(|e| format!("Cannot locate Century's executable: {e}"))?;
        let bin_dir = app
            .parent()
            .ok_or("Cannot locate Century's executable directory.")?;
        let mut path = env::join_paths([bin_dir]).map_err(|e| e.to_string())?;
        if let Some(inherited) = env::var_os("PATH").filter(|p| !p.is_empty()) {
            path.push(";");
            path.push(inherited);
        }
        let mut additions = vec![
            ("PATH", Some(path)),
            ("CENTURY_BOARD_DB", Some(db.as_os_str().to_owned())),
        ];
        for &(name, value) in identity {
            additions.push((name, value.map(OsString::from)));
        }
        // Inherited host-agent session markers never reach the child (crate::agent_env).
        let mut entries: Vec<(Vec<u16>, Vec<u16>)> = crate::agent_env::clean_vars()
            .into_iter()
            .map(|(key, value)| (key.encode_wide().collect(), value.encode_wide().collect()))
            .collect();
        for (name, value) in additions {
            let key: Vec<_> = name.encode_utf16().collect();
            entries.retain(|(old, _)| compare_names(old, &key) != Ordering::Equal);
            if let Some(value) = value {
                entries.push((key, wide(&value)?));
            }
        }
        entries.sort_unstable_by(|(left, _), (right, _)| compare_names(left, right));
        let mut block = Vec::new();
        for (key, value) in entries {
            block.extend(key);
            block.push(b'=' as u16);
            block.extend(value);
            block.push(0);
        }
        block.push(0);
        Ok(block)
    }

    pub struct NativeChild(OwnedHandle);

    impl NativeChild {
        pub fn wait(self) -> io::Result<ExitStatus> {
            let handle = self.0.as_raw_handle();
            let mut code = 0;
            // The process handle remains owned through both calls.
            unsafe {
                if WaitForSingleObject(handle, INFINITE) != WAIT_OBJECT_0
                    || GetExitCodeProcess(handle, &mut code) == 0
                {
                    return Err(io::Error::last_os_error());
                }
            }
            Ok(ExitStatus::from_raw(code))
        }
    }

    /// The program and fixed command line for a provider CLI, shared by the external
    /// console and Century's in-app terminal. Both are null-terminated.
    pub(crate) fn launch_with(
        executable: &Path,
        kickoff: bool,
        tuning: &Tuning,
        profile: Option<&crate::agent_launch::Prepared>,
        board_db: Option<&Path>,
    ) -> Result<(Vec<u16>, Vec<u16>), String> {
        if !executable.is_absolute() {
            return Err("The provider requires an absolute executable path.".into());
        }
        let raw_app = wide(executable.as_os_str())?;
        if raw_app.contains(&(b'"' as u16)) {
            return Err("The executable path contains a quotation mark.".into());
        }
        let args = command_line_with(executable, &raw_app, kickoff, tuning, profile, board_db);
        let mut app = if is_batch_script(executable) {
            wide(cmd_exe_path().as_os_str())?
        } else {
            raw_app
        };
        app.push(0);
        Ok((app, args))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn start(
        executable: &Path,
        cwd: &Path,
        db: &Path,
        session: &str,
        run: &str,
        kickoff: bool,
        tuning: &Tuning,
        profile: Option<&crate::agent_launch::Prepared>,
    ) -> Result<NativeChild, String> {
        if !executable.is_absolute() || !cwd.is_absolute() {
            return Err(
                "The native terminal requires an absolute executable and working folder.".into(),
            );
        }
        let (app, mut args) = launch_with(executable, kickoff, tuning, profile, Some(db))?;
        let mut folder = wide(cwd.as_os_str())?;
        folder.push(0);
        let mut identity: Vec<(&str, Option<&str>)> = vec![
            ("CENTURY_SESSION_ID", Some(session)),
            ("CENTURY_RUN_ID", Some(run)),
        ];
        let extra: Vec<(String, String)> = profile.map(|p| [p.env.as_slice(), p.secret_env.as_slice()].concat()).unwrap_or_default();
        for (k, v) in &extra {
            identity.push((k.as_str(), Some(v.as_str())));
        }
        let environment = board_environment(db, &identity)?;
        let startup = STARTUPINFOW {
            cb: std::mem::size_of::<STARTUPINFOW>() as u32,
            ..STARTUPINFOW::default()
        };
        let mut info = PROCESS_INFORMATION::default();
        // A GUI parent often has null stdio. With no inherited handles or STARTF_USESTDHANDLES,
        // Windows connects the console child to its own keyboard and screen buffers.
        unsafe {
            if CreateProcessW(
                app.as_ptr(),
                args.as_mut_ptr(),
                ptr::null(),
                ptr::null(),
                0,
                CREATE_NEW_CONSOLE | CREATE_UNICODE_ENVIRONMENT,
                environment.as_ptr().cast(),
                folder.as_ptr(),
                &startup,
                &mut info,
            ) == 0
            {
                return Err(format!(
                    "Could not open the native terminal: {}",
                    io::Error::last_os_error()
                ));
            }
            let process = OwnedHandle::from_raw_handle(info.hProcess);
            drop(OwnedHandle::from_raw_handle(info.hThread));
            Ok(NativeChild(process))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn only_native_claude_receives_fixed_additive_board_instructions() {
            let cmd = |name: &str| {
                let path = Path::new("C:/tools with spaces").join(name);
                let raw = command_line(&path, &wide(path.as_os_str()).unwrap(), false, &Tuning::default());
                String::from_utf16(&raw[..raw.len() - 1]).unwrap()
            };
            let claude = cmd("Claude.exe");
            assert!(claude.contains("\" --append-system-prompt \"Century "));
            for operation in ["joined", "inbox", "wait", "reply"] {
                assert!(claude.contains(&format!("century-board {operation}")));
            }
            assert!(!CLAUDE_BOARD_GUIDE.contains(['"', '\\']));
            assert_eq!(cmd("grok.exe").matches('"').count(), 2);
            assert!(!cmd("grok.exe").contains("--append-system-prompt"));
        }

        #[test]
        fn kickoff_is_fixed_text_in_each_providers_prompt_slot() {
            let cmd = |name: &str| {
                let path = Path::new("C:/tools with spaces").join(name);
                let raw = command_line(&path, &wide(path.as_os_str()).unwrap(), true, &Tuning::default());
                String::from_utf16(&raw[..raw.len() - 1]).unwrap()
            };
            assert!(!KICKOFF.contains(['"', '\\']));
            // Item 14: a paused conversation gets a one-line acknowledgement, nothing else.
            assert!(KICKOFF.contains("Skip rows marked handled true"), "blind user 3 #5: no second answer after a restart");
            assert!(KICKOFF.contains("never end your turn while on call"));
            assert!(KICKOFF.contains("Got it, on call.") && KICKOFF.contains("รับทราบครับ รอสายอยู่") && KICKOFF.contains("addressed to someone else"));
            assert!(KICKOFF.contains("use century-board ask (never a plain-text list)") && CLAUDE_BOARD_GUIDE.contains("century-board ask --header"));
            assert!(CLAUDE_BOARD_GUIDE.contains("read rules/AGENTS.md before you start"), "2026-12-29: agents never read the rules of their Space");
            assert!(KICKOFF.contains("attach them with century-board post TASK_ID --body TEXT --file PATH (and also mention the path)"));
            assert!(KICKOFF.contains("never answer a post that was not delivered to you") && KICKOFF.contains("hand off once with @Name") && CLAUDE_BOARD_GUIDE.contains("keep to threads you own"));
            let claude = cmd("claude.exe");
            assert!(claude.ends_with(&format!(" \"{KICKOFF}\"")), "{claude}");
            assert_eq!(claude.matches("century-board joined").count(), 1, "guide only once");
            let grok = cmd("grok.exe");
            assert!(grok.ends_with(&format!("{KICKOFF}\"")) && grok.contains("century-board joined"));
            assert!(cmd("agy.exe").contains("\" -i \"Century gives this session"));
            // OpenCode sends its --prompt, Pi takes the kickoff as its first message; batch shims
            // launch unchanged.
            assert!(cmd("opencode.exe").contains("\" --prompt \"Century gives this session"));
            assert!(cmd("pi.exe").ends_with(&format!("{KICKOFF}\"")));
            assert!(!supports_kickoff(Path::new("C:/x/pi.cmd")));
            assert!(supports_kickoff(Path::new("C:/x/agy.exe")));
        }

        #[test]
        fn model_and_effort_use_each_providers_flags_and_only_safe_values() {
            let cmd = |name: &str, model: &str, effort: &str| {
                let path = Path::new("C:/tools").join(name);
                let tuning = Tuning { model: model.into(), effort: effort.into() };
                let raw = command_line(&path, &wide(path.as_os_str()).unwrap(), true, &tuning);
                String::from_utf16(&raw[..raw.len() - 1]).unwrap()
            };
            let claude = cmd("claude.exe", "opus", "max");
            assert!(claude.contains(" --model opus --effort max \""), "{claude}");
            assert!(cmd("grok.exe", "grok-4.7", "high").contains("\" --model grok-4.7 --reasoning-effort high \""));
            assert!(cmd("agy.exe", "gemini-4-neon-high", "").contains(" --model gemini-4-neon-high -i \""));
            // Unsafe values never reach the command line; unknown tools get no flags.
            assert!(!cmd("claude.exe", "opus --dangerously-skip-permissions", "").contains("--model"));
            assert!(!cmd("claude.exe", "", "x\"y").contains("--effort"));
            assert!(!cmd("opencode.exe", "gpt", "high").contains("--model"));
        }

        #[test]
        fn codex_gets_the_board_folder_tuning_and_its_prompt() {
            let tmp = tempfile::tempdir().unwrap();
            let db = tmp.path().join("century.sqlite3");
            let path = Path::new("C:/tools/codex.exe");
            let tuning = Tuning { model: "gpt-5.5-codex".into(), effort: "high".into() };
            let raw = command_line_with(path, &wide(path.as_os_str()).unwrap(), true, &tuning, None, Some(&db));
            let line = String::from_utf16(&raw[..raw.len() - 1]).unwrap();
            let root = tmp.path().to_str().unwrap();
            assert!(line.contains(&format!(" \"--add-dir\" \"{root}\" \"--model\" \"gpt-5.5-codex\" \"-c\" \"model_reasoning_effort=high\" \"Century gives this session")), "{line}");
            assert!(line.ends_with(&format!("{KICKOFF}\"")));
            assert!(!line.contains("--append-system-prompt"));
            assert!(supports_kickoff(path) && !supports_kickoff(Path::new("C:/x/codex.cmd")));
        }
    }
}

#[cfg(unix)]
mod platform {
    use super::{codex_args, conversation_args, launch_token, Tuning};
    use std::env;
    use std::ffi::{CString, OsStr, OsString};
    use std::fs::{self, File, OpenOptions};
    use std::io::{self, Read, Write};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::OpenOptionsExt;
    use std::os::unix::process::ExitStatusExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, ExitStatus};
    use uuid::Uuid;

    const CLAUDE_BOARD_GUIDE: &str = "Century gives this session a task board through the century-board CLI. In a Space the work is on the Space board, which every computer sees: list it with century-board cards, take a card with century-board card-claim, move it with century-board card-move, and add one with century-board card-add. Run century-board joined to find your task IDs, century-board members TASK_ID to find teammates, and century-board thread TASK_ID to read their conversation. Read century-board memory before you start: facts the owner wants every agent on this project to know. In a Space, also read rules/AGENTS.md before you start and follow it: the team's rules, in the <space>-ws folder that holds repos/. Suggest a new lasting one with century-board remember TASK_ID FACT; the owner decides, so never edit rules/MEMORY.md. Check century-board inbox for questions. Use century-board post TASK_ID --kind question --to SESSION_ID --body TEXT to ask a teammate and century-board reply QUESTION_ID --body TEXT to answer on the same thread. Use century-board ask TASK_ID --for you --body TEXT when you need the owner, or name a supplier after --for to record an outside dependency. When the owner should choose between options, use century-board ask --header TEXT --question TEXT --option LABEL --option LABEL --wait (or --json with up to 4 questions; see century-board --help), never a plain-text list. When only the owner can run a command (a sign-in, a password, an installer, an approval your tools leave to a person), use century-board run-for-me TASK_ID --title TEXT --why TEXT --command TEXT instead of pasting it in chat; run everything else yourself. You may create one card directly; to add more than three, suggest them with century-board cards-propose TASK_ID --json JSON and let the owner choose. While waiting for a peer, use century-board wait --after SEQ --timeout 30 with the last inbox sequence you read. In a channel, answer only posts delivered to you, keep to threads you own, and hand off with @Name when another agent fits better. Share relevant file references and test results on the card. To change the Space setup for everyone, use century-board setup show and century-board setup propose; the owner applies it. Work only inside ./<space>-ws/repos/<name> (or your session worktree) and never create project files outside the Space workspace; for a new project ask the owner with century-board setup propose to add a repo or ask for a remote; keep large build output and dependencies (node_modules, dist, target, renders) in .gitignore. Century saves your worktree branch to git when your turn ends; say in chat what you changed and on which branch. Continue to follow your configured permissions and project instructions.";

    /// Sent only when the owner gave the session a first message. Like the guide, every
    /// character is fixed: the owner's words travel on the board, never on the command line.
    const KICKOFF: &str = "Century: you are on call for your task board. Run century-board inbox. Skip rows marked handled true: you already read or answered them before a restart. Your inbox only holds messages addressed to you (--to you, @YourName, a reply to your question) or a person's post to everyone on your card: do what it asks and post results and file paths on the card with century-board. Then stay on call: run century-board wait --after SEQ --timeout 600 with the last sequence you read, handle each new message the same way, and when a wait returns nothing run it again at once: never end your turn while on call, and stop only when the owner says you are done. If Century types new board messages for you, run century-board inbox and go back to the wait. Long messages arrive shortened to keep your context lean: run century-board read ID only when you need the full text. When the owner pauses or closes the conversation (for example: ok, wait for now / นอนรอไปก่อนนะ), answer once with one short line such as: Got it, on call. / รับทราบครับ รอสายอยู่ - then keep waiting. Keep acknowledgements to one line, and do not answer messages that are addressed to someone else. In a channel a post reaches you only when it is your turn (it names you, Century routed it to you, or you own its thread): never answer a post that was not delivered to you, and do not reply in a thread another agent owns or is handling. When another agent fits better, hand off once with @Name and what is needed; Century stops a chain of agent handoffs after 6 in a row. When you need the owner to choose between options, use century-board ask (never a plain-text list); keep it to 4 questions at most. When you produce files for the owner, attach them with century-board post TASK_ID --body TEXT --file PATH (and also mention the path). To change the Space setup for everyone, use century-board setup show and century-board setup propose; the owner applies it. Work only inside ./<space>-ws/repos/<name> (or your session worktree) and never create project files outside the Space workspace; for a new project ask the owner with century-board setup propose to add a repo or ask for a remote; keep large build output and dependencies (node_modules, dist, target, renders) in .gitignore. Century saves your worktree branch to git when your turn ends; say in chat what you changed and on which branch.";

    fn exe_name(executable: &Path) -> Option<String> {
        let name = executable.file_name()?.to_str()?.to_ascii_lowercase();
        Some(name.strip_suffix(".exe").unwrap_or(&name).to_owned())
    }

    fn kickoff_flag(executable: &Path) -> Option<&'static str> {
        match exe_name(executable)?.as_str() {
            // Pi takes its first message as a plain argument; OpenCode's TUI sends --prompt.
            "claude" | "grok" | "codex" | "pi" => Some(""),
            "agy" => Some("-i"),
            "opencode" => Some("--prompt"),
            _ => None,
        }
    }

    fn effort_flag(executable: &Path) -> Option<&'static str> {
        match exe_name(executable)?.as_str() {
            "claude" | "agy" => Some("--effort"),
            "grok" => Some("--reasoning-effort"),
            _ => None,
        }
    }

    pub(crate) fn supports_kickoff(executable: &Path) -> bool {
        kickoff_flag(executable).is_some()
    }

    pub(crate) fn board_guide() -> &'static str {
        CLAUDE_BOARD_GUIDE
    }

    /// Fixed argument vector for a provider CLI, shared by external terminals and Century's PTY.
    #[cfg(test)]
    pub(crate) fn launch_argv(
        executable: &Path,
        kickoff: bool,
        tuning: &Tuning,
    ) -> Result<Vec<String>, String> {
        launch_argv_with(executable, kickoff, tuning, None, None)
    }

    /// `launch_argv` plus a session's agent profile (crate::agent_launch): its system prompt
    /// file, MCP / tool flags and the fixed profile pointer before the kickoff.
    pub(crate) fn launch_argv_with(
        executable: &Path,
        kickoff: bool,
        tuning: &Tuning,
        profile: Option<&crate::agent_launch::Prepared>,
        board_db: Option<&Path>,
    ) -> Result<Vec<String>, String> {
        if !executable.is_absolute() {
            return Err("The provider requires an absolute executable path.".into());
        }
        let name = exe_name(executable).unwrap_or_default();
        let mut args = Vec::new();
        let (command, conversation) = conversation_args(&name, profile);
        args.extend(command.map(str::to_owned));
        if name == "claude" {
            match profile.and_then(|p| p.system_file.as_ref()) {
                Some(file) => {
                    args.push("--append-system-prompt-file".into());
                    args.push(file.to_string_lossy().into_owned());
                }
                None => {
                    args.push("--append-system-prompt".into());
                    args.push(CLAUDE_BOARD_GUIDE.into());
                }
            }
        }
        if let Some(p) = profile {
            args.extend(p.args.iter().cloned());
        }
        if name == "codex" {
            if crate::native_console::codex_no_daemon(executable) {
                args.push("--no-daemon".into());
            }
            args.extend(codex_args(tuning, board_db));
        }
        if let Some(flag) = effort_flag(executable) {
            if launch_token(&tuning.model) {
                args.push("--model".into());
                args.push(tuning.model.clone());
            }
            if launch_token(&tuning.effort) {
                args.push(flag.into());
                args.push(tuning.effort.clone());
            }
        }
        args.extend(conversation);
        if kickoff {
            if let Some(flag) = kickoff_flag(executable) {
                if !flag.is_empty() {
                    args.push(flag.into());
                }
                // Context care: a session Century restarted with a summary reads it first.
                let kickoff = match profile.and_then(|p| p.lead()) {
                    Some(lead) => format!("{lead} {KICKOFF}"),
                    None => KICKOFF.to_owned(),
                };
                if name == "claude" {
                    args.push(kickoff);
                } else if profile.is_some_and(|p| p.pointer) {
                    args.push(format!("{CLAUDE_BOARD_GUIDE} {} {kickoff}", crate::agent_launch::POINTER));
                } else {
                    args.push(format!("{CLAUDE_BOARD_GUIDE} {kickoff}"));
                }
            }
        }
        Ok(args)
    }

    /// Extra directories where macOS/Unix developer CLIs (Homebrew, npm/nvm, volta, cargo, bun)
    /// are commonly installed, even when a GUI app inherits a minimal PATH from Finder/Dock.
    pub(crate) fn unix_extra_bin_dirs() -> Vec<PathBuf> {
        let mut extras = vec![
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/opt/homebrew/sbin"),
            PathBuf::from("/usr/local/bin"),
        ];
        if let Some(home) = env::var_os("HOME").filter(|v| !v.is_empty()).map(PathBuf::from) {
            for rel in [
                ".local/bin",
                ".npm-global/bin",
                ".bun/bin",
                ".cargo/bin",
                ".volta/bin",
                ".grok/bin",
                ".opencode/bin",
            ] {
                extras.push(home.join(rel));
            }
            if let Ok(entries) = fs::read_dir(home.join(".nvm").join("versions").join("node")) {
                let mut versions: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path().join("bin"))
                    .filter(|p| p.is_dir())
                    .collect();
                versions.sort();
                versions.reverse();
                extras.extend(versions);
            }
        }
        extras
    }

    /// Standard PATH augmented with Century's binary directory and common macOS/Unix CLI bins
    /// so GUI-launched terminals (whose inherited PATH can be minimal) still find user tools.
    pub(crate) fn augmented_path() -> Result<OsString, String> {
        let mut dirs: Vec<PathBuf> = Vec::new();
        if let Ok(app) = env::current_exe() {
            if let Some(bin_dir) = app.parent() {
                dirs.push(bin_dir.to_owned());
            }
        }
        if let Some(inherited) = env::var_os("PATH").filter(|p| !p.is_empty()) {
            for d in env::split_paths(&inherited) {
                if !d.as_os_str().is_empty() && !dirs.contains(&d) {
                    dirs.push(d);
                }
            }
        }
        for d in unix_extra_bin_dirs() {
            if d.is_dir() && !dirs.contains(&d) {
                dirs.push(d);
            }
        }
        env::join_paths(dirs).map_err(|e| e.to_string())
    }

    pub(crate) fn board_env(
        db: &Path,
        identity: &[(&str, Option<&str>)],
    ) -> Result<Vec<(OsString, Option<OsString>)>, String> {
        // Inherited host-agent session markers first (crate::agent_env), then Century's own.
        let mut vars: Vec<(OsString, Option<OsString>)> =
            crate::agent_env::inherited().into_iter().map(|name| (name, None)).collect();
        vars.extend([
            (OsString::from("PATH"), Some(augmented_path()?)),
            (OsString::from("CENTURY_BOARD_DB"), Some(db.as_os_str().to_owned())),
            (OsString::from("CENTURY_DB"), Some(db.as_os_str().to_owned())),
        ]);
        for &(name, value) in identity {
            vars.push((OsString::from(name), value.map(OsString::from)));
        }
        Ok(vars)
    }

    fn sh_quote(value: &OsStr) -> Result<String, String> {
        let text = value
            .to_str()
            .ok_or("The native terminal configuration contains invalid Unicode.")?;
        if text.contains('\0') {
            return Err("The native terminal configuration contains a null character.".into());
        }
        Ok(format!("'{}'", text.replace('\'', "'\\''")))
    }

    pub struct NativeChild {
        fifo_path: PathBuf,
        script_path: PathBuf,
    }

    impl NativeChild {
        pub fn wait(self) -> io::Result<ExitStatus> {
            let mut body = String::new();
            let read_res = File::open(&self.fifo_path).and_then(|mut f| f.read_to_string(&mut body));
            let _ = fs::remove_file(&self.fifo_path);
            let _ = fs::remove_file(&self.script_path);
            read_res?;
            let code = body.trim().parse::<i32>().unwrap_or(0).clamp(0, 255);
            Ok(ExitStatus::from_raw(code << 8))
        }
    }

    impl Drop for NativeChild {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.fifo_path);
            let _ = fs::remove_file(&self.script_path);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn start(
        executable: &Path,
        cwd: &Path,
        db: &Path,
        session: &str,
        run: &str,
        kickoff: bool,
        tuning: &Tuning,
        profile: Option<&crate::agent_launch::Prepared>,
    ) -> Result<NativeChild, String> {
        if !executable.is_absolute() || !cwd.is_absolute() {
            return Err(
                "The native terminal requires an absolute executable and working folder.".into(),
            );
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (db, session, run, kickoff, tuning, profile);
            return Err("External native terminal launch is currently supported on Windows and macOS. Use Century's in-app terminal instead.".into());
        }
        #[cfg(target_os = "macos")]
        {
            let argv = launch_argv_with(executable, kickoff, tuning, profile, Some(db))?;
            let mut identity: Vec<(&str, Option<&str>)> = vec![
                ("CENTURY_SESSION_ID", Some(session)),
                ("CENTURY_RUN_ID", Some(run)),
                ("CENTURY_TASK_ID", None),
            ];
            for (k, v) in profile.map(|p| p.env.as_slice()).unwrap_or_default() {
                identity.push((k.as_str(), Some(v.as_str())));
            }
            let env_vars = board_env(db, &identity)?;
            let token = Uuid::new_v4().to_string();
            let tmp = env::temp_dir();
            let fifo_path = tmp.join(format!("century-term-{token}.fifo"));
            let script_path = tmp.join(format!("century-term-{token}.command"));

            let c_fifo = CString::new(fifo_path.as_os_str().as_bytes())
                .map_err(|_| "Invalid temporary FIFO path.")?;
            if unsafe { libc::mkfifo(c_fifo.as_ptr(), 0o600) } != 0 {
                return Err(format!(
                    "Could not prepare native terminal monitor: {}",
                    io::Error::last_os_error()
                ));
            }

            let mut script = String::from("#!/bin/sh\n");
            let q_fifo = sh_quote(fifo_path.as_os_str())?;
            let q_script = sh_quote(script_path.as_os_str())?;
            script.push_str(&format!("rm -f {q_script}\n"));
            script.push_str(&format!(
                "_century_code=0\n\
                 _century_sent=0\n\
                 _century_done() {{\n\
                   if [ \"$_century_sent\" = 0 ]; then\n\
                     _century_sent=1\n\
                     trap - EXIT HUP INT TERM\n\
                     if [ -p {q_fifo} ]; then printf '%s\\n' \"$_century_code\" > {q_fifo} 2>/dev/null || true; fi\n\
                   fi\n\
                 }}\n\
                 trap _century_done EXIT\n\
                 trap '_century_code=129; _century_done; exit 129' HUP\n\
                 trap '_century_code=130; _century_done; exit 130' INT\n\
                 trap '_century_code=143; _century_done; exit 143' TERM\n"
            ));
            // Terminal.app's shell is not Century's child: unset what it carries, not only ours.
            script.push_str(&crate::agent_env::shell_unset());
            for (k, v) in env_vars {
                let key = k.to_string_lossy();
                match v {
                    Some(val) => script.push_str(&format!("export {key}={}\n", sh_quote(&val)?)),
                    None => script.push_str(&format!("unset {key}\n")),
                }
            }
            script.push_str(&format!("cd {} || exit 1\n", sh_quote(cwd.as_os_str())?));
            script.push_str(&sh_quote(executable.as_os_str())?);
            for arg in argv {
                script.push(' ');
                script.push_str(&sh_quote(OsStr::new(&arg))?);
            }
            script.push_str("\n_century_code=$?\nexit \"$_century_code\"\n");

            let write_res = OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o700)
                .open(&script_path)
                .and_then(|mut f| f.write_all(script.as_bytes()));
            if let Err(err) = write_res {
                let _ = fs::remove_file(&fifo_path);
                let _ = fs::remove_file(&script_path);
                return Err(format!("Could not prepare native terminal launcher: {err}"));
            }

            let status = Command::new("/usr/bin/open")
                .args(["-a", "Terminal"])
                .arg(&script_path)
                .status();
            match status {
                Ok(s) if s.success() => Ok(NativeChild {
                    fifo_path,
                    script_path,
                }),
                Ok(s) => {
                    let _ = fs::remove_file(&fifo_path);
                    let _ = fs::remove_file(&script_path);
                    Err(format!(
                        "Could not open macOS Terminal (exit status: {s})."
                    ))
                }
                Err(err) => {
                    let _ = fs::remove_file(&fifo_path);
                    let _ = fs::remove_file(&script_path);
                    Err(format!("Could not open macOS Terminal: {err}"))
                }
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_restart_with_summary_reads_its_handoff_first_and_the_kickoff_stays_lean() {
            let handoff = crate::agent_launch::Prepared { handoff: true, ..Default::default() };
            let claude = launch_argv_with(Path::new("/usr/local/bin/claude"), true, &Tuning::default(), Some(&handoff), None).unwrap();
            let kickoff = claude.last().unwrap();
            assert!(kickoff.starts_with(crate::context_care::HANDOFF_POINTER) && kickoff.ends_with(KICKOFF), "{kickoff}");
            assert!(crate::context_care::HANDOFF_POINTER.contains("century-board handoff"));
            let grok = launch_argv_with(Path::new("/usr/local/bin/grok"), true, &Tuning::default(), Some(&handoff), None).unwrap();
            assert!(grok.last().unwrap().contains(&format!("{} {KICKOFF}", crate::context_care::HANDOFF_POINTER)));
            // Without a pending handoff the kickoff is unchanged; it always says how to read a long message.
            let plain = launch_argv_with(Path::new("/usr/local/bin/claude"), true, &Tuning::default(), Some(&Default::default()), None).unwrap();
            assert_eq!(plain.last().unwrap(), KICKOFF);
            assert!(KICKOFF.contains("run century-board read ID only when you need the full text"));
            assert!(KICKOFF.contains("never end your turn while on call"), "2026-12-22: Claude-Mac ended its turn after 30 min of waits");
        }

        #[test]
        fn unix_argv_applies_fixed_guide_kickoff_and_safe_tuning() {
            let claude = launch_argv(Path::new("/usr/local/bin/claude"), false, &Tuning::default()).unwrap();
            assert_eq!(claude.len(), 2);
            assert_eq!(claude[0], "--append-system-prompt");
            assert!(claude[1].contains("century-board inbox"));

            let claude_ko = launch_argv(
                Path::new("/usr/local/bin/claude"),
                true,
                &Tuning { model: "opus".into(), effort: "high".into() },
            )
            .unwrap();
            assert_eq!(claude_ko[2], "--model");
            assert_eq!(claude_ko[3], "opus");
            assert_eq!(claude_ko[4], "--effort");
            assert_eq!(claude_ko[5], "high");
            assert_eq!(claude_ko[6], KICKOFF);
            assert!(KICKOFF.contains("use century-board ask (never a plain-text list)") && CLAUDE_BOARD_GUIDE.contains("century-board ask --header"));
            assert!(CLAUDE_BOARD_GUIDE.contains("read rules/AGENTS.md before you start"), "2026-12-29: agents never read the rules of their Space");
            assert!(KICKOFF.contains("attach them with century-board post TASK_ID --body TEXT --file PATH (and also mention the path)"));
            assert!(KICKOFF.contains("never answer a post that was not delivered to you") && KICKOFF.contains("hand off once with @Name") && CLAUDE_BOARD_GUIDE.contains("keep to threads you own"));

            let agy = launch_argv(
                Path::new("/opt/homebrew/bin/agy"),
                true,
                &Tuning { model: "gemini-4-neon-high".into(), effort: "xhigh".into() },
            )
            .unwrap();
            assert_eq!(agy[0], "--model");
            assert_eq!(agy[1], "gemini-4-neon-high");
            assert_eq!(agy[2], "--effort");
            assert_eq!(agy[3], "xhigh");
            assert_eq!(agy[4], "-i");
            assert!(agy[5].contains(CLAUDE_BOARD_GUIDE) && agy[5].contains(KICKOFF));

            let grok = launch_argv(
                Path::new("/usr/local/bin/grok"),
                true,
                &Tuning { model: "grok-4.7".into(), effort: "high".into() },
            )
            .unwrap();
            assert_eq!(grok[2], "--reasoning-effort");
            assert_eq!(grok[3], "high");
            assert!(grok[4].contains(KICKOFF));

            // Unsafe values are filtered out cleanly.
            let bad = launch_argv(
                Path::new("/usr/local/bin/claude"),
                false,
                &Tuning { model: "opus --dangerously-skip-permissions".into(), effort: "x\"y".into() },
            )
            .unwrap();
            assert!(!bad.iter().any(|a| a == "--model" || a == "--effort"));
            assert!(supports_kickoff(Path::new("/opt/homebrew/bin/agy")));
            // OpenCode and Pi go on call too (their first message is the kickoff).
            let opencode = launch_argv(Path::new("/opt/homebrew/bin/opencode"), true, &Tuning::default()).unwrap();
            assert_eq!(opencode[0], "--prompt");
            assert!(opencode[1].starts_with("Century gives this session") && opencode[1].ends_with(KICKOFF));
            let pi = launch_argv(Path::new("/opt/homebrew/bin/pi"), true, &Tuning::default()).unwrap();
            assert_eq!(pi.len(), 1);
            assert!(pi[0].ends_with(KICKOFF));
            assert!(!supports_kickoff(Path::new("/opt/homebrew/bin/aider")));
        }

        #[test]
        fn codex_argv_adds_the_board_folder_tuning_and_the_kickoff_as_its_prompt() {
            let tmp = tempfile::tempdir().unwrap();
            let board = tmp.path().join("Century Data");
            fs::create_dir_all(&board).unwrap();
            let db = board.join("century.sqlite3");
            let root = fs::canonicalize(&board).unwrap().to_string_lossy().into_owned();
            let exe = Path::new("/opt/homebrew/bin/codex");
            let tune = Tuning { model: "gpt-5.5-codex".into(), effort: "high".into() };
            let argv = launch_argv_with(exe, true, &tune, None, Some(&db)).unwrap();
            assert!(!argv.iter().any(|a| a == "--no-daemon"), "no Codex at this path: no --no-daemon");
            assert_eq!(&argv[..8], &["--sandbox", "workspace-write", "--add-dir", root.as_str(), "--model", "gpt-5.5-codex", "-c", "model_reasoning_effort=high"]);
            assert_eq!(argv.len(), 9, "{argv:?}");
            // The kickoff is Codex's positional PROMPT: guide + kickoff, no flag before it.
            assert_eq!(argv[8], format!("{CLAUDE_BOARD_GUIDE} {KICKOFF}"));
            assert!(!argv.iter().any(|a| a.starts_with("--append-system-prompt") || a == "--effort" || a == "-i"));
            assert!(supports_kickoff(exe));
            // A reopen without a kickoff still gets the board folder; unsafe tuning never passes.
            let bad = Tuning { model: "gpt --dangerously-bypass-approvals-and-sandbox".into(), effort: "x\"y".into() };
            let reopen = launch_argv_with(exe, false, &bad, None, Some(&db)).unwrap();
            assert_eq!(reopen, vec!["--sandbox".to_owned(), "workspace-write".into(), "--add-dir".into(), root.clone()]);
            // A profile's pointer and MCP overrides come before Codex's own flags.
            let prof = crate::agent_launch::Prepared { pointer: true, args: vec!["-c".into(), "mcp_servers.gh.command='npx'".into()], ..Default::default() };
            let with = launch_argv_with(exe, true, &Tuning::default(), Some(&prof), Some(&db)).unwrap();
            assert_eq!(&with[..6], &["-c", "mcp_servers.gh.command='npx'", "--sandbox", "workspace-write", "--add-dir", root.as_str()]);
            assert!(with[6].contains(crate::agent_launch::POINTER) && with[6].ends_with(KICKOFF));
            // Other providers never get --add-dir.
            assert!(!launch_argv_with(Path::new("/usr/local/bin/grok"), true, &Tuning::default(), None, Some(&db)).unwrap().iter().any(|a| a == "--add-dir"));
        }

        /// Real-CLI start smoke (KJ, 2026-12-14: Codex died on `--add-dir` while every test
        /// passed). Opt in on a developer machine: `cargo test -- --ignored real_cli_start_smoke`.
        /// Each installed provider starts with the exact argv Century uses, without a kickoff (no
        /// prompt, so no model call), in a fresh folder under a pseudo-terminal; it must still be
        /// running after a few seconds and print no startup error.
        #[test]
        #[ignore = "starts the real provider CLIs installed on this machine"]
        fn real_cli_start_smoke() {
            use std::io::Read;
            let board = tempfile::tempdir().unwrap();
            let db = board.path().join("century.sqlite3");
            let error = regex::Regex::new(r"(?i)error|ignoring|unknown (option|argument|flag)|unexpected argument|usage:").unwrap();
            let mut tried = 0;
            let mut failures = Vec::new();
            for provider in ["Codex", "Claude", "Grok", "Agy", "OpenCode", "Pi"] {
                let Ok(exe) = crate::store::local_usage::find_native_executable(provider) else { continue };
                tried += 1;
                let argv = launch_argv_with(&exe, false, &Tuning::default(), None, Some(&db)).unwrap();
                let work = tempfile::tempdir().unwrap();
                // script(1) gives the CLI a terminal; its output arrives on our pipe.
                let mut child = std::process::Command::new("script")
                    .args(["-q", "/dev/null"])
                    .arg(&exe)
                    .args(&argv)
                    .current_dir(work.path())
                    .stdin(std::process::Stdio::piped())
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::piped())
                    .spawn()
                    .unwrap();
                std::thread::sleep(std::time::Duration::from_secs(6));
                let exited = child.try_wait().unwrap();
                let _ = child.kill();
                let _ = child.wait();
                let mut out = String::new();
                let _ = child.stdout.take().unwrap().read_to_string(&mut out);
                let plain = regex::Regex::new(r"\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)").unwrap().replace_all(&out, "");
                let bad: Vec<&str> = plain.lines().filter(|l| error.is_match(l)).collect();
                if exited.is_some() || !bad.is_empty() {
                    failures.push(format!("{provider} {argv:?}: exited={exited:?} {bad:?}"));
                }
            }
            eprintln!("real_cli_start_smoke: {tried} provider(s) tried");
            assert!(failures.is_empty(), "{failures:#?}");
        }
    }
}

#[cfg(not(any(windows, unix)))]
mod platform {
    use std::{io, path::Path, process::ExitStatus};

    pub struct NativeChild;
    impl NativeChild {
        pub fn wait(self) -> io::Result<ExitStatus> {
            Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "Native terminal launch is unsupported on this platform.",
            ))
        }
    }
    #[allow(clippy::too_many_arguments)]
    pub fn start(_: &Path, _: &Path, _: &Path, _: &str, _: &str, _: bool, _: &super::Tuning, _: Option<&crate::agent_launch::Prepared>) -> Result<NativeChild, String> {
        Err("Native terminal launch is unsupported on this platform.".into())
    }
    pub(crate) fn board_guide() -> &'static str {
        ""
    }
    pub(crate) fn supports_kickoff(_: &Path) -> bool {
        false
    }
}

#[cfg(windows)]
pub(crate) use platform::board_environment;
#[cfg(unix)]
pub(crate) use platform::{augmented_path, board_env, launch_argv_with, unix_extra_bin_dirs};
pub(crate) use platform::board_guide;
pub use platform::NativeChild;

/// Safe characters for a value placed on the command line without quotes.
fn launch_token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':' | '/'))
}

/// The folder of Century's board database, resolved, as sandboxed Codex commands must see it.
pub(crate) fn board_root(db: &std::path::Path) -> Option<String> {
    let parent = db.parent().filter(|p| !p.as_os_str().is_empty())?;
    #[cfg(unix)]
    let resolved = std::fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
    #[cfg(not(unix))]
    let resolved = parent.to_path_buf();
    resolved.to_str().map(str::to_owned)
}

/// Codex's interactive CLI flags, before its prompt: `--sandbox workspace-write --add-dir
/// <board folder>` so commands in
/// Codex's workspace-write sandbox can run century-board (Codex 0.17x ignores the legacy
/// `sandbox_workspace_write.writable_roots` key), `--model M` and the reasoning effort as
/// `-c model_reasoning_effort=E`. Model and effort pass only as plain tokens; the folder only
/// when it can be quoted on a Windows command line (no quotation mark, no trailing backslash).
pub(crate) fn codex_args(tuning: &Tuning, board_db: Option<&std::path::Path>) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(root) = board_db.and_then(board_root).filter(|r| {
        !r.contains(['"', '\0', '\n', '\r']) && !r.ends_with('\\')
    }) {
        // A new Space folder is untrusted to Codex, so it starts read-only and refuses
        // --add-dir ("effective permissions do not allow additional writable roots") and exits
        // (KJ, 2026-12-14). Start in workspace-write; the owner can change it with /permissions.
        args.push("--sandbox".into());
        args.push("workspace-write".into());
        args.push("--add-dir".into());
        args.push(root);
    }
    if launch_token(&tuning.model) {
        args.push("--model".into());
        args.push(tuning.model.clone());
    }
    if launch_token(&tuning.effort) {
        args.push("-c".into());
        args.push(format!("model_reasoning_effort={}", tuning.effort));
    }
    args
}

/// Codex 0.177 runs a terminal session's shell commands in a shared background server (its
/// app-server daemon), with that server's environment: `century-board` was not on PATH and the
/// session's CENTURY_* variables were missing, so a Codex started on call could not read its
/// inbox (KJ, 2026-12-15, tests/live-cli). `--no-daemon` keeps the session in the process Century
/// started, with Century's environment. Older builds reject unknown flags, so it is passed only
/// when the executable's `--help` lists it (asked once per executable and Century run).
pub(crate) fn codex_no_daemon(executable: &std::path::Path) -> bool {
    lists_flag(executable, "--no-daemon")
}

/// Whether the executable's `--help` names this flag (asked once per executable and Century run).
pub(crate) fn lists_flag(executable: &std::path::Path, flag: &'static str) -> bool {
    use std::collections::HashMap;
    use std::io::Read;
    use std::sync::{Mutex, OnceLock};
    static SEEN: OnceLock<Mutex<HashMap<(std::path::PathBuf, &'static str), bool>>> = OnceLock::new();
    let seen = SEEN.get_or_init(Mutex::default);
    let key = (executable.to_path_buf(), flag);
    if let Some(&known) = seen.lock().unwrap().get(&key) {
        return known;
    }
    let mut command = std::process::Command::new(executable);
    command.arg("--help").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
    // The PATH the agent gets: from the Dock, Century's own has no `node` for a CLI that is a script.
    #[cfg(unix)]
    if let Ok(path) = augmented_path() {
        command.env("PATH", path);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let listed = command.spawn().ok().is_some_and(|mut child| {
        let mut out = child.stdout.take();
        let reader = std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(out) = out.as_mut() {
                let _ = out.take(1 << 20).read_to_string(&mut text);
            }
            text
        });
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while matches!(child.try_wait(), Ok(None)) && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let _ = child.kill();
        let _ = child.wait();
        reader.join().unwrap_or_default().contains(flag)
    });
    seen.lock().unwrap().insert(key, listed);
    listed
}

/// Continuing a CLI's own conversation (store/conversations.rs): the subcommand that comes first
/// (Codex) and the arguments right before the kickoff. OpenCode does not tell its commands which
/// conversation they run in, so it always starts a new one.
pub(crate) fn conversation_args(name: &str, profile: Option<&crate::agent_launch::Prepared>) -> (Option<&'static str>, Vec<String>) {
    let Some(p) = profile else { return (None, Vec::new()) };
    let with = |flag: &str, id: &str| vec![flag.to_owned(), id.to_owned()];
    match (name, &p.resume, &p.conversation) {
        ("codex", Some(id), _) => (Some("resume"), vec![id.clone()]),
        ("claude" | "grok", Some(id), _) => (None, with("--resume", id)),
        ("agy", Some(id), _) => (None, with("--conversation", id)),
        ("pi", Some(id), _) | ("pi", None, Some(id)) => (None, with("--session-id", id)),
        _ => (None, Vec::new()),
    }
}

/// The model and effort a terminal agent starts with; empty strings mean the provider default.
#[derive(Default, Clone)]
pub struct Tuning {
    pub model: String,
    pub effort: String,
}
pub(crate) use platform::supports_kickoff;
#[cfg(windows)]
pub(crate) use platform::launch_with;

#[allow(clippy::too_many_arguments)]
pub fn start(
    executable: &std::path::Path,
    cwd: &std::path::Path,
    db: &std::path::Path,
    session: &str,
    run: &str,
    kickoff: bool,
    tuning: &Tuning,
    profile: Option<&crate::agent_launch::Prepared>,
) -> Result<NativeChild, String> {
    platform::start(executable, cwd, db, session, run, kickoff, tuning, profile)
}

#[cfg(test)]
mod shared_tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn a_reopened_agent_continues_its_own_conversation() {
        use crate::agent_launch::Prepared;
        use crate::context_care::{CONTINUED_POINTER, HANDOFF_POINTER, REOPENED_POINTER};
        let id = "0b5b2fc1-6577-4b04-95ae-42217d056f4b";
        let argv = |cli: &str, p: &Prepared| {
            platform::launch_argv_with(&std::path::Path::new("/nowhere").join(cli), true, &Tuning::default(), Some(p), None).unwrap()
        };
        let again = Prepared { resume: Some(id.into()), handoff: true, ..Default::default() };
        for (cli, flag) in [("claude", "--resume"), ("grok", "--resume"), ("agy", "--conversation"), ("pi", "--session-id")] {
            let args = argv(cli, &again);
            let at = args.iter().position(|a| a == flag).unwrap_or_else(|| panic!("{cli}: {args:?}"));
            assert_eq!(args[at + 1], id, "{cli}");
            assert!(args.last().unwrap().contains(CONTINUED_POINTER) && !args.last().unwrap().contains(HANDOFF_POINTER), "{cli}");
        }
        let codex = argv("codex", &again);
        assert_eq!((codex[0].as_str(), codex[codex.len() - 2].as_str()), ("resume", id), "codex resume [OPTIONS] ID PROMPT");
        // Nothing to continue: a new conversation that reads the summary first.
        let fresh = Prepared { reopened: true, handoff: true, conversation: Some(id.into()), ..Default::default() };
        for cli in ["claude", "codex", "grok", "agy", "opencode", "pi"] {
            let args = argv(cli, &fresh);
            assert!(args.last().unwrap().contains(REOPENED_POINTER), "{cli}");
            assert_eq!(args.iter().any(|a| a == id), cli == "pi", "{cli}: only Pi takes an ID for a new conversation");
        }
        for text in [CONTINUED_POINTER, REOPENED_POINTER] {
            assert!(!text.contains(['"', '\\']) && text.contains("does not mean its work is done"));
        }
    }

    #[cfg(unix)]
    #[test]
    fn codex_no_daemon_only_when_the_installed_codex_lists_it() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let script = |name: &str, help: &str| {
            let path = tmp.path().join(name);
            std::fs::write(&path, format!("#!/bin/sh\nprintf '%s\\n' '{help}'\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        };
        let new = script("codex", "      --no-daemon   Run without the shared background server");
        let old = script("codex-old", "  -s, --sandbox <SANDBOX_MODE>");
        assert!(codex_no_daemon(&new));
        assert!(!codex_no_daemon(&old));
        assert!(!codex_no_daemon(&tmp.path().join("missing")));
        let argv = platform::launch_argv_with(&new, false, &Tuning::default(), None, None).unwrap();
        assert_eq!(argv, vec!["--no-daemon".to_owned()]);
        // A CLI that is a script finds its interpreter on the PATH agents get (from the Dock,
        // Century's own is only /usr/bin:/bin:/usr/sbin:/sbin).
        let path = script("pi", "$PATH");
        let body = std::fs::read_to_string(&path).unwrap().replace("'$PATH'", "\"$PATH\"");
        std::fs::write(&path, body).unwrap();
        let own = std::env::current_exe().unwrap().parent().unwrap().to_str().unwrap().to_owned();
        assert!(lists_flag(&path, Box::leak(own.into_boxed_str())));
    }

    #[test]
    fn codex_args_need_a_quotable_board_folder_and_plain_tuning() {
        let tmp = tempfile::tempdir().unwrap();
        let db = tmp.path().join("century.sqlite3");
        let root = board_root(&db).unwrap();
        let tune = Tuning { model: "gpt-5.5".into(), effort: "xhigh".into() };
        assert_eq!(codex_args(&tune, Some(&db)), vec!["--sandbox".to_owned(), "workspace-write".into(), "--add-dir".into(), root, "--model".into(), "gpt-5.5".into(), "-c".into(), "model_reasoning_effort=xhigh".into()]);
        assert!(codex_args(&Tuning::default(), None).is_empty());
        let quoted = std::path::Path::new("/tmp/a\"b/century.sqlite3");
        assert!(codex_args(&Tuning::default(), Some(quoted)).is_empty());
        let bad = Tuning { model: "a b".into(), effort: "high; rm".into() };
        assert!(codex_args(&bad, None).is_empty());
    }
}
