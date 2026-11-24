use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows::Shell;

const OUTPUT_HISTORY: usize = 512 * 1024;
const READ_BATCH: usize = 64 * 1024;
const INPUT_BATCH: usize = 64 * 1024;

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

/// What an embedded terminal runs: a card's PowerShell, or a session's agent CLI.
pub(super) enum Program {
    Shell { task: String },
    /// `app` and `args` are null-terminated wide strings from `native_console::launch`.
    #[cfg_attr(not(windows), allow(dead_code))]
    Agent { app: Vec<u16>, args: Vec<u16>, session: String, run: String },
}

#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    end: u64,
    eof: bool,
}

impl Output {
    fn append(&mut self, data: &[u8]) {
        self.end += data.len() as u64;
        if data.len() >= OUTPUT_HISTORY {
            self.bytes.clear();
            self.bytes.extend(&data[data.len() - OUTPUT_HISTORY..]);
        } else {
            let discard = (self.bytes.len() + data.len()).saturating_sub(OUTPUT_HISTORY);
            self.bytes.drain(..discard);
            self.bytes.extend(data);
        }
    }

    fn read(&self, after: u64) -> Result<Value, String> {
        if after > self.end {
            return Err("The terminal cursor is ahead of its output.".into());
        }
        let start = self.end - self.bytes.len() as u64;
        let offset = after.saturating_sub(start) as usize;
        let count = (self.bytes.len() - offset).min(READ_BATCH);
        let chunk: Vec<_> = self.bytes.range(offset..offset + count).copied().collect();
        let next = start + (offset + count) as u64;
        Ok(json!({
            "data":STANDARD.encode(chunk), "next":next, "truncated":after < start,
            "exited":self.eof && next == self.end
        }))
    }
}

struct CardTerminal {
    task: String,
    output: Arc<Mutex<Output>>,
    shell: Shell,
}

#[derive(Default)]
struct Registry {
    by_id: HashMap<String, Arc<CardTerminal>>,
    closed: bool,
}

#[derive(Default)]
pub(super) struct Terminals(Mutex<Registry>);

impl Terminals {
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
        let output = Arc::new(Mutex::new(Output::default()));
        let shell = Shell::start(cwd, db, program, size, output.clone())?;
        let id = Uuid::new_v4().to_string();
        let card = Arc::new(CardTerminal {
            task: task.to_owned(),
            output,
            shell,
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
            }
            "terminal.resize" => card.shell.resize(Dimensions::parse(p)?)?,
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

#[cfg(not(windows))]
struct Shell;

#[cfg(not(windows))]
impl Shell {
    fn start(
        _: &Path,
        _: &Path,
        _: &Program,
        _: Dimensions,
        _: Arc<Mutex<Output>>,
    ) -> Result<Self, String> {
        Err("Embedded terminals require Windows ConPTY.".into())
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
