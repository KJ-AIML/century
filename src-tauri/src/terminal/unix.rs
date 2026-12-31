use super::{Dimensions, Output, Program};
use std::collections::HashSet;
use std::env;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, Builder, JoinHandle};
use std::time::{Duration, Instant};

fn set_cloexec(fd: libc::c_int) -> io::Result<()> {
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFD) };
    if flags < 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn open_pty(size: Dimensions) -> io::Result<(OwnedFd, OwnedFd)> {
    let mut master: libc::c_int = -1;
    let mut slave: libc::c_int = -1;
    let mut ws = libc::winsize {
        ws_row: size.rows.max(1) as u16,
        ws_col: size.cols.max(1) as u16,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    if unsafe { libc::openpty(&mut master, &mut slave, ptr::null_mut(), ptr::null_mut(), &mut ws) }
        != 0
    {
        return Err(io::Error::last_os_error());
    }
    let master_fd = unsafe { OwnedFd::from_raw_fd(master) };
    let slave_fd = unsafe { OwnedFd::from_raw_fd(slave) };
    set_cloexec(master_fd.as_raw_fd())?;
    set_cloexec(slave_fd.as_raw_fd())?;
    Ok((master_fd, slave_fd))
}

fn wakeup_pipe() -> io::Result<(OwnedFd, OwnedFd)> {
    let mut fds = [-1 as libc::c_int; 2];
    if unsafe { libc::pipe(fds.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let r = unsafe { OwnedFd::from_raw_fd(fds[0]) };
    let w = unsafe { OwnedFd::from_raw_fd(fds[1]) };
    set_cloexec(r.as_raw_fd())?;
    set_cloexec(w.as_raw_fd())?;
    Ok((r, w))
}

fn is_executable(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|m| m.is_file() && (m.permissions().mode() & 0o111) != 0)
}

fn default_shell() -> PathBuf {
    if let Some(shell) = env::var_os("SHELL").filter(|v| !v.is_empty()) {
        let candidate = PathBuf::from(shell);
        if candidate.is_absolute() && is_executable(&candidate) {
            return candidate;
        }
    }
    for fallback in ["/bin/zsh", "/bin/bash", "/bin/sh"] {
        let candidate = PathBuf::from(fallback);
        if is_executable(&candidate) {
            return candidate;
        }
    }
    PathBuf::from("/bin/sh")
}

/// Snapshot all descendant PIDs and PGIDs rooted at `root_pid` (including background jobs
/// placed in their own process group by interactive shells such as zsh/bash).
fn collect_descendants(root_pid: libc::pid_t) -> (Vec<libc::pid_t>, Vec<libc::pid_t>) {
    let Ok(out) = Command::new("/bin/ps")
        .args(["-Ao", "pid=,ppid=,pgid="])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
    else {
        return (Vec::new(), Vec::new());
    };
    let mut rows: Vec<(libc::pid_t, libc::pid_t, libc::pid_t)> = Vec::new();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        let mut parts = line.split_whitespace();
        let (Some(pid), Some(ppid), Some(pgid)) = (
            parts.next().and_then(|s| s.parse::<libc::pid_t>().ok()),
            parts.next().and_then(|s| s.parse::<libc::pid_t>().ok()),
            parts.next().and_then(|s| s.parse::<libc::pid_t>().ok()),
        ) else {
            continue;
        };
        rows.push((pid, ppid, pgid));
    }
    let mut seen: HashSet<libc::pid_t> = HashSet::from([root_pid]);
    let mut pids = Vec::new();
    let mut pgids: HashSet<libc::pid_t> = HashSet::new();
    let mut changed = true;
    while changed {
        changed = false;
        for &(pid, ppid, pgid) in &rows {
            if seen.contains(&ppid) && seen.insert(pid) {
                pids.push(pid);
                if pgid > 0 && pgid != root_pid {
                    pgids.insert(pgid);
                }
                changed = true;
            }
        }
    }
    (pids, pgids.into_iter().collect())
}

fn signal_tree(root_pid: libc::pid_t, pids: &[libc::pid_t], pgids: &[libc::pid_t], sig: libc::c_int) {
    if root_pid > 0 {
        unsafe {
            libc::kill(-root_pid, sig);
        }
    }
    for &pgid in pgids {
        if pgid > 0 {
            unsafe {
                libc::kill(-pgid, sig);
            }
        }
    }
    for &pid in pids {
        if pid > 0 {
            unsafe {
                libc::kill(pid, sig);
            }
        }
    }
}

/// Best effort: a short answer typed back into the program (reply.rs).
fn write_all(fd: libc::c_int, data: &[u8]) {
    let mut written = 0;
    while written < data.len() {
        let res = unsafe { libc::write(fd, data[written..].as_ptr().cast(), data.len() - written) };
        if res > 0 {
            written += res as usize;
        } else if res < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
            continue;
        } else {
            break;
        }
    }
}

pub(super) struct Shell {
    pid: libc::pid_t,
    master: Arc<Mutex<Option<OwnedFd>>>,
    stop_tx: Mutex<Option<OwnedFd>>,
    child: Arc<Mutex<Option<Child>>>,
    closed: AtomicBool,
    reader: Mutex<Option<JoinHandle<()>>>,
}

impl Shell {
    pub(super) fn start(
        cwd: &Path,
        db: &Path,
        program: &Program,
        size: Dimensions,
        output: Arc<Mutex<Output>>,
    ) -> Result<Self, String> {
        if !cwd.is_absolute() || !cwd.is_dir() {
            return Err("Choose an existing folder using its full path.".into());
        }
        let (master_fd, slave_fd) =
            open_pty(size).map_err(|e| format!("Could not open a POSIX terminal (PTY): {e}"))?;
        let (stop_rx, stop_tx) =
            wakeup_pipe().map_err(|e| format!("Could not initialize PTY control pipe: {e}"))?;

        let mut cmd = match program {
            Program::Shell { .. } => Command::new(default_shell()),
            Program::Run { command } => {
                let mut c = Command::new(default_shell());
                c.args(["-i", "-c", command]);
                c
            }
            Program::Agent { exe, args, .. } => {
                let mut c = Command::new(exe);
                c.args(args);
                c
            }
        };

        let env_vars = match program {
            Program::Shell { task } => crate::native_console::board_env(
                db,
                &[
                    ("CENTURY_TASK_ID", Some(task.as_str())),
                    ("CENTURY_SESSION_ID", None),
                    ("CENTURY_RUN_ID", None),
                    ("TERM", Some("xterm-256color")),
                    ("COLORTERM", Some("truecolor")),
                ],
            )?,
            Program::Run { .. } => crate::native_console::board_env(
                db,
                &[
                    ("CENTURY_TASK_ID", None),
                    ("CENTURY_SESSION_ID", None),
                    ("CENTURY_RUN_ID", None),
                    ("TERM", Some("xterm-256color")),
                    ("COLORTERM", Some("truecolor")),
                ],
            )?,
            Program::Agent { session, run, env, .. } => {
                let mut identity: Vec<(&str, Option<&str>)> = vec![
                    ("CENTURY_SESSION_ID", Some(session.as_str())),
                    ("CENTURY_RUN_ID", Some(run.as_str())),
                    ("CENTURY_TASK_ID", None),
                    ("TERM", Some("xterm-256color")),
                    ("COLORTERM", Some("truecolor")),
                ];
                identity.extend(env.iter().map(|(k, v)| (k.as_str(), Some(v.as_str()))));
                crate::native_console::board_env(db, &identity)?
            }
        };

        cmd.current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        for (k, v) in env_vars {
            match v {
                Some(val) => {
                    cmd.env(k, val);
                }
                None => {
                    cmd.env_remove(k);
                }
            }
        }

        let slave_raw = slave_fd.as_raw_fd();
        unsafe {
            cmd.pre_exec(move || {
                if libc::setsid() < 0 {
                    return Err(io::Error::last_os_error());
                }
                if libc::ioctl(slave_raw, libc::TIOCSCTTY as _, 0) < 0 {
                    return Err(io::Error::last_os_error());
                }
                if libc::dup2(slave_raw, libc::STDIN_FILENO) < 0
                    || libc::dup2(slave_raw, libc::STDOUT_FILENO) < 0
                    || libc::dup2(slave_raw, libc::STDERR_FILENO) < 0
                {
                    return Err(io::Error::last_os_error());
                }
                if slave_raw > libc::STDERR_FILENO {
                    libc::close(slave_raw);
                }
                libc::signal(libc::SIGPIPE, libc::SIG_DFL);
                libc::signal(libc::SIGHUP, libc::SIG_DFL);
                Ok(())
            });
        }

        let child = cmd
            .spawn()
            .map_err(|e| format!("Could not start the terminal process: {e}"))?;
        // Close the parent's copy of the slave PTY so the master sees EOF when the child exits.
        drop(slave_fd);

        let pid = child.id() as libc::pid_t;
        let master_raw = master_fd.as_raw_fd();
        let master_slot = Arc::new(Mutex::new(Some(master_fd)));
        let child_slot = Arc::new(Mutex::new(Some(child)));
        let child_for_reader = child_slot.clone();
        let out_for_reader = output.clone();

        let reader = Builder::new()
            .name("century-pty-read".into())
            .spawn(move || {
                let stop_raw = stop_rx.as_raw_fd();
                let mut buf = [0u8; 4096];
                let mut stopped_by_close = false;
                loop {
                    let mut fds = [
                        libc::pollfd {
                            fd: master_raw,
                            events: libc::POLLIN,
                            revents: 0,
                        },
                        libc::pollfd {
                            fd: stop_raw,
                            events: libc::POLLIN,
                            revents: 0,
                        },
                    ];
                    let ready = unsafe { libc::poll(fds.as_mut_ptr(), 2, -1) };
                    if ready < 0 {
                        let err = io::Error::last_os_error();
                        if err.kind() == io::ErrorKind::Interrupted {
                            continue;
                        }
                        break;
                    }
                    if (fds[1].revents & (libc::POLLIN | libc::POLLHUP | libc::POLLNVAL)) != 0 {
                        stopped_by_close = true;
                        break;
                    }
                    if (fds[0].revents & libc::POLLIN) != 0 {
                        let n = unsafe {
                            libc::read(master_raw, buf.as_mut_ptr().cast(), buf.len())
                        };
                        if n > 0 {
                            let answers = out_for_reader.lock().unwrap().append(&buf[..n as usize]);
                            // Terminal reports for a program nobody is watching (reply.rs).
                            if !answers.is_empty() {
                                write_all(master_raw, &answers);
                            }
                        } else if n == 0 {
                            break;
                        } else {
                            let err = io::Error::last_os_error();
                            if err.kind() != io::ErrorKind::Interrupted {
                                break;
                            }
                        }
                    } else if (fds[0].revents & (libc::POLLHUP | libc::POLLERR | libc::POLLNVAL)) != 0 {
                        break;
                    }
                }
                drop(stop_rx);
                let mut exit = None;
                if !stopped_by_close {
                    if let Some(mut c) = child_for_reader.lock().unwrap().take() {
                        // As a shell reports it: 128 and the signal for a program that was killed.
                        exit = c.wait().ok().and_then(|s| s.code().or(s.signal().map(|n| 128 + n)));
                    }
                }
                let mut out = out_for_reader.lock().unwrap();
                out.exit = exit;
                out.ended_at = Some(Instant::now());
                out.eof = true;
            })
            .map_err(|e| format!("Could not start PTY reader thread: {e}"))?;

        Ok(Self {
            pid,
            master: master_slot,
            stop_tx: Mutex::new(Some(stop_tx)),
            child: child_slot,
            closed: AtomicBool::new(false),
            reader: Mutex::new(Some(reader)),
        })
    }

    pub(super) fn write(&self, data: &[u8]) -> Result<(), String> {
        let guard = self.master.lock().unwrap();
        let Some(fd) = guard.as_ref() else {
            return Err("This terminal is closed.".into());
        };
        let raw = fd.as_raw_fd();
        let mut written = 0;
        while written < data.len() {
            let chunk = &data[written..];
            let res = unsafe { libc::write(raw, chunk.as_ptr().cast(), chunk.len()) };
            if res < 0 {
                let err = io::Error::last_os_error();
                if err.kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                return Err(format!("Could not write to terminal: {err}"));
            }
            if res == 0 {
                return Err("This terminal is closed.".into());
            }
            written += res as usize;
        }
        Ok(())
    }

    pub(super) fn resize(&self, size: Dimensions) -> Result<(), String> {
        let guard = self.master.lock().unwrap();
        let Some(fd) = guard.as_ref() else {
            return Err("This terminal is closed.".into());
        };
        let ws = libc::winsize {
            ws_row: size.rows.max(1) as u16,
            ws_col: size.cols.max(1) as u16,
            ws_xpixel: 0,
            ws_ypixel: 0,
        };
        if unsafe { libc::ioctl(fd.as_raw_fd(), libc::TIOCSWINSZ as _, &ws) } < 0 {
            return Err(format!(
                "Could not resize terminal: {}",
                io::Error::last_os_error()
            ));
        }
        if self.pid > 0 {
            unsafe {
                libc::kill(-self.pid, libc::SIGWINCH);
            }
        }
        Ok(())
    }

    pub(super) fn close(&self) {
        if self.closed.swap(true, Ordering::SeqCst) {
            return;
        }
        // Snapshot the full descendant tree (including shell background jobs in separate PGIDs)
        // before tearing down the session.
        let (desc_pids, desc_pgids) = collect_descendants(self.pid);
        signal_tree(self.pid, &desc_pids, &desc_pgids, libc::SIGHUP);

        // Wake the reader thread so it stops polling `master_raw` before we drop the master FD.
        if let Some(tx) = self.stop_tx.lock().unwrap().take() {
            let byte = [1u8];
            let _ = unsafe { libc::write(tx.as_raw_fd(), byte.as_ptr().cast(), 1) };
            drop(tx);
        }
        if let Some(handle) = self.reader.lock().unwrap().take() {
            let _ = handle.join();
        }
        drop(self.master.lock().unwrap().take());

        let deadline = Instant::now() + Duration::from_millis(200);
        while Instant::now() < deadline {
            let alive = desc_pids.iter().any(|&p| unsafe { libc::kill(p, 0) } == 0)
                || self
                    .child
                    .lock()
                    .unwrap()
                    .as_mut()
                    .is_some_and(|c| !matches!(c.try_wait(), Ok(Some(_))));
            if !alive {
                break;
            }
            thread::sleep(Duration::from_millis(15));
        }

        signal_tree(self.pid, &desc_pids, &desc_pgids, libc::SIGKILL);
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for Shell {
    fn drop(&mut self) {
        self.close();
    }
}
