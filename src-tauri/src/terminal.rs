use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use uuid::Uuid;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows::Shell;
#[cfg(unix)]
mod unix;
pub(crate) mod menu;
mod reply;
mod screen;
#[cfg(unix)]
use unix::Shell;

const OUTPUT_HISTORY: usize = 512 * 1024;
const READ_BATCH: usize = 64 * 1024;
const INPUT_BATCH: usize = 64 * 1024;
const PLAIN_TAIL_LIMIT: usize = 1600;
const WORKING_WINDOW: Duration = Duration::from_secs(3);
const ATTENTION_IDLE: Duration = Duration::from_secs(2);

#[derive(Clone, Copy)]
pub(super) struct Dimensions {
    cols: i16,
    rows: i16,
}

impl Dimensions {
    /// The size an in-app agent starts at before its tab is first shown and fitted.
    pub(super) const AGENT: Dimensions = Dimensions { cols: 120, rows: 32 };

    pub(super) fn parse(p: &Value) -> Result<Self, String> {
        let dimension = |key: &str, maximum: u64| {
            p[key]
                .as_u64()
                .filter(|n| (1..=maximum).contains(n))
                .map(|n| n as i16)
                .ok_or_else(|| format!("Choose a terminal {key} value between 1 and {maximum}."))
        };
        Ok(Self {
            cols: dimension("cols", 1000)?,
            rows: dimension("rows", 500)?,
        })
    }
}

/// What an embedded terminal runs: a card's shell, or a session's agent CLI.
pub(super) enum Program {
    Shell { task: String },
    /// A command an agent asked the owner to run (controller/run_requests.rs), in the owner's own
    /// shell and with no agent's identity. The terminal shows the command first.
    Run { command: String },
    /// `app` and `args` are null-terminated wide strings from `native_console::launch`.
    /// `env`: a session profile's extra variables (paths only, crate::agent_launch).
    #[cfg(windows)]
    Agent { app: Vec<u16>, args: Vec<u16>, session: String, run: String, env: Vec<(String, String)> },
    #[cfg(unix)]
    Agent { exe: std::path::PathBuf, args: Vec<String>, session: String, run: String, env: Vec<(String, String)> },
    #[cfg(not(any(windows, unix)))]
    #[allow(dead_code)]
    Agent { session: String, run: String },
}

/// Strip VT/ANSI escape sequences (CSI, OSC, and 2-byte ESC codes) into plain text.
pub(super) fn strip_ansi(data: &[u8]) -> String {
    let raw = String::from_utf8_lossy(data);
    let bytes = raw.as_bytes();
    let mut out = String::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == 0x1b {
            i += 1;
            if i >= bytes.len() {
                break;
            }
            match bytes[i] {
                b'[' => {
                    // CSI: ESC [ params intermediate final (0x40..=0x7E)
                    i += 1;
                    while i < bytes.len() && !(0x40..=0x7e).contains(&bytes[i]) {
                        i += 1;
                    }
                    if i < bytes.len() {
                        let final_byte = bytes[i];
                        i += 1;
                        // Cursor positioning / line-motion sequences separate ConPTY repainted lines.
                        if matches!(final_byte, b'H' | b'f' | b'E' | b'F' | b'A' | b'B')
                            && !out.is_empty()
                            && !out.ends_with('\n')
                        {
                            out.push('\n');
                        }
                    }
                }
                b']' => {
                    // OSC: ESC ] ... (BEL or ST = ESC \)
                    i += 1;
                    while i < bytes.len() {
                        if bytes[i] == 0x07 {
                            i += 1;
                            break;
                        }
                        if bytes[i] == 0x1b && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
                            i += 2;
                            break;
                        }
                        i += 1;
                    }
                }
                _ => {
                    // 2-byte escape sequence
                    i += 1;
                }
            }
            continue;
        }
        // Safe slice at UTF-8 char boundary
        if let Some(ch) = raw[i..].chars().next() {
            i += ch.len_utf8();
            match ch {
                '\r' => {
                    if !out.ends_with('\n') {
                        out.push('\n');
                    }
                }
                '\n' | '\t' => out.push(ch),
                c if !c.is_control() => out.push(c),
                _ => {}
            }
        } else {
            i += 1;
        }
    }
    out
}

fn compact_hint(line: &str) -> String {
    let clean: String = line.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out = String::new();
    for ch in clean.chars().take(88) {
        out.push(ch);
    }
    if clean.chars().count() > 88 {
        out.push('…');
    }
    out
}

fn is_idle_shell_prompt(line: &str) -> bool {
    let t = line.trim();
    if t.is_empty() {
        return false;
    }
    // Windows PowerShell (`PS C:\path>`) or cmd (`C:\path>`) or bare POSIX prompt (`user@host:~$` / `user@host dir %`)
    if (t.starts_with("PS ") && t.ends_with('>'))
        || (t.len() >= 3 && t.as_bytes()[1] == b':' && t.as_bytes()[2] == b'\\' && t.ends_with('>'))
    {
        return true;
    }
    if (t.ends_with('%') || t.ends_with('$') || t.ends_with('#'))
        && !t.contains('?')
        && (t.contains('@') || t.contains('~'))
    {
        return true;
    }
    if (t.ends_with('❯') || t.ends_with('➜')) && !t.contains('?') {
        return true;
    }
    false
}

/// Inspect the last few non-empty lines of settled terminal output for an interactive
/// permission, trust, or confirmation prompt (Claude Code, Agy, Grok, OpenCode, Pi, shells).
pub(super) fn detect_attention(tail: &str) -> Option<String> {
    let lines: Vec<&str> = tail
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return None;
    }
    // If output returned cleanly to an idle PowerShell / cmd prompt, any earlier prompt text
    // was just command output or echoed input — never raise a false alarm.
    if is_idle_shell_prompt(lines[lines.len() - 1]) {
        return None;
    }
    let window = &lines[lines.len().saturating_sub(6)..];
    let joined = window.join("\n").to_ascii_lowercase();

    // 1. High-confidence CLI permission / trust prompts across Claude, Codex, Agy, Grok, Pi, OpenCode.
    let permission_phrases = [
        "allow once",
        "allow always",
        "allow for this session",
        "always allow",
        "do you want to proceed",
        "do you want to run",
        "do you want to allow",
        "do you want to execute",
        "do you want to edit",
        "do you want to create",
        "do you want to make this edit",
        "do you trust the files",
        "do you trust the contents of this directory",
        "approve this",
        "permission required",
        "waiting for approval",
    ];
    for phrase in permission_phrases {
        if joined.contains(phrase) {
            let best = window
                .iter()
                .find(|l| l.to_ascii_lowercase().contains(phrase))
                .or_else(|| window.first())
                .copied()
                .unwrap_or("Waiting for approval in terminal");
            return Some(compact_hint(best));
        }
    }

    // 2. Paired approve/deny or numbered "1. Yes" / "2. ..." interactive choice menu.
    if joined.contains("approve")
        && (joined.contains("deny") || joined.contains("reject") || joined.contains("decline"))
    {
        return Some(compact_hint(window[0]));
    }
    let has_opt1_yes = window.iter().any(|l| {
        let low = l.to_ascii_lowercase();
        let trimmed = low.trim_start_matches(|c: char| !c.is_ascii_alphanumeric());
        trimmed.starts_with("1. yes") || trimmed.starts_with("1) yes")
    });
    let has_opt2 = window.iter().any(|l| {
        let low = l.to_ascii_lowercase();
        let trimmed = low.trim_start_matches(|c: char| !c.is_ascii_alphanumeric());
        trimmed.starts_with("2. ") || trimmed.starts_with("2) ")
    });
    if has_opt1_yes && has_opt2 {
        let prompt_line = window
            .iter()
            .find(|l| l.ends_with('?'))
            .or_else(|| window.first())
            .copied()
            .unwrap_or("Waiting for confirmation in terminal");
        return Some(compact_hint(prompt_line));
    }

    // 3. Explicit [y/n] / (y/n) / (yes/no) / "press enter to continue" on the final 2 lines.
    for line in &window[window.len().saturating_sub(2)..] {
        let low = line.to_ascii_lowercase();
        let trimmed = low.trim_end_matches(|c: char| matches!(c, ' ' | ':' | '?'));
        if trimmed.ends_with("[y/n]")
            || trimmed.ends_with("(y/n)")
            || trimmed.ends_with("[yes/no]")
            || trimmed.ends_with("(yes/no)")
            || low.contains("press enter to continue")
        {
            return Some(compact_hint(line));
        }
    }

    None
}

/// One running agent terminal as the request watcher sees it.
pub(crate) struct ScreenView {
    pub key: String,
    pub lines: Vec<String>,
    /// Time since the last visible output (None: nothing shown yet).
    pub idle: Option<Duration>,
    pub hint: Option<String>,
}

#[derive(Default)]
struct Output {
    /// What the terminal shows now, for prompt detection (screen.rs, menu.rs).
    screen: screen::Screen,
    bytes: VecDeque<u8>,
    end: u64,
    eof: bool,
    last_visible_at: Option<Instant>,
    last_visible_end: u64,
    last_read_end: u64,
    tail_plain: String,
    /// Answer terminal queries when no viewer is attached (reply.rs; not on Windows, where
    /// ConPTY answers them).
    respond: bool,
    scanner: reply::Scanner,
    /// The program's exit code, once it ended by itself, and whether the owner stopped it.
    exit: Option<i32>,
    stopped: bool,
    ended_at: Option<Instant>,
    /// The last `terminal.read`: the window shows this terminal (reply.rs `VIEWER_WINDOW`).
    last_read_at: Option<Instant>,
}

impl Output {
    /// New output from the program. Returns the answers to type back into it: the terminal
    /// queries in `data` when no viewer is attached (reply.rs). Answered queries are not stored.
    fn append(&mut self, data: &[u8]) -> Vec<u8> {
        if !self.respond {
            self.store(data);
            return Vec::new();
        }
        let viewer = self.last_read_at.is_some_and(|t| t.elapsed() < reply::VIEWER_WINDOW);
        let mut answers = Vec::new();
        for piece in self.scanner.split(data) {
            match piece {
                reply::Piece::Output(bytes) => self.store(&bytes),
                reply::Piece::Query(_, raw) if viewer => self.store(&raw),
                reply::Piece::Query(query, _) => answers.extend(query.answer(self.screen.cursor())),
            }
        }
        answers
    }

    fn store(&mut self, data: &[u8]) {
        self.screen.feed(data);
        self.end += data.len() as u64;
        if data.len() >= OUTPUT_HISTORY {
            self.bytes.clear();
            self.bytes.extend(&data[data.len() - OUTPUT_HISTORY..]);
        } else {
            let discard = (self.bytes.len() + data.len()).saturating_sub(OUTPUT_HISTORY);
            self.bytes.drain(..discard);
            self.bytes.extend(data);
        }
        let plain = strip_ansi(data);
        if plain.chars().any(|c| !c.is_whitespace()) {
            self.last_visible_at = Some(Instant::now());
            self.last_visible_end = self.end;
            self.tail_plain.push_str(&plain);
            if self.tail_plain.len() > PLAIN_TAIL_LIMIT {
                let mut cut = self.tail_plain.len() - PLAIN_TAIL_LIMIT;
                while cut < self.tail_plain.len() && !self.tail_plain.is_char_boundary(cut) {
                    cut += 1;
                }
                self.tail_plain.drain(..cut);
            }
        }
    }

    fn read(&mut self, after: u64) -> Result<Value, String> {
        if after > self.end {
            return Err("The terminal cursor is ahead of its output.".into());
        }
        let start = self.end - self.bytes.len() as u64;
        let offset = after.saturating_sub(start) as usize;
        let count = (self.bytes.len() - offset).min(READ_BATCH);
        let chunk: Vec<_> = self.bytes.range(offset..offset + count).copied().collect();
        let next = start + (offset + count) as u64;
        self.last_read_end = self.last_read_end.max(next);
        self.last_read_at = Some(Instant::now());
        Ok(json!({
            "data":STANDARD.encode(chunk), "next":next, "truncated":after < start,
            "exited":self.eof && next == self.end
        }))
    }

    fn mark_input(&mut self) {
        self.tail_plain.clear();
        self.last_read_end = self.last_read_end.max(self.last_visible_end);
    }

    fn signal(&self, now: Instant) -> Value {
        let elapsed = self
            .last_visible_at
            .map(|t| now.saturating_duration_since(t));
        let working = elapsed.is_some_and(|d| d < WORKING_WINDOW);
        let hint = if !working && elapsed.is_some_and(|d| d >= ATTENTION_IDLE) {
            detect_attention(&self.tail_plain)
        } else {
            None
        };
        let state = if working {
            "working"
        } else if hint.is_some() {
            "attention"
        } else {
            "connected"
        };
        let unread = self.last_visible_end > self.last_read_end;
        json!({
            "state": state,
            "unread": unread,
            "hint": hint,
            "bytes": self.end,
        })
    }
}

struct CardTerminal {
    task: String,
    output: Arc<Mutex<Output>>,
    shell: Shell,
    started: Instant,
}

#[derive(Default)]
struct Registry {
    by_id: HashMap<String, Arc<CardTerminal>>,
    closed: bool,
}

#[derive(Default)]
pub(super) struct Terminals(Mutex<Registry>);

impl Terminals {
    /// Read a bounded snapshot without acknowledging output or attaching a viewer.
    pub(super) fn recent_output(&self, key: &str) -> Option<String> {
        let card = self.0.lock().unwrap().by_id.values().find(|c| c.task == key)?.clone();
        let bytes = {
            let out = card.output.lock().unwrap();
            let start = out.bytes.len().saturating_sub(64 * 1024);
            out.bytes.range(start..).copied().collect::<Vec<_>>()
        };
        Some(strip_ansi(&bytes))
    }

    pub(super) fn active_tasks(&self) -> Vec<String> {
        let registry = self.0.lock().unwrap();
        let mut tasks: Vec<_> = registry
            .by_id
            .values()
            .filter(|card| !card.output.lock().unwrap().eof)
            .map(|card| card.task.clone())
            .collect();
        tasks.sort_unstable();
        tasks
    }

    /// Live activity/attention/unread signals for all running ConPTY terminals, keyed by task/session key.
    pub(super) fn signals(&self) -> HashMap<String, Value> {
        let registry = self.0.lock().unwrap();
        let now = Instant::now();
        let mut out = HashMap::new();
        for card in registry.by_id.values() {
            let guard = card.output.lock().unwrap();
            if !guard.eof {
                out.insert(card.task.clone(), guard.signal(now));
            }
        }
        out
    }

    pub(super) fn open(
        &self,
        task: &str,
        cwd: &Path,
        db: &Path,
        size: Dimensions,
    ) -> Result<String, String> {
        self.launch(task, cwd, db, size, &Program::Shell { task: task.to_owned() })
    }

    /// A session's agent CLI in Century's own terminal, keyed `session:<id>`. A live terminal
    /// is reused; an exited one is replaced by a fresh run.
    pub(super) fn open_agent(
        &self,
        session: &str,
        cwd: &Path,
        db: &Path,
        size: Dimensions,
        program: Program,
    ) -> Result<String, String> {
        self.launch(&format!("session:{session}"), cwd, db, size, &program)
    }

    /// Another terminal of Century's own, under its own key (`colab:<name>`).
    pub(super) fn open_keyed(&self, key: &str, cwd: &Path, db: &Path, size: Dimensions, program: Program) -> Result<String, String> {
        self.launch(key, cwd, db, size, &program)
    }

    /// The terminal open under a key, running or ended.
    pub(super) fn id_of(&self, key: &str) -> Option<String> {
        self.0.lock().unwrap().by_id.iter().find(|(_, card)| card.task == key).map(|(id, _)| id.clone())
    }

    /// How a command is doing: `{state: running|finished, exit, stopped, seconds}`.
    pub(super) fn run_state(&self, key: &str) -> Option<Value> {
        let card = self.0.lock().unwrap().by_id.values().find(|card| card.task == key)?.clone();
        let out = card.output.lock().unwrap();
        let ended = out.ended_at.unwrap_or_else(Instant::now);
        Some(json!({"state": if out.eof { "finished" } else { "running" }, "exit": if out.stopped { None } else { out.exit },
            "stopped": out.stopped, "seconds": ended.saturating_duration_since(card.started).as_secs()}))
    }

    /// Ends the program but keeps what its terminal shows.
    pub(super) fn stop_key(&self, key: &str) {
        let card = self.0.lock().unwrap().by_id.values().find(|card| card.task == key).cloned();
        if let Some(card) = card {
            {
                let mut out = card.output.lock().unwrap();
                if out.eof {
                    return;
                }
                out.stopped = true;
            }
            card.shell.close();
        }
    }

    /// The key (`session:<id>`, a task id, `ws:<id>`) of an open terminal.
    pub(super) fn key_of(&self, id: &str) -> Option<String> {
        self.0.lock().unwrap().by_id.get(id).map(|card| card.task.clone())
    }

    /// Whether the terminal for a key is open and its program still running.
    pub(super) fn is_live(&self, key: &str) -> bool {
        self.0.lock().unwrap().by_id.values().any(|card| card.task == key && !card.output.lock().unwrap().eof)
    }

    /// The last plain-text lines of a terminal whose program ended (why it stopped), if any.
    pub(super) fn exit_tail(&self, key: &str) -> Option<String> {
        let registry = self.0.lock().unwrap();
        let card = registry.by_id.values().find(|card| card.task == key)?;
        let out = card.output.lock().unwrap();
        let lines: Vec<&str> = out.tail_plain.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        let tail = lines[lines.len().saturating_sub(2)..].join(" ");
        let tail: String = tail.chars().take(200).collect();
        (!tail.is_empty()).then_some(tail)
    }

    /// Agent terminals whose program ended (`session:<id>` key, output size, last text), for
    /// context care: did it stop because its context was full?
    pub(super) fn ended(&self) -> Vec<(String, u64, String)> {
        let registry = self.0.lock().unwrap();
        registry
            .by_id
            .values()
            .filter(|card| card.task.starts_with("session:"))
            .filter_map(|card| {
                let out = card.output.lock().unwrap();
                if !out.eof {
                    return None;
                }
                let tail = out.tail_plain.as_str();
                let mut cut = tail.len().saturating_sub(2000);
                while !tail.is_char_boundary(cut) {
                    cut += 1;
                }
                Some((card.task.clone(), out.end, tail[cut..].to_owned()))
            })
            .collect()
    }

    /// What each running agent terminal shows now (`session:<id>` keys), for the request
    /// watcher: the visible rows, how long its output has been still, and the attention hint.
    pub(super) fn screens(&self) -> Vec<ScreenView> {
        let registry = self.0.lock().unwrap();
        let now = Instant::now();
        registry
            .by_id
            .values()
            .filter(|card| card.task.starts_with("session:"))
            .filter_map(|card| {
                let out = card.output.lock().unwrap();
                if out.eof {
                    return None;
                }
                let idle = out.last_visible_at.map(|t| now.saturating_duration_since(t));
                Some(ScreenView {
                    key: card.task.clone(),
                    lines: out.screen.lines(),
                    idle,
                    hint: detect_attention(&out.tail_plain),
                })
            })
            .collect()
    }

    /// What the terminal for `key` shows now, for the owner's other devices (crate::remote): the
    /// visible rows as text. `at` moves with every output, so an unchanged screen is not sent again.
    pub(super) fn look(&self, key: &str) -> Option<Value> {
        let (id, card) = self.0.lock().unwrap().by_id.iter().find(|(_, c)| c.task == key).map(|(id, c)| (id.clone(), c.clone()))?;
        let out = card.output.lock().unwrap();
        let (row, col) = out.screen.cursor();
        let (cols, rows) = out.screen.size();
        Some(json!({
            "at": format!("{id}-{}-{cols}x{rows}-{}", out.end, out.eof),
            "lines": out.screen.lines(), "row": row, "col": col, "cols": cols, "rows": rows,
            "live": !out.eof, "exit": out.exit,
        }))
    }

    /// Types `data` into the running terminal for `key` (an answer chosen in Century).
    pub(super) fn send_keys(&self, key: &str, data: &str) -> Result<(), String> {
        let card = {
            let registry = self.0.lock().unwrap();
            registry
                .by_id
                .values()
                .find(|card| card.task == key && !card.output.lock().unwrap().eof)
                .cloned()
                .ok_or("The agent's terminal is closed.")?
        };
        card.shell.write(data.as_bytes())?;
        card.output.lock().unwrap().mark_input();
        Ok(())
    }

    /// Close a terminal by its key (for example `session:<id>`) if it is open.
    pub(super) fn close_key(&self, key: &str) {
        let mut registry = self.0.lock().unwrap();
        let ids: Vec<_> = registry.by_id.iter().filter(|(_, c)| c.task == key).map(|(id, _)| id.clone()).collect();
        let cards: Vec<_> = ids.iter().filter_map(|id| registry.by_id.remove(id)).collect();
        drop(registry);
        for card in cards {
            card.shell.close();
        }
    }

    fn launch(
        &self,
        task: &str,
        cwd: &Path,
        db: &Path,
        size: Dimensions,
        program: &Program,
    ) -> Result<String, String> {
        let mut registry = self.0.lock().unwrap();
        if registry.closed {
            return Err("Century is closing.".into());
        }
        // Serialize creation and reuse, including overlapping clicks on the same card.
        let previous_id = match registry.by_id.iter().find(|(_, card)| card.task == task) {
            Some((id, card)) if !card.output.lock().unwrap().eof => return Ok(id.clone()),
            Some((id, _)) => Some(id.clone()),
            None => None,
        };
        let mut fresh = Output::default();
        fresh.screen = screen::Screen::new(size.cols.max(1) as usize, size.rows.max(1) as usize);
        if let Program::Run { command } = program {
            fresh.append(format!("$ {}\r\n", command.replace('\n', "\r\n  ")).as_bytes());
        }
        fresh.respond = cfg!(unix);
        let output = Arc::new(Mutex::new(fresh));
        let shell = Shell::start(cwd, db, program, size, output.clone())?;
        let id = Uuid::new_v4().to_string();
        let card = Arc::new(CardTerminal {
            task: task.to_owned(),
            output,
            shell,
            started: Instant::now(),
        });
        let previous = previous_id.and_then(|id| registry.by_id.remove(&id));
        registry.by_id.insert(id.clone(), card);
        drop(registry);
        if let Some(previous) = previous {
            previous.shell.close();
        }
        Ok(id)
    }

    pub(super) fn interact(&self, op: &str, id: &str, p: &Value) -> Result<Value, String> {
        let mut registry = self.0.lock().unwrap();
        let card = if op == "terminal.close" {
            registry.by_id.remove(id)
        } else {
            registry.by_id.get(id).cloned()
        }
        .ok_or("This terminal is closed.")?;
        drop(registry);
        match op {
            "terminal.read" => {
                let after = p["after"].as_u64().ok_or("Invalid terminal byte cursor.")?;
                return card.output.lock().unwrap().read(after);
            }
            "terminal.write" => {
                // Whitespace and control characters are meaningful keyboard input.
                let input = p["data"].as_str().ok_or("Missing terminal input.")?;
                if input.len() > INPUT_BATCH {
                    return Err("Send at most 64 KiB of terminal input at a time.".into());
                }
                card.shell.write(input.as_bytes())?;
                card.output.lock().unwrap().mark_input();
            }
            "terminal.resize" => {
                let size = Dimensions::parse(p)?;
                card.shell.resize(size)?;
                card.output.lock().unwrap().screen.resize(size.cols as usize, size.rows as usize);
            }
            "terminal.close" => card.shell.close(),
            _ => return Err("Unknown terminal action.".into()),
        }
        Ok(json!(true))
    }

    pub(super) fn shutdown(&self) {
        let mut registry = self.0.lock().unwrap();
        registry.closed = true;
        let cards = std::mem::take(&mut registry.by_id);
        drop(registry);
        for card in cards.into_values() {
            card.shell.close();
        }
    }
}

#[cfg(not(any(windows, unix)))]
struct Shell;

#[cfg(not(any(windows, unix)))]
impl Shell {
    fn start(
        _: &Path,
        _: &Path,
        _: &Program,
        _: Dimensions,
        _: Arc<Mutex<Output>>,
    ) -> Result<Self, String> {
        Err("Embedded terminals are not supported on this platform.".into())
    }
    fn write(&self, _: &[u8]) -> Result<(), String> {
        Err("This terminal is closed.".into())
    }
    fn resize(&self, _: Dimensions) -> Result<(), String> {
        Err("This terminal is closed.".into())
    }
    fn close(&self) {}
}

#[cfg(test)]
mod tests;
