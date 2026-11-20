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
    use std::path::Path;
    use std::process::ExitStatus;
    use std::ptr;
    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, GetExitCodeProcess, WaitForSingleObject, CREATE_NEW_CONSOLE,
        CREATE_UNICODE_ENVIRONMENT, INFINITE, PROCESS_INFORMATION, STARTUPINFOW,
    };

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

    fn environment_block(db: &Path, session: &str, run: &str) -> Result<Vec<u16>, String> {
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
        let additions = [
            ("PATH", path),
            ("CENTURY_BOARD_DB", db.as_os_str().to_owned()),
            ("CENTURY_SESSION_ID", OsString::from(session)),
            ("CENTURY_RUN_ID", OsString::from(run)),
        ];
        let mut entries: Vec<(Vec<u16>, Vec<u16>)> = env::vars_os()
            .map(|(key, value)| (key.encode_wide().collect(), value.encode_wide().collect()))
            .collect();
        for (name, value) in additions {
            let key: Vec<_> = name.encode_utf16().collect();
            entries.retain(|(old, _)| compare_names(old, &key) != Ordering::Equal);
            entries.push((key, wide(&value)?));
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
        let mut app = wide(executable.as_os_str())?;
        if app.contains(&(b'"' as u16)) {
            return Err("The executable path contains a quotation mark.".into());
        }
        let mut args = Vec::with_capacity(app.len() + 3);
        args.push(b'"' as u16);
        args.extend_from_slice(&app);
        args.extend([b'"' as u16, 0]);
        app.push(0);
        let mut folder = wide(cwd.as_os_str())?;
        folder.push(0);
        let environment = environment_block(db, session, run)?;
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
