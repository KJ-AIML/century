use std::env;
use std::path::Path;
#[cfg(windows)]
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(unix)]
use std::os::unix::process::CommandExt;

fn real_file(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        return path
            .metadata()
            .is_ok_and(|entry| entry.is_file() && entry.len() > 0 && (entry.permissions().mode() & 0o111) != 0);
    }
    #[cfg(not(unix))]
    path.metadata()
        .is_ok_and(|entry| entry.is_file() && entry.len() > 0)
}

fn provider(cwd: &Path) -> Result<Command, String> {
    let search_path = env::var_os("PATH").unwrap_or_default();
    let dirs: Vec<_> = env::split_paths(&search_path)
        .filter(|dir| dir.is_absolute() && dir != cwd)
        .collect();
    #[cfg(windows)]
    {
        // The Windows App Execution Alias can open the store. Prefer a real CLI or npm's fixed entrypoint.
        let npm_root = env::var_os("APPDATA").map(|path| PathBuf::from(path).join("npm"));
        let node = dirs
            .iter()
            .map(|dir| dir.join("node.exe"))
            .find(|path| real_file(path));
        for dir in npm_root.iter().chain(dirs.iter()) {
            let package = dir.join("node_modules").join("@openai").join("codex");
            let shim = package.join("bin").join("codex.js");
            if let Some(executable) = node.as_ref().filter(|_| real_file(&shim)) {
                let mut cmd = Command::new(executable);
                cmd.arg(&shim);
                return Ok(cmd);
            }
            let arch = if cfg!(target_arch = "aarch64") {
                "arm64"
            } else {
                "x64"
            };
            let triple = if cfg!(target_arch = "aarch64") {
                "aarch64-pc-windows-msvc"
            } else {
                "x86_64-pc-windows-msvc"
            };
            let packaged = package
                .join("node_modules")
                .join("@openai")
                .join(format!("codex-win32-{arch}"))
                .join("vendor")
                .join(triple)
                .join("bin")
                .join("codex.exe");
            if real_file(&packaged) {
                return Ok(Command::new(packaged));
            }
            let candidate = dir.join("codex.exe");
            if real_file(&candidate) {
                return Ok(Command::new(candidate));
            }
        }
    }
    #[cfg(unix)]
    {
        let mut search_dirs = dirs;
        for p in crate::native_console::unix_extra_bin_dirs() {
            if p != cwd && !search_dirs.contains(&p) {
                search_dirs.push(p);
            }
        }
        for dir in &search_dirs {
            let candidate = dir.join("codex");
            if real_file(&candidate) {
                return Ok(Command::new(candidate));
            }
        }
    }
    Err("Install the Codex CLI and make it available on PATH, then start a new session.".into())
}

/// The folder of Century's board database, resolved, as sandboxed Codex commands must see it.
pub(super) fn board_root(db: &Path) -> Option<String> {
    let parent = db.parent().filter(|p| !p.as_os_str().is_empty())?;
    #[cfg(unix)]
    let resolved = std::fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
    #[cfg(not(unix))]
    let resolved = parent.to_path_buf();
    resolved.to_str().map(str::to_owned)
}

fn board_writable_root_override(db: &Path) -> Option<String> {
    let encoded = serde_json::to_string(&board_root(db)?).ok()?;
    Some(format!("sandbox_workspace_write.writable_roots=[{encoded}]"))
}

pub(super) fn command(
    cwd: &Path,
    db: &Path,
    session_id: &str,
    run_id: &str,
) -> Result<Command, String> {
    let mut cmd = provider(cwd)?;
    cmd.args(["app-server", "--listen", "stdio://"]);
    // Allow sandboxed Codex shell commands (workspace-write) to run `century-board`
    // against Century's WAL database directory without loosening any other paths. Codex 0.17x
    // with permission profiles ignores this legacy key, so the driver also sends the root in
    // each turn's sandboxPolicy (protocol.rs `with_board_root`).
    if let Some(writable_root) = board_writable_root_override(db) {
        cmd.args(["-c", &writable_root]);
    }
    // Inherited host-agent session markers first (crate::agent_env), then Century's own.
    crate::agent_env::clean(&mut cmd);
    cmd.current_dir(cwd)
        .env("CENTURY_BOARD_DB", db)
        .env("CENTURY_DB", db)
        .env("CENTURY_SESSION_ID", session_id)
        .env("CENTURY_RUN_ID", run_id)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    if let Ok(path) = crate::native_console::augmented_path() {
        cmd.env("PATH", path);
    }
    #[cfg(not(unix))]
    if let Some(bin_dir) = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_owned))
    {
        let existing = env::var_os("PATH").unwrap_or_default();
        let paths = std::iter::once(bin_dir).chain(env::split_paths(&existing));
        if let Ok(path) = env::join_paths(paths) {
            cmd.env("PATH", path);
        }
    }
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW for private stdio.
    #[cfg(unix)]
    cmd.process_group(0); // Own process group so terminate() tears down descendant commands.
    Ok(cmd)
}

pub(super) struct Process {
    child: Mutex<Child>,
    #[cfg(windows)]
    job: Option<std::os::windows::io::OwnedHandle>,
}

impl Process {
    pub(super) fn new(child: Child) -> Self {
        Self {
            #[cfg(windows)]
            job: attach_job(&child),
            child: Mutex::new(child),
        }
    }

    pub(super) fn terminate(&self) {
        let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
        #[cfg(windows)]
        if let Some(job) = &self.job {
            use std::os::windows::io::AsRawHandle;
            // The owned handle denotes exactly the process tree this run created.
            unsafe {
                windows_sys::Win32::System::JobObjects::TerminateJobObject(job.as_raw_handle(), 1)
            };
        }
        #[cfg(unix)]
        {
            let pid = child.id() as libc::pid_t;
            if pid > 0 && !matches!(child.try_wait(), Ok(Some(_))) {
                unsafe {
                    libc::kill(-pid, libc::SIGTERM);
                }
                let deadline = std::time::Instant::now() + std::time::Duration::from_millis(150);
                while std::time::Instant::now() < deadline {
                    if matches!(child.try_wait(), Ok(Some(_))) {
                        return;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(15));
                }
                unsafe {
                    libc::kill(-pid, libc::SIGKILL);
                }
            }
        }
        if !matches!(child.try_wait(), Ok(Some(_))) {
            let _ = child.kill();
        }
        let _ = child.wait();
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        self.terminate();
    }
}

#[cfg(windows)]
fn attach_job(child: &Child) -> Option<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    // Both the job and child handles stay valid for all calls below. OwnedHandle closes a partially configured job.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return None;
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        ) == 0
            || AssignProcessToJobObject(raw, child.as_raw_handle()) == 0
        {
            return None;
        }
        Some(job)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writable_root_override_encodes_board_parent_as_valid_toml_array() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("Application Support").join("Century").join("board.sqlite3");
        std::fs::create_dir_all(db.parent().unwrap()).unwrap();
        let flag = board_writable_root_override(&db).unwrap();
        assert!(flag.starts_with("sandbox_workspace_write.writable_roots=[\""));
        assert!(flag.ends_with("\"]"));
        assert!(flag.contains("Application Support"));
        assert!(flag.contains("Century"));
        assert!(!flag.contains("board.sqlite3"));
    }
}
