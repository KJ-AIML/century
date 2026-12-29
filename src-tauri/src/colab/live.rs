//! The screen of a computer while the owner looks at it: one open command there (`screen.py live`)
//! that sends a picture when something changed and takes the owner's mouse and keyboard. Opening a
//! connection for each picture would be too slow to work with.
use super::{locked, Shell, HOME};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// Closed when nobody looked for this long.
const LOOKS: Duration = Duration::from_secs(15);

#[derive(Default)]
struct Seen {
    /// Counts the pictures, so a window asks only for one it does not have.
    n: u64,
    jpg: Arc<str>,
    problem: String,
    /// The last change of hands the computer has carried out, and what it was.
    held: (u64, bool),
    over: bool,
}

pub(crate) struct Live {
    child: Child,
    hands: Mutex<ChildStdin>,
    seen: Arc<(Mutex<Seen>, Condvar)>,
    looked: Mutex<Instant>,
    asked: Mutex<u64>,
}

impl Drop for Live {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// What the owner may do on the screen; the computer checks the places and keys itself.
pub(crate) fn allowed(acts: &Value) -> Result<&[Value], String> {
    let acts = acts.as_array().ok_or("Nothing to do.")?;
    let known = |a: &Value| matches!(a["do"].as_str(), Some("click" | "move" | "drag" | "scroll" | "type" | "key"));
    if acts.len() > 200 || !acts.iter().all(known) {
        return Err("Unknown action on the screen.".into());
    }
    Ok(acts)
}

impl Live {
    pub(crate) fn open(shell: &Shell) -> Result<Self, String> {
        Self::over(shell.open(&format!("python3 {HOME}/bin/screen.py live"))?)
    }

    fn over(mut child: Child) -> Result<Self, String> {
        let (hands, out) = (child.stdin.take().ok_or("No input.")?, child.stdout.take().ok_or("No output.")?);
        let seen = Arc::new((Mutex::new(Seen::default()), Condvar::new()));
        let sink = seen.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                let Ok(said) = serde_json::from_str::<Value>(&line) else { continue };
                let mut now = locked(&sink.0);
                if let Some(jpg) = said["jpg"].as_str() {
                    now.jpg = jpg.into();
                    now.n += 1;
                    now.problem.clear();
                } else if let Some(id) = said["held"].as_u64() {
                    now.held.0 = id;
                } else if let Some(problem) = said["problem"].as_str() {
                    now.problem = problem.chars().take(300).collect();
                }
                sink.1.notify_all();
            }
            locked(&sink.0).over = true;
            sink.1.notify_all();
        });
        Ok(Self { child, hands: Mutex::new(hands), seen, looked: Mutex::new(Instant::now()), asked: Mutex::new(0) })
    }

    pub(crate) fn unwatched(&self) -> bool {
        locked(&self.looked).elapsed() > LOOKS
    }

    pub(crate) fn is_over(&self) -> bool {
        locked(&self.seen.0).over
    }

    /// Takes the screen or gives it back, and waits until the computer says the other hands stopped.
    /// False when it does not say so in time.
    pub(crate) fn hold(&self, on: bool, wait: Duration) -> bool {
        // One change at a time, so an answer always belongs to the last question.
        let mut asked = locked(&self.asked);
        *asked += 1;
        let id = *asked;
        if self.tell(&[json!({"hold": on, "id": id})]).is_err() {
            return false;
        }
        let (mut now, _) = self.seen.1.wait_timeout_while(locked(&self.seen.0), wait, |s| s.held.0 != id && !s.over).unwrap_or_else(|e| e.into_inner());
        let done = now.held.0 == id;
        now.held.1 = on && done;
        drop(now);
        if on && !done {
            // The computer may still get to it. It works through these in order, so this one, after it,
            // leaves the screen with nobody instead of with an owner who was told no.
            *asked += 1;
            let _ = self.tell(&[json!({"hold": false, "id": *asked})]);
        }
        done
    }

    pub(crate) fn holds(&self) -> bool {
        locked(&self.seen.0).held.1
    }

    /// The newest picture when it is not the one the window has (`after`), waiting a moment for it.
    pub(crate) fn look(&self, after: u64, wait: Duration) -> Value {
        *locked(&self.looked) = Instant::now();
        let (mut now, _) = self.seen.1.wait_timeout_while(locked(&self.seen.0), wait, |s| s.n <= after && !s.over && s.problem.is_empty()).unwrap_or_else(|e| e.into_inner());
        // Said once: what went wrong a moment ago is not news in the next look.
        let problem = std::mem::take(&mut now.problem);
        json!({"n": now.n, "jpg": if now.n > after { Some(&*now.jpg) } else { None }, "problem": problem, "over": now.over})
    }

    pub(crate) fn tell(&self, lines: &[Value]) -> Result<(), String> {
        let text: String = lines.iter().map(|l| format!("{l}\n")).collect();
        let mut hands = locked(&self.hands);
        hands.write_all(text.as_bytes()).and_then(|()| hands.flush()).map_err(|_| "The screen is not connected.".into())
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    #[test]
    fn pictures_are_counted_and_the_owners_hands_arrive_in_order() {
        // Stands in for the computer: a picture, then one more for each line it is told.
        let child = Command::new("sh").args(["-c", "echo '{\"jpg\":\"0\"}'; while read -r l; do printf '{\"jpg\":\"%s\"}\\n' \"$(echo \"$l\" | tr -dc 0-9)\"; done"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let live = Live::over(child).unwrap();
        let wait = Duration::from_secs(5);
        let first = live.look(0, wait);
        assert_eq!((&first["n"], &first["jpg"]), (&json!(1), &json!("0")));
        assert!(live.look(1, Duration::from_millis(50))["jpg"].is_null(), "the same picture is not sent twice");
        live.tell(&[json!({"do": "key", "keys": "7"}), json!({"do": "key", "keys": "8"})]).unwrap();
        while live.look(2, wait)["n"] != 3 {}
        assert_eq!(live.look(0, wait)["jpg"], "8");
        assert!(!live.holds() && !live.hold(true, Duration::from_millis(50)), "nobody said the other hands stopped");
        assert!(!live.unwatched() && !live.is_over());
        let child = Command::new("sh").args(["-c", "while read -r l; do printf '{\"held\":%s}\\n' \"$(echo \"$l\" | tr -dc 0-9)\"; done"]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let live = Live::over(child).unwrap();
        assert!(live.hold(true, wait) && live.holds() && live.hold(false, wait) && !live.holds());
        // Too late with its answer: what it was told is taken back, and the late yes changes nothing.
        let told = tempfile::NamedTempFile::new().unwrap();
        let child = Command::new("sh").args(["-c", "while read -r l; do sleep 0.3; echo \"$l\" >> \"$0\"; printf '{\"held\":%s}\\n' \"$(echo \"$l\" | tr -dc 0-9)\"; done"]).arg(told.path()).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let live = Live::over(child).unwrap();
        assert!(!live.hold(true, Duration::from_millis(50)));
        std::thread::sleep(Duration::from_millis(1200));
        assert!(!live.holds());
        let lines: Vec<Value> = std::fs::read_to_string(told.path()).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines, [json!({"hold": true, "id": 1}), json!({"hold": false, "id": 2})]);
        assert!(allowed(&json!([{"do": "click"}, {"do": "type"}])).is_ok());
        for bad in [json!(null), json!([{"do": "run"}]), json!([{"do": "get"}]), json!([{}])] {
            assert!(allowed(&bad).is_err(), "{bad}");
        }
    }
}
