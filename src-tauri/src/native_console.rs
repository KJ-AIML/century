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
    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, GetExitCodeProcess, WaitForSingleObject, CREATE_NEW_CONSOLE,
        CREATE_UNICODE_ENVIRONMENT, INFINITE, PROCESS_INFORMATION, STARTUPINFOW,
    };

    const CLAUDE_BOARD_GUIDE: &str = "Century gives this session a local task board through the century-board CLI. Run century-board joined to find your task IDs, century-board members TASK_ID to find teammates, and century-board thread TASK_ID to read their conversation. Check century-board inbox for questions. Use century-board post TASK_ID --kind question --to SESSION_ID --body TEXT to ask a teammate and century-board reply QUESTION_ID --body TEXT to answer on the same thread. Use century-board ask TASK_ID --for you --body TEXT when you need the owner, or name a supplier after --for to record an outside dependency. While waiting for a peer, use century-board wait --after SEQ --timeout 30 with the last inbox sequence you read. Share relevant file references and test results on the card. Continue to follow your configured permissions and project instructions.";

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

    fn command_line(executable: &Path, app: &[u16]) -> Vec<u16> {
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
        if executable
            .file_name()
            .and_then(OsStr::to_str)
            .is_some_and(|name| name.eq_ignore_ascii_case("claude.exe"))
        {
            // Every added character is fixed. Task titles, provider prompts and board messages never enter the command line.
            line.extend(" --append-system-prompt \"".encode_utf16());
            line.extend(CLAUDE_BOARD_GUIDE.encode_utf16());
            line.push(b'"' as u16);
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
        let mut entries: Vec<(Vec<u16>, Vec<u16>)> = env::vars_os()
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

    pub fn start(
        executable: &Path,
        cwd: &Path,
        db: &Path,
        session: &str,
        run: &str,
    ) -> Result<NativeChild, String> {
        if !executable.is_absolute() || !cwd.is_absolute() {
            return Err(
                "The native terminal requires an absolute executable and working folder.".into(),
            );
        }
        let raw_app = wide(executable.as_os_str())?;
        if raw_app.contains(&(b'"' as u16)) {
            return Err("The executable path contains a quotation mark.".into());
        }
        let mut args = command_line(executable, &raw_app);
        let mut app = if is_batch_script(executable) {
            wide(cmd_exe_path().as_os_str())?
        } else {
            raw_app
        };
        app.push(0);
        let mut folder = wide(cwd.as_os_str())?;
        folder.push(0);
        let environment = board_environment(
            db,
            &[
                ("CENTURY_SESSION_ID", Some(session)),
                ("CENTURY_RUN_ID", Some(run)),
            ],
        )?;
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
                let raw = command_line(&path, &wide(path.as_os_str()).unwrap());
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
    }
}

#[cfg(not(windows))]
mod platform {
    use std::{io, path::Path, process::ExitStatus};

    pub struct NativeChild;
    impl NativeChild {
        pub fn wait(self) -> io::Result<ExitStatus> {
            Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "Native terminal launch requires Windows.",
            ))
        }
    }
    pub fn start(_: &Path, _: &Path, _: &Path, _: &str, _: &str) -> Result<NativeChild, String> {
        Err("Native terminal launch requires Windows.".into())
    }
}

#[cfg(windows)]
pub(crate) use platform::board_environment;
pub use platform::NativeChild;

pub fn start(
    executable: &std::path::Path,
    cwd: &std::path::Path,
    db: &std::path::Path,
    session: &str,
    run: &str,
) -> Result<NativeChild, String> {
    platform::start(executable, cwd, db, session, run)
}
