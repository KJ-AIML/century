//! One question to the person, also when many programs need the key at the same moment.
//!
//! `keys` holds back the threads of one program. But every agent's `century-board` command is a
//! program of its own: after an update each one opened its own Keychain question before the
//! first was answered, and the person had to answer ten. Here the programs wait in line on a
//! file. After Always Allow for the first, macOS lets the others read without a question.
//!
//! Allow (once) is for one read of one program, so then the next in line asks again, one
//! question at a time. The key is not handed from program to program, and never written down.
use super::Result;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};

/// Century and `century-board` are allowed separately, so each has its own line.
pub(super) fn line(id: &str) -> Option<PathBuf> {
    let program = std::env::current_exe().ok()?.file_stem()?.to_str()?.to_owned();
    let folder = crate::paths::database_path().ok()?.parent()?.to_owned();
    Some(folder.join(format!(".key-{program}-{id}.lock")))
}

/// Runs `ask` when no other program is asking. The system frees the file when a program ends,
/// so a stopped one blocks nobody. Without a usable file the question is asked as before.
pub(super) fn ask(line: Option<&Path>, ask: impl FnOnce() -> Result<String>) -> Result<String> {
    match line.and_then(Place::take) {
        Some(place) => place.ask(ask),
        None => ask(),
    }
}

/// A place in the line. The file holds how many times the person refused, and only that. The
/// number never goes down, so a refusal answers everyone who was waiting then, whoever comes
/// first afterwards, and it does not depend on the clock.
struct Place {
    file: File,
    refusals: u64,
}

impl Place {
    fn take(line: &Path) -> Option<Self> {
        let mut open = OpenOptions::new();
        let mut file = open.read(true).write(true).create(true).truncate(false).open(line).ok()?;
        let refusals = refusals(&mut file)?;
        Some(Place { file, refusals })
    }

    fn ask(mut self, ask: impl FnOnce() -> Result<String>) -> Result<String> {
        if self.file.lock().is_err() {
            return ask();
        }
        let before = refusals(&mut self.file).unwrap_or(self.refusals);
        if before != self.refusals {
            return Err(super::LOCKED.into());
        }
        let answer = ask();
        if answer.is_err() && self.file.rewind().is_ok() {
            // Written over the old number in one piece: somebody may be reading it.
            let _ = self.file.write_all(&before.wrapping_add(1).to_le_bytes());
        }
        answer
    }
}

fn refusals(file: &mut File) -> Option<u64> {
    let mut number = Vec::new();
    file.rewind().ok()?;
    file.take(8).read_to_end(&mut number).ok()?;
    // A new file is empty.
    Some(number.try_into().map_or(0, u64::from_le_bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
    use std::sync::Barrier;
    use std::time::Duration;

    #[derive(Clone, Copy, PartialEq)]
    enum Person {
        AlwaysAllows,
        AllowsOnce,
        Refuses,
    }

    fn refuse() -> Result<String> {
        Err(super::super::LOCKED.into())
    }

    /// Ten programs at once. Each opens the file itself, as separate programs do. Like macOS,
    /// a read is a question until one was always allowed.
    /// Returns the questions, the most open at one moment, and the programs that got the key.
    fn ten_at_once(line: &Path, person: Person) -> (usize, usize, usize) {
        let (questions, open, most) = (AtomicUsize::new(0), AtomicUsize::new(0), AtomicUsize::new(0));
        let always = AtomicBool::new(false);
        let start = Barrier::new(10);
        let read = || {
            if always.load(SeqCst) {
                return Ok("k1".to_owned());
            }
            questions.fetch_add(1, SeqCst);
            most.fetch_max(open.fetch_add(1, SeqCst) + 1, SeqCst);
            std::thread::sleep(Duration::from_millis(100));
            open.fetch_sub(1, SeqCst);
            always.store(person == Person::AlwaysAllows, SeqCst);
            if person == Person::Refuses { refuse() } else { Ok("k1".to_owned()) }
        };
        let got = std::thread::scope(|s| {
            let one = || {
                let place = Place::take(line).unwrap();
                start.wait();
                place.ask(read).is_ok()
            };
            let all: Vec<_> = (0..10).map(|_| s.spawn(one)).collect();
            all.into_iter().map(|t| t.join().unwrap()).filter(|ok| *ok).count()
        });
        (questions.load(SeqCst), most.load(SeqCst), got)
    }

    #[test]
    fn after_always_allow_ten_programs_have_asked_once() {
        let dir = tempfile::tempdir().unwrap();
        let line = dir.path().join("k.lock");
        assert_eq!(ten_at_once(&line, Person::AlwaysAllows), (1, 1, 10));
        assert_eq!(std::fs::read(&line).unwrap(), b"", "the key is not written down");
    }

    #[test]
    fn allow_once_is_for_one_program_and_shows_one_question_at_a_time() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(ten_at_once(&dir.path().join("k.lock"), Person::AllowsOnce), (10, 1, 10));
    }

    #[test]
    fn a_refusal_answers_all_ten_but_not_the_next_try() {
        let dir = tempfile::tempdir().unwrap();
        let line = dir.path().join("k.lock");
        assert_eq!(ten_at_once(&line, Person::Refuses), (1, 1, 0));
        assert_eq!(ask(Some(&line), || Ok("k1".into())).unwrap(), "k1");
        assert_eq!(ten_at_once(&line, Person::Refuses), (1, 1, 0));
    }

    #[test]
    fn a_retry_that_overtakes_the_line_does_not_undo_the_refusal() {
        let dir = tempfile::tempdir().unwrap();
        let line = dir.path().join("k.lock");
        let waiting = Place::take(&line).unwrap();
        assert!(ask(Some(&line), refuse).is_err());
        assert_eq!(ask(Some(&line), || Ok("k1".into())).unwrap(), "k1");
        assert!(waiting.ask(|| panic!("asked again after a refusal")).is_err());
    }

    #[test]
    fn without_a_usable_file_the_key_is_still_read() {
        let missing = Path::new("/no such folder/k.lock");
        assert_eq!(ask(Some(missing), || Ok("k1".into())).unwrap(), "k1");
        assert_eq!(ask(None, || Ok("k1".into())).unwrap(), "k1");
    }
}
