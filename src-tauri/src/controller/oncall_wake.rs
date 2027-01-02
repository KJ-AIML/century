//! On-call wake (KJ's real use, 2026-12-22). A terminal agent is on call only while its CLI sits
//! in `century-board wait`; CLIs end their turn anyway (Claude-Mac did after 30 minutes of
//! waits) and then sit at their prompt while posts for them pile up unread. The request watcher
//! (prompt_watch.rs) calls this about every two seconds:
//!
//! - an in-app terminal agent with an unhandled inbox row older than `AGE_MS`, that is not in a
//!   wait, whose terminal has shown nothing for `QUIET` (its turn is over) and that shows no
//!   menu, attention prompt or open request, gets `NUDGE` typed into its terminal: that fixed
//!   line, then Enter a moment later (a CLI that sees text and Enter in one burst takes it as a
//!   paste) and only when the whole line is in the input box (`line_shown`). Never any message text:
//!   the agent reads the posts itself with `century-board`.
//! - at most once per `EVERY` per agent, and never twice for the same newest row.
//! - a wait whose `century-board` process is gone (the owner pressed Esc and the CLI killed it)
//!   never recorded its end: the desk ends it, so the agent counts as not listening.
//!
//! Native and external terminals cannot be typed into: their card shows Needs you instead
//! (`pendingInbox`, ui/visuals.js).
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// The one line Century types. Fixed text only (no message content: prompt-injection safety).
pub(crate) const NUDGE: &str = "Century: new board messages for you. Run century-board inbox, handle the rows not marked handled, then go back on call with century-board wait --after SEQ --timeout 600 and keep waiting.";
/// The oldest unhandled row is at least this old (a wait or a running turn picks it up sooner).
pub(super) const AGE_MS: i64 = 15_000;
/// The terminal has shown nothing for this long: the CLI is at its prompt, not mid-turn.
pub(super) const QUIET: Duration = Duration::from_secs(8);
/// At most one nudge per agent this often.
pub(super) const EVERY: Duration = Duration::from_secs(120);
/// Between the line and its Enter.
pub(super) const ENTER_AFTER: Duration = Duration::from_millis(400);
/// How long the line gets to show up in the input box.
pub(super) const SHOWN_WITHIN: Duration = Duration::from_secs(3);

/// Whether the input box took the line from its first letter, given the screen just before it was
/// typed. A screen Century does not know (a new first-run question, a list) takes the letters as its
/// own keys; Enter would then choose something there. Seen with Codex 0.177.4 (2026-12-28): the line
/// answered its trust question and Enter opened another conversation. An earlier wake line still on
/// screen does not count: only one more of them, or one lower down (the older scrolled away), does.
pub(super) fn line_shown(line: &str, before: &[String], now: &[String]) -> bool {
    let ((had, was_at), (has, at)) = (wake_lines(line, before), wake_lines(line, now));
    has > had || has > 0 && at > was_at
}

/// Types one of Century's fixed lines and presses Enter once the input box has it. `before`: the screen now.
pub(super) fn type_line(terminals: &crate::terminal::Terminals, key: &str, before: &[String], line: &str) -> Result<(), String> {
    terminals.send_keys(key, line)?;
    std::thread::sleep(ENTER_AFTER);
    let typed = Instant::now();
    while !terminals.screens().iter().any(|v| v.key == key && line_shown(line, before, &v.lines)) {
        if typed.elapsed() >= SHOWN_WITHIN {
            return Err("its input box did not take the line, so Enter was not pressed.".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    terminals.send_keys(key, "\r")
}

/// How many times the screen shows the line, and the row where the last one starts. Borders and line
/// breaks between the words do not count.
fn wake_lines(line: &str, screen: &[String]) -> (usize, usize) {
    let head = line.split_once(". ").map_or(line, |(head, _)| head);
    let head: Vec<char> = head.chars().filter(|c| c.is_alphanumeric()).collect();
    let letters: Vec<(char, usize)> =
        screen.iter().enumerate().flat_map(|(row, line)| line.chars().filter(|c| c.is_alphanumeric()).map(move |c| (c, row))).collect();
    let rows: Vec<usize> = letters.windows(head.len()).filter(|w| w.iter().map(|(c, _)| c).eq(head.iter())).map(|w| w[0].1).collect();
    (rows.len(), rows.last().copied().unwrap_or(0))
}

/// One agent's unhandled inbox (store `session.oncall`).
pub(super) struct Pending {
    pub session: String,
    /// The newest unhandled row.
    pub seq: i64,
    /// When the oldest unhandled row was posted (ms).
    pub since: i64,
    /// Inside `century-board wait` now.
    pub listening: bool,
}

/// What its terminal shows.
pub(super) struct Screen {
    /// Time since the last visible output (None: nothing shown yet).
    pub quiet: Option<Duration>,
    /// A menu, an attention prompt or an open request is waiting for the owner.
    pub attention: bool,
}

#[derive(Default)]
pub(super) struct Wake {
    /// Per session: when it was last nudged and for which newest row.
    last: HashMap<String, (Instant, i64)>,
}

impl Wake {
    /// Whether this agent should be nudged now.
    pub(super) fn due(&self, p: &Pending, screen: &Screen, now_ms: i64, now: Instant) -> bool {
        if p.listening || screen.attention || now_ms - p.since < AGE_MS {
            return false;
        }
        if !screen.quiet.is_some_and(|q| q >= QUIET) {
            return false;
        }
        if let Some((at, seq)) = self.last.get(&p.session) {
            if *seq >= p.seq || now.saturating_duration_since(*at) < EVERY {
                return false;
            }
        }
        true
    }

    /// `due`, and a yes is recorded (the rate limit).
    pub(super) fn decide(&mut self, p: &Pending, screen: &Screen, now_ms: i64, now: Instant) -> bool {
        let due = self.due(p, screen, now_ms, now);
        if due {
            self.last.insert(p.session.clone(), (now, p.seq));
        }
        due
    }
}

/// Whether the `century-board wait` process `pid` still runs (a wait killed by an interrupt
/// never records that it ended).
pub(super) fn process_alive(pid: u32) -> bool {
    #[cfg(unix)]
    {
        // Signal 0 checks only; EPERM still means it exists.
        let r = unsafe { libc::kill(pid as libc::pid_t, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
        use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};
        unsafe {
            let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
            if handle.is_null() {
                return false;
            }
            let running = WaitForSingleObject(handle, 0) == WAIT_TIMEOUT;
            CloseHandle(handle);
            running
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = pid;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_000_000;
    fn pending(seq: i64, age_ms: i64, listening: bool) -> Pending {
        Pending { session: "s1".into(), seq, since: NOW - age_ms, listening }
    }
    fn quiet(secs: u64) -> Screen {
        Screen { quiet: Some(Duration::from_secs(secs)), attention: false }
    }

    #[test]
    fn an_idle_agent_with_an_old_unhandled_post_gets_one_nudge() {
        let mut wake = Wake::default();
        let t = Instant::now();
        assert!(wake.decide(&pending(1584, 20_000, false), &quiet(30), NOW, t));
        // Same newest row: never again, however long it waits.
        assert!(!wake.decide(&pending(1584, 20_000, false), &quiet(30), NOW, t + Duration::from_secs(3600)));
    }

    #[test]
    fn no_nudge_while_listening_busy_young_or_asking() {
        let mut wake = Wake::default();
        let t = Instant::now();
        assert!(!wake.decide(&pending(5, 60_000, true), &quiet(30), NOW, t), "inside century-board wait");
        assert!(!wake.decide(&pending(5, 60_000, false), &quiet(2), NOW, t), "mid-turn: output a moment ago");
        assert!(!wake.decide(&pending(5, 60_000, false), &Screen { quiet: None, attention: false }, NOW, t), "nothing shown yet");
        assert!(!wake.decide(&pending(5, 5_000, false), &quiet(30), NOW, t), "posted 5 s ago");
        assert!(!wake.decide(&pending(5, 60_000, false), &Screen { quiet: Some(Duration::from_secs(30)), attention: true }, NOW, t), "a prompt waits for the owner");
        // None of those counted against the rate limit.
        assert!(wake.decide(&pending(5, 60_000, false), &quiet(30), NOW, t));
    }

    #[test]
    fn a_newer_post_wakes_again_only_after_the_rate_limit() {
        let mut wake = Wake::default();
        let t = Instant::now();
        assert!(wake.decide(&pending(10, 20_000, false), &quiet(30), NOW, t));
        assert!(!wake.decide(&pending(11, 20_000, false), &quiet(30), NOW, t + Duration::from_secs(60)), "within 2 min");
        assert!(wake.decide(&pending(11, 20_000, false), &quiet(30), NOW, t + EVERY));
        // Per session.
        let other = Pending { session: "s2".into(), seq: 11, since: NOW - 20_000, listening: false };
        assert!(wake.decide(&other, &quiet(30), NOW, t + EVERY));
    }

    #[test]
    fn enter_follows_only_a_line_the_input_box_took_whole() {
        let lines = |text: &str| text.lines().map(str::to_owned).collect::<Vec<_>>();
        assert!(line_shown(NUDGE, &[], &lines("│ › Century: new board messages for you. Run century-  │\n│   board inbox, handle the rows not marked handled │")));
        // Codex's trust screen kept the first three letters.
        assert!(!line_shown(NUDGE, &[], &lines("› tury: new board messages for you. Run century-board inbox, handle the rows")));
        assert!(!line_shown(NUDGE, &[], &lines("  Trust this folder?\n› 1. Trust and continue\n  2. Back")));
        // An earlier wake line above a question that took the new one.
        let old = "> Century: new board messages for you. Run\n  Done.\n\n";
        assert!(!line_shown(NUDGE, &lines(&format!("{old}› ")), &lines(&format!("{old}  You hit your limit.\n  1 Buy more"))));
        assert!(!line_shown(NUDGE, &lines(&format!("\n\n{old}› ")), &lines(&format!("{old}  You hit your limit.\n  1 Buy more"))), "it only moved up");
        assert!(line_shown(NUDGE, &lines(&format!("{old}› ")), &lines(&format!("{old}› Century: new board messages for you. Run"))));
        assert!(line_shown(NUDGE, &lines(&format!("{old}› ")), &lines("  Done.\n\n› Century: new board messages for you. Run")), "the older one scrolled away");
    }

    #[test]
    fn a_killed_wait_process_is_not_alive() {
        assert!(process_alive(std::process::id()));
        let mut child = std::process::Command::new(if cfg!(windows) { "cmd" } else { "true" })
            .args(if cfg!(windows) { &["/C", "exit"][..] } else { &[][..] })
            .spawn()
            .unwrap();
        let pid = child.id();
        child.wait().unwrap();
        assert!(!process_alive(pid));
    }

    #[test]
    fn the_nudge_is_fixed_text_a_terminal_can_take() {
        assert!(NUDGE.starts_with("Century: ") && NUDGE.contains("century-board inbox") && NUDGE.contains("century-board wait"));
        assert!(!NUDGE.chars().any(|c| c.is_control()), "one line, Enter sent separately");
        assert!(!NUDGE.contains(['"', '\\', '`', '$']), "no shell or quoting characters");
        assert!(NUDGE.len() < 240);
    }
}
