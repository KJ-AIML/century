//! One question to the person, also when many programs need the key at the same moment.
//!
//! `keys` holds back the threads of one program. But every agent's `century-board` command is a
//! program of its own: after an update each one opened its own Keychain question before the
//! first was answered, and the person had to answer ten. Here the programs wait in line on a
//! file. Once the person allows the first, macOS lets the others read without a question.
use super::Result;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Century and `century-board` are allowed separately, so each has its own line.
pub(super) fn line(id: &str) -> Option<PathBuf> {
    let program = std::env::current_exe().ok()?.file_stem()?.to_str()?.to_owned();
    let folder = crate::paths::database_path().ok()?.parent()?.to_owned();
    Some(folder.join(format!(".key-{program}-{id}.lock")))
}

/// Runs `ask` when no other program is asking. A refusal answers everyone who was already
/// waiting. The system frees the file when a program ends, so a stopped one blocks nobody.
/// Without a usable file the question is asked as before.
pub(super) fn ask(line: Option<&Path>, ask: impl FnOnce() -> Result<String>) -> Result<String> {
    let since = now();
    let Some(mut file) = line.and_then(join) else {
        return ask();
    };
    if refused_at(&mut file).is_some_and(|at| at >= since) {
        return Err(super::LOCKED.into());
    }
    let answer = ask();
    // Only the time of a refusal is written, never the key.
    let _ = file.set_len(0);
    if answer.is_err() {
        let _ = file.rewind();
        let _ = file.write_all(now().to_string().as_bytes());
    }
    answer
}

fn join(line: &Path) -> Option<File> {
    let mut open = OpenOptions::new();
    let file = open.read(true).write(true).create(true).truncate(false).open(line).ok()?;
    file.lock().ok()?;
    Some(file)
}

fn refused_at(file: &mut File) -> Option<u128> {
    let mut text = String::new();
    file.read_to_string(&mut text).ok()?;
    text.trim().parse().ok()
}

fn now() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
    use std::sync::Barrier;
    use std::time::Duration;

    /// Ten programs at once. Each opens the file itself, as separate programs do. Like macOS,
    /// a read is a question until one was allowed.
    fn ten_at_once(line: &Path, allow: bool) -> (usize, usize) {
        let (questions, allowed) = (AtomicUsize::new(0), AtomicBool::new(false));
        let start = Barrier::new(10);
        let read = || {
            if !allowed.load(SeqCst) {
                questions.fetch_add(1, SeqCst);
                std::thread::sleep(Duration::from_millis(150));
                if !allow {
                    return Err(super::super::LOCKED.into());
                }
                allowed.store(true, SeqCst);
            }
            Ok("k1".to_owned())
        };
        let got = std::thread::scope(|s| {
            let one = || {
                start.wait();
                ask(Some(line), read).is_ok()
            };
            let all: Vec<_> = (0..10).map(|_| s.spawn(one)).collect();
            all.into_iter().map(|t| t.join().unwrap()).filter(|ok| *ok).count()
        });
        (questions.load(SeqCst), got)
    }

    #[test]
    fn ten_programs_ask_once_and_all_get_the_key() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(ten_at_once(&dir.path().join("k.lock"), true), (1, 10));
    }

    #[test]
    fn a_refusal_answers_all_ten_but_not_the_next_try() {
        let dir = tempfile::tempdir().unwrap();
        let line = dir.path().join("k.lock");
        assert_eq!(ten_at_once(&line, false), (1, 0));
        assert_eq!(ask(Some(&line), || Ok("k1".into())).unwrap(), "k1");
        assert_eq!(std::fs::read(&line).unwrap(), b"", "neither the key nor the old refusal stays");
    }

    #[test]
    fn without_a_usable_file_the_key_is_still_read() {
        let missing = Path::new("/no such folder/k.lock");
        assert_eq!(ask(Some(missing), || Ok("k1".into())).unwrap(), "k1");
        assert_eq!(ask(None, || Ok("k1".into())).unwrap(), "k1");
    }
}
