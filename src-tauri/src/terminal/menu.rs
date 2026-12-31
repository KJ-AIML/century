//! Reads a terminal agent's choice menu off the visible screen (screen.rs), so Century can show
//! its question and options as buttons and answer with the right keystrokes
//! (docs/team/2026-12-11-loki-terminal-prompts.md).
//!
//! Conservative by design: a menu is only recognised when it is the last thing on the screen
//! (below it: blank lines, borders and key hints only) and has a clear shape:
//!
//! - numbered options `1. Yes` / `2) No` (2..9 of them, in order), with or without a selection
//!   marker (`❯ › > ▶ ●`);
//! - lettered options `a) ...` / `(b) ...`;
//! - a `[y/N]` / `(y/n)` / `(yes/no)` question on the last line;
//! - an unnumbered list with one marked line, under a question or above a "select" key hint;
//! - a row of buttons (`Allow once   Allow always   Reject`) with a left / right hint.
//!
//! Anything else returns None; the caller then falls back to "the last screen lines + a text
//! box" when the old attention heuristic (terminal.rs `detect_attention`) still sees a prompt.

const BORDER: &[char] = &['│', '┃', '║', '|', '╭', '╮', '╰', '╯', '─', '━', '═', '┌', '┐', '└', '┘', '╎', '┆', '▏', '▕', '╌', '┄', '▌', '▐'];
const MARKERS: &[char] = &['❯', '›', '>', '▶', '►', '●', '◉', '➜', '→', '*'];
const UP: &str = "\x1b[A";
const DOWN: &str = "\x1b[B";
const LEFT: &str = "\x1b[D";
const RIGHT: &str = "\x1b[C";

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Style {
    /// Numbered options; `Some(i)` = the marker is on option i (move with arrows), None = type
    /// the number.
    Numbered(Option<usize>),
    Lettered,
    /// `words`: answer `yes` / `no` instead of `y` / `n`.
    YesNo { words: bool },
    /// An unnumbered list; the marker is on option i.
    Marked(usize),
    /// A row of buttons moved with left / right.
    Row,
    /// Options with their key at the right (`Yes, proceed      y`): press the key alone.
    Keyed,
}

/// A first-run trust prompt (KJ, 2026-12-15): the agent will not start until the owner trusts
/// the folder (Claude Code, Codex, Grok) or the hooks it found (Codex). Century never answers it
/// by itself: the request shows "Trust this folder" and the owner's click sends the keys.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Trust {
    Folder,
    Hooks,
}

impl Trust {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Trust::Folder => "folder",
            Trust::Hooks => "hooks",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Choice {
    pub label: String,
    pub description: String,
    /// The letter of a lettered option.
    pub key: Option<char>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Menu {
    pub question: String,
    /// Lines above the question that say what it is about (the command, the file, ...).
    pub detail: Vec<String>,
    pub options: Vec<Choice>,
    pub style: Style,
}

impl Menu {
    /// Identifies the prompt on screen: the same question and options give the same value.
    pub(crate) fn fingerprint(&self) -> String {
        let mut text = self.question.clone();
        for o in &self.options {
            text.push('\u{1f}');
            text.push_str(&o.label);
        }
        text
    }

    /// The keystrokes that choose option `index` from the menu as it is on screen now.
    pub(crate) fn keys(&self, index: usize) -> Option<String> {
        let option = self.options.get(index)?;
        Some(match &self.style {
            Style::Numbered(None) => format!("{}\r", index + 1),
            Style::Numbered(Some(at)) | Style::Marked(at) => {
                let step = if index >= *at { DOWN } else { UP };
                format!("{}\r", step.repeat(index.abs_diff(*at)))
            }
            Style::Lettered => format!("{}\r", option.key?),
            Style::YesNo { words } => match (index, words) {
                (0, false) => "y\r".into(),
                (1, false) => "n\r".into(),
                (0, true) => "yes\r".into(),
                (1, true) => "no\r".into(),
                _ => return None,
            },
            Style::Row => format!("{}{}\r", LEFT.repeat(self.options.len()), RIGHT.repeat(index)),
            Style::Keyed => option.key?.to_string(),
        })
    }

    /// A first-run trust prompt, and the option that trusts.
    pub(crate) fn trust(&self) -> Option<(Trust, usize)> {
        let about = format!("{}\n{}", self.question, self.detail.join("\n")).to_lowercase();
        let starts = |word: &str| self.options.iter().position(|o| o.label.to_lowercase().starts_with(word));
        let folder = ["trust the files", "trust the contents of this directory", "trust the contents of this project", "project you created or one you trust", "trust this folder", "trust this repository"];
        if folder.iter().any(|p| about.contains(p)) {
            // Codex 0.177: "Trust and continue".
            return starts("yes").or_else(|| starts("trust")).map(|i| (Trust::Folder, i));
        }
        if about.contains("hooks") && about.contains("trust") {
            return starts("trust").map(|i| (Trust::Hooks, i));
        }
        None
    }
}

/// A screen line without box borders: (indent after the border, text). A horizontal rule or a
/// box corner row becomes None (a hard break between blocks); a bare `│   │` row is blank.
fn clean(raw: &str) -> Option<(usize, String)> {
    let t = raw.trim();
    if t.is_empty() {
        return Some((0, String::new()));
    }
    if t.chars().all(|c| BORDER.contains(&c) || c == ' ') {
        let rule = t.chars().any(|c| !matches!(c, '│' | '┃' | '║' | '|' | '▏' | '▕' | '▌' | '▐' | ' '));
        return if rule { None } else { Some((0, String::new())) };
    }
    let mut rest = raw.trim_end().trim_end_matches(|c: char| BORDER.contains(&c) || c == ' ');
    loop {
        let t = rest.trim_start_matches(' ');
        match t.chars().next() {
            Some(c) if BORDER.contains(&c) => rest = &t[c.len_utf8()..],
            _ => break,
        }
    }
    let indent = rest.len() - rest.trim_start_matches(' ').len();
    Some((indent, rest.trim().to_owned()))
}

fn is_hint(line: &str) -> bool {
    let low = line.to_lowercase();
    [
        "esc to", "enter to", "to confirm", "to cancel", "to select", "to navigate", "tab to", "press enter",
        "↑/↓", "↑↓", "arrow keys", "ctrl+", "? for shortcuts", "enter confirm", "enter continue", "esc back", "← →",
    ]
    .iter()
    .any(|h| low.contains(h))
}

/// `❯ 1. Yes` → (marker, 1, "Yes").
fn numbered(text: &str) -> Option<(bool, usize, String)> {
    let (marked, rest) = strip_marker(text);
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() || digits.len() > 2 {
        return None;
    }
    let after = &rest[digits.len()..];
    let label = after.strip_prefix(". ").or_else(|| after.strip_prefix(") "))?.trim();
    if label.is_empty() {
        return None;
    }
    Some((marked, digits.parse().ok()?, label.to_owned()))
}

/// `a) keep ours` / `(b) keep theirs` → ('a', "keep ours").
fn lettered(text: &str) -> Option<(bool, char, String)> {
    let (marked, rest) = strip_marker(text);
    let rest = rest.strip_prefix('(').unwrap_or(rest);
    let mut chars = rest.chars();
    let letter = chars.next().filter(|c| c.is_ascii_lowercase())?;
    let label = chars.as_str().strip_prefix(") ")?.trim();
    (!label.is_empty()).then(|| (marked, letter, label.to_owned()))
}

fn strip_marker(text: &str) -> (bool, &str) {
    match text.chars().next() {
        Some(c) if MARKERS.contains(&c) => {
            let rest = text[c.len_utf8()..].trim_start();
            (true, rest)
        }
        _ => (false, text),
    }
}

/// Removes a trailing key hint such as ` (y)`, ` (esc)` or ` (shift+tab)` from a label.
fn tidy(label: &str) -> String {
    let t = label.trim();
    if let (Some(open), true) = (t.rfind(" ("), t.ends_with(')')) {
        let inner = &t[open + 2..t.len() - 1];
        if inner.len() <= 12 && (inner.len() == 1 || inner == "esc" || inner.contains('+')) {
            return t[..open].trim_end().to_owned();
        }
    }
    t.to_owned()
}

struct Line {
    indent: usize,
    text: String,
    /// A border-only row (a hard break between blocks).
    hard: bool,
}

fn lines_of(screen: &[String]) -> Vec<Line> {
    screen
        .iter()
        .map(|raw| match clean(raw) {
            Some((indent, text)) => Line { indent, text, hard: false },
            None => Line { indent: 0, text: String::new(), hard: true },
        })
        .collect()
}

/// The question and context above line `first` (exclusive).
fn heading(lines: &[Line], first: usize) -> (String, Vec<String>) {
    let mut above = Vec::new();
    let mut blanks = 0;
    let mut i = first;
    while i > 0 && above.len() < 8 {
        i -= 1;
        let line = &lines[i];
        if line.hard && !above.is_empty() {
            break;
        }
        if line.text.is_empty() || line.hard {
            blanks += 1;
            if blanks >= 2 && !above.is_empty() {
                break;
            }
            continue;
        }
        blanks = 0;
        if line.text.starts_with('←') || is_hint(&line.text) {
            continue;
        }
        above.push(line.text.clone());
    }
    above.reverse();
    // A question followed by more text on its line (Codex: "Do you trust the contents of this
    // directory? Working with untrusted contents …") keeps only the question.
    let mid = |l: &String| l.find("? ").map(|at| l[..=at].to_owned());
    let pick = above.iter().rposition(|l| l.ends_with('?'))
        .or_else(|| above.iter().rposition(|l| mid(l).is_some()))
        .or_else(|| above.iter().rposition(|l| l.ends_with(':')))
        .or(above.len().checked_sub(1));
    match pick {
        Some(at) => {
            let question = if above[at].ends_with('?') { above[at].clone() } else { mid(&above[at]).unwrap_or_else(|| above[at].clone()) };
            let mut detail: Vec<String> = above[..at].to_vec();
            detail.extend(above[at + 1..].iter().cloned());
            if detail.len() > 6 {
                detail.drain(..detail.len() - 6);
            }
            (question, detail)
        }
        None => (String::new(), Vec::new()),
    }
}

/// The menu at the bottom of `screen` (the visible rows, top to bottom), if any.
pub(crate) fn parse(screen: &[String]) -> Option<Menu> {
    let lines = lines_of(screen);
    let mut bottom = lines.len();
    while bottom > 0 && lines[bottom - 1].text.is_empty() {
        bottom -= 1;
    }
    if bottom == 0 {
        return None;
    }
    // A status line at the right, right under the menu's keys (Agy: `auto · Gemini Neon · high`).
    if let Some(keys) = (0..bottom - 1).rev().take(3).find(|&i| !lines[i].text.is_empty()) {
        let low = lines[keys].text.to_lowercase();
        if low.contains("navigate") && low.contains("confirm") && lines[bottom - 1].indent > lines[keys].indent + 10 {
            bottom = keys + 1;
        }
    }
    // A row of buttons carries its own key hint on the same line.
    if let Some(menu) = button_row(&lines, bottom) {
        return Some(menu);
    }
    // The last line with content that is not a key hint.
    let mut saw_hint = false;
    while bottom > 0 {
        let l = &lines[bottom - 1];
        if l.text.is_empty() {
            bottom -= 1;
        } else if is_hint(&l.text) && numbered(&l.text).is_none() {
            saw_hint = true;
            bottom -= 1;
        } else {
            break;
        }
    }
    if bottom == 0 {
        return None;
    }
    yes_no(&lines, bottom)
        .or_else(|| numbered_menu(&lines, bottom))
        .or_else(|| lettered_menu(&lines, bottom))
        .or_else(|| marked_menu(&lines, bottom, saw_hint))
        .or_else(|| keyed_menu(&lines, bottom))
        .filter(|m| m.options.len() >= 2 && m.options.iter().all(|o| !o.label.is_empty()))
}

fn yes_no(lines: &[Line], bottom: usize) -> Option<Menu> {
    let line = &lines[bottom - 1].text;
    let low = line.to_lowercase();
    let trimmed = low.trim_end_matches(|c: char| matches!(c, ' ' | ':' | '?' | '>'));
    let words = ["(yes/no)", "[yes/no]"].iter().any(|t| trimmed.ends_with(t));
    let letters = ["[y/n]", "(y/n)"].iter().any(|t| trimmed.ends_with(t));
    if !words && !letters {
        return None;
    }
    let cut = line.rfind(['[', '(']).unwrap_or(line.len());
    let question = line[..cut].trim().to_owned();
    let detail: Vec<String> = lines[..bottom - 1]
        .iter()
        .rev()
        .take_while(|l| !l.hard)
        .find(|l| !l.text.is_empty())
        .map(|l| l.text.clone())
        .filter(|t| t != &question)
        .into_iter()
        .collect();
    let (yes, no) = if words { ("Yes", "No") } else { ("Yes (y)", "No (n)") };
    Some(Menu {
        question: if question.is_empty() { "Continue?".into() } else { question },
        detail,
        options: vec![
            Choice { label: yes.into(), description: String::new(), key: None },
            Choice { label: no.into(), description: String::new(), key: None },
        ],
        style: Style::YesNo { words },
    })
}

/// Line `i` is the rest of the line above it, which the agent wrapped at the edge of the screen (Agy
/// starts it at the left edge): its first word would not have fitted there.
fn wraps(lines: &[Line], i: usize) -> bool {
    let wide = |l: &Line| l.indent + l.text.chars().count();
    let edge = lines.iter().map(wide).max().unwrap_or(0);
    let word = lines[i].text.split_whitespace().next().map_or(0, |w| w.chars().count());
    i > 0 && word > 0 && edge >= 40 && !lines[i - 1].text.is_empty() && (wide(&lines[i - 1]) + 1 + word) * 10 >= edge * 9
}

/// A label and the wrapped lines below it as one text. A word broken at its hyphen stays one word.
fn unwrapped(label: &str, rest: &[String]) -> String {
    rest.iter().fold(label.to_owned(), |all, part| if all.ends_with('-') { all + part } else { all + " " + part })
}

/// Option lines from `bottom` upwards, with description lines in between. Returns the index
/// of the first option line and the options in screen order with (marker, number, letter).
fn option_block<F>(lines: &[Line], bottom: usize, matcher: F) -> Option<(usize, Vec<(bool, Choice)>)>
where
    F: Fn(&str) -> Option<(bool, Choice)>,
{
    // The last option, allowing a select prompt (`#?`, `Choice:`) or its descriptions below.
    let mut end = bottom;
    let mut tail_desc = Vec::new();
    while end > 0 {
        let line = &lines[end - 1];
        if matcher(&line.text).is_some() {
            break;
        }
        let low = line.text.to_lowercase();
        let select_prompt = end == bottom
            && (line.text == "#?" || ["choice:", "choose:", "select:", "enter choice", "enter a number", "your choice"].iter().any(|p| low.starts_with(p)));
        if select_prompt {
            end -= 1;
            continue;
        }
        // Descriptions under the last option are indented deeper than it.
        if line.text.is_empty() || line.hard {
            end -= 1;
            if bottom - end > 3 {
                return None;
            }
            continue;
        }
        tail_desc.push(end - 1);
        end -= 1;
        if tail_desc.len() > 2 {
            return None;
        }
    }
    if end == 0 {
        return None;
    }
    let last_option = end - 1;
    let deeper = tail_desc.iter().all(|&d| lines[d].indent > lines[last_option].indent);
    if !deeper && !tail_desc.iter().all(|&d| wraps(lines, d)) {
        return None;
    }
    let mut options = Vec::new();
    let tail: Vec<String> = tail_desc.iter().rev().map(|&i| lines[i].text.clone()).collect();
    // `rest`: the wrapped lines of a label.
    let (mut descs, mut rest) = if deeper { (tail, Vec::new()) } else { (Vec::new(), tail) };
    let mut i = end;
    let mut first = end;
    let mut gap = 0;
    while i > 0 {
        let line = &lines[i - 1];
        if let Some((marked, mut choice)) = matcher(&line.text) {
            choice.description = descs.join(" ");
            choice.label = unwrapped(&choice.label, &rest);
            descs.clear();
            rest.clear();
            options.push((marked, choice));
            first = i - 1;
            gap = 0;
        } else if line.hard {
            break;
        } else if line.text.is_empty() {
            gap += 1;
            if gap > 1 {
                break;
            }
        } else if gap == 0 && !options.is_empty() && line.indent > lines[first].indent && descs.len() < 3 {
            // A description under the option above, indented deeper than the options.
            descs.insert(0, line.text.clone());
        } else if gap == 0 && !options.is_empty() && descs.is_empty() && rest.len() < 3 && wraps(lines, i - 1) {
            rest.insert(0, line.text.clone());
        } else {
            break;
        }
        i -= 1;
    }
    options.reverse();
    Some((first, options))
}

fn numbered_menu(lines: &[Line], bottom: usize) -> Option<Menu> {
    let mut numbers = Vec::new();
    let (first, block) = option_block(lines, bottom, |t| {
        numbered(t).map(|(marked, _, label)| (marked, Choice { label: tidy(&label), description: String::new(), key: None }))
    })?;
    for i in first..bottom {
        if let Some((_, n, _)) = numbered(&lines[i].text) {
            numbers.push(n);
        }
    }
    if block.len() < 2 || block.len() > 9 || numbers != (1..=block.len()).collect::<Vec<_>>() {
        return None;
    }
    let marked: Vec<usize> = block.iter().enumerate().filter(|(_, (m, _))| *m).map(|(i, _)| i).collect();
    let (question, detail) = heading(lines, first);
    // Without a marker, only a question or a select prompt makes a numbered list a menu
    // (an agent's numbered answer above its input box is not one).
    let prompt_below = (first..bottom).any(|i| {
        let low = lines[i].text.to_lowercase();
        lines[i].text == "#?" || low.starts_with("choice") || low.starts_with("enter") || low.starts_with("select")
    });
    if marked.len() > 1 || (marked.is_empty() && !question.ends_with('?') && !prompt_below) {
        return None;
    }
    Some(Menu {
        question: if question.is_empty() { "Choose an option".into() } else { question },
        detail,
        options: block.into_iter().map(|(_, c)| c).collect(),
        style: Style::Numbered(marked.first().copied()),
    })
}

fn lettered_menu(lines: &[Line], bottom: usize) -> Option<Menu> {
    let (first, block) = option_block(lines, bottom, |t| {
        lettered(t).map(|(marked, key, label)| (marked, Choice { label: tidy(&label), description: String::new(), key: Some(key) }))
    })?;
    let keys: Vec<char> = block.iter().filter_map(|(_, c)| c.key).collect();
    let expected: Vec<char> = ('a'..='z').take(block.len()).collect();
    if block.len() < 2 || keys != expected {
        return None;
    }
    let (question, detail) = heading(lines, first);
    if !(question.ends_with('?') || question.ends_with(':')) {
        return None;
    }
    Some(Menu { question, detail, options: block.into_iter().map(|(_, c)| c).collect(), style: Style::Lettered })
}

fn marked_menu(lines: &[Line], bottom: usize, saw_hint: bool) -> Option<Menu> {
    // A contiguous run of lines ending at `bottom`, one starting with a marker, the others
    // indented to the same text column.
    let mut start = bottom;
    while start > 0 && !lines[start - 1].text.is_empty() && !lines[start - 1].hard && bottom - start < 12 {
        start -= 1;
    }
    let run = &lines[start..bottom];
    let marked: Vec<usize> = run.iter().enumerate().filter(|(_, l)| strip_marker(&l.text).0 && l.text.chars().nth(1) == Some(' ')).map(|(i, _)| i).collect();
    if marked.len() != 1 {
        return None;
    }
    let at = marked[0];
    let marker_line = &run[at];
    let column = marker_line.indent + marker_line.text.chars().next()?.len_utf8().min(1) + 1;
    // Options share the marker line's text column; the question sits above them.
    let mut first = at;
    while first > 0 && run[first - 1].indent == column {
        first -= 1;
    }
    let mut last = at;
    while last + 1 < run.len() && run[last + 1].indent == column {
        last += 1;
    }
    if last + 1 != run.len() || last - first + 1 < 2 {
        return None;
    }
    let (question, detail) = heading(lines, start + first);
    if !(question.ends_with('?') || saw_hint) {
        return None;
    }
    let options = run[first..=last]
        .iter()
        .map(|l| Choice { label: tidy(strip_marker(&l.text).1), description: String::new(), key: None })
        .collect();
    Some(Menu { question, detail, options, style: Style::Marked(at - first) })
}

/// `Yes, proceed            y` → ("Yes, proceed", 'y').
fn keyed(text: &str) -> Option<(String, char)> {
    let at = text.rfind("  ")?;
    let label = text[..at].trim();
    let mut key = text[at..].trim().chars();
    let k = key.next().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())?;
    let words = label.split_whitespace().count();
    (key.next().is_none() && (1..=6).contains(&words) && label.chars().any(char::is_alphabetic)).then(|| (label.to_owned(), k))
}

/// Grok's trust prompt: options with their key at the right, under a question. A footer line
/// (Grok's version) may sit far below them.
fn keyed_menu(lines: &[Line], bottom: usize) -> Option<Menu> {
    let mut end = bottom;
    let mut footer = 0;
    let mut gap = 0;
    while end > 0 && keyed(&lines[end - 1].text).is_none() {
        if bottom - end > 20 {
            return None;
        }
        if lines[end - 1].text.is_empty() {
            gap += 1;
        } else {
            footer += 1;
            gap = 0;
            if footer > 1 {
                return None;
            }
        }
        end -= 1;
    }
    if footer > 0 && gap < 2 {
        return None;
    }
    let mut first = end;
    while first > 0 && keyed(&lines[first - 1].text).is_some() {
        first -= 1;
    }
    let options: Vec<Choice> = lines[first..end]
        .iter()
        .filter_map(|l| keyed(&l.text))
        .map(|(label, key)| Choice { label, description: String::new(), key: Some(key) })
        .collect();
    let mut keys: Vec<char> = options.iter().filter_map(|o| o.key).collect();
    keys.sort_unstable();
    keys.dedup();
    if !(2..=6).contains(&options.len()) || keys.len() != options.len() {
        return None;
    }
    let (question, detail) = heading(lines, first);
    question.ends_with('?').then_some(Menu { question, detail, options, style: Style::Keyed })
}

fn button_row(lines: &[Line], bottom: usize) -> Option<Menu> {
    let last = &lines[bottom - 1].text;
    let low = last.to_lowercase();
    if !(low.contains("allow") && (low.contains("reject") || low.contains("deny"))) {
        return None;
    }
    let labels: Vec<String> = last
        .split("  ")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take_while(|s| !is_hint(s) && !s.starts_with('←') && !s.to_lowercase().starts_with("enter"))
        .map(str::to_owned)
        .collect();
    if !(2..=4).contains(&labels.len()) || labels.iter().any(|l| l.split_whitespace().count() > 4) {
        return None;
    }
    let trim = |t: &str| t.trim_start_matches(['△', '!', '⚠', '→', ' ']).to_owned();
    let (question, detail) = heading(lines, bottom - 1);
    Some(Menu {
        question: trim(&question),
        detail: detail.iter().map(|d| trim(d)).collect(),
        options: labels.into_iter().map(|label| Choice { label, description: String::new(), key: None }).collect(),
        style: Style::Row,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(text: &str) -> Vec<String> {
        text.lines().map(str::to_owned).collect()
    }

    fn fixture(name: &str) -> Option<Menu> {
        let text = match name {
            "claude-permission" => include_str!("fixtures/claude-permission.txt"),
            "claude-permission-rule" => include_str!("fixtures/claude-permission-rule.txt"),
            "claude-trust" => include_str!("fixtures/claude-trust.txt"),
            "claude-ask" => include_str!("fixtures/claude-ask.txt"),
            "codex-cli" => include_str!("fixtures/codex-cli.txt"),
            "codex-trust" => include_str!("fixtures/codex-trust.txt"),
            "codex-trust-access" => include_str!("fixtures/codex-trust-access.txt"),
            "claude-trust-folder" => include_str!("fixtures/claude-trust-folder.txt"),
            "codex-hooks" => include_str!("fixtures/codex-hooks.txt"),
            "grok-trust" => include_str!("fixtures/grok-trust.txt"),
            "agy" => include_str!("fixtures/agy.txt"),
            "agy-wrapped" => include_str!("fixtures/agy-wrapped.txt"),
            "grok" => include_str!("fixtures/grok.txt"),
            "opencode" => include_str!("fixtures/opencode.txt"),
            "pi" => include_str!("fixtures/pi.txt"),
            "shell-select" => include_str!("fixtures/shell-select.txt"),
            "lettered" => include_str!("fixtures/lettered.txt"),
            "negative-agent-list" => include_str!("fixtures/negative-agent-list.txt"),
            "negative-build" => include_str!("fixtures/negative-build.txt"),
            "unparsed-attention" => include_str!("fixtures/unparsed-attention.txt"),
            _ => unreachable!(),
        };
        parse(&screen(text))
    }

    fn labels(m: &Menu) -> Vec<&str> {
        m.options.iter().map(|o| o.label.as_str()).collect()
    }

    #[test]
    fn claude_code_permission_trust_and_question_menus() {
        let m = fixture("claude-permission").unwrap();
        assert_eq!(m.question, "Do you want to proceed?");
        assert_eq!(m.detail, vec!["Bash command", "git push origin main", "Push the release branch to origin"]);
        assert_eq!(labels(&m), vec!["Yes", "Yes, and don't ask again for git push commands in /Users/kj/century", "No, and tell Claude what to do differently"]);
        assert_eq!(m.style, Style::Numbered(Some(0)));
        assert_eq!(m.keys(0).unwrap(), "\r");
        assert_eq!(m.keys(2).unwrap(), "\x1b[B\x1b[B\r");

        let m = fixture("claude-permission-rule").unwrap();
        assert_eq!(m.question, "Do you want to make this edit to lib.rs?");
        assert_eq!(m.style, Style::Numbered(Some(1)));
        assert_eq!(labels(&m)[1], "Yes, allow all edits during this session");
        assert_eq!(m.keys(0).unwrap(), "\x1b[A\r");

        let m = fixture("claude-trust").unwrap();
        assert_eq!(m.question, "Do you trust the files in this folder?");
        assert_eq!(labels(&m), vec!["Yes, proceed", "No, exit"]);
        assert!(m.detail.iter().any(|d| d == "/Users/kj/projects/century"));

        let m = fixture("claude-ask").unwrap();
        assert_eq!(m.question, "Which database should the service use?");
        assert_eq!(labels(&m), vec!["Postgres", "SQLite", "Type something."]);
        assert_eq!(m.options[0].description, "Relational, strong consistency, needs a server");
        assert_eq!(m.options[1].description, "One file, embedded, no server");
        assert_eq!(m.keys(1).unwrap(), "\x1b[B\r");
    }

    #[test]
    fn codex_agy_grok_opencode_and_pi_prompts() {
        let m = fixture("codex-cli").unwrap();
        assert_eq!(m.question, "Would you like to run the following command?");
        assert!(m.detail.contains(&"$ git push origin main".to_owned()), "{:?}", m.detail);
        assert_eq!(labels(&m), vec!["Yes, proceed", "Yes, and don't ask again for this command", "No, and tell Codex what to do differently"]);
        assert_eq!(m.style, Style::Numbered(Some(0)));

        let m = fixture("codex-trust").unwrap();
        assert_eq!(m.question, "Do you trust the contents of this directory?");
        assert_eq!(labels(&m), vec!["Yes, continue", "No, quit"]);
        assert_eq!(m.style, Style::Numbered(Some(0)));

        let m = fixture("agy").unwrap();
        assert_eq!(m.question, "Allow execution of: 'npm'?");
        assert_eq!(labels(&m), vec!["Yes, allow once", "Yes, allow always ...", "No, suggest changes"]);
        assert!(m.detail.contains(&"npm test".to_owned()));

        let m = fixture("grok").unwrap();
        assert_eq!(m.question, "Allow this command?");
        assert_eq!(labels(&m), vec!["Allow once", "Allow for this session", "Deny"]);
        assert_eq!(m.style, Style::Marked(0));
        assert_eq!(m.keys(2).unwrap(), "\x1b[B\x1b[B\r");

        let m = fixture("opencode").unwrap();
        assert_eq!(labels(&m), vec!["Allow once", "Allow always", "Reject"]);
        assert_eq!(m.question, "Bash: git push origin main");
        assert_eq!(m.keys(1).unwrap(), "\x1b[D\x1b[D\x1b[D\x1b[C\r");

        let m = fixture("pi").unwrap();
        assert_eq!(m.question, "Continue?");
        assert_eq!(m.detail, vec!["Run command: npm run build"]);
        assert_eq!(m.keys(0).unwrap(), "y\r");
        assert_eq!(m.keys(1).unwrap(), "n\r");
    }

    #[test]
    fn first_run_trust_prompts_from_real_screens() {
        // Captured on 2026-12-14 by tests/live-cli (agents started on call in a new Space folder).
        let m = fixture("claude-trust-folder").unwrap();
        assert_eq!(m.question, "Quick safety check: Is this a project you created or one you trust?");
        assert_eq!(labels(&m), vec!["No, exit", "Yes, I trust this folder"]);
        assert_eq!(m.style, Style::Marked(0));
        assert_eq!(m.trust(), Some((Trust::Folder, 1)));
        assert_eq!(m.keys(1).unwrap(), "\x1b[B\r");

        let m = fixture("codex-hooks").unwrap();
        assert_eq!(labels(&m), vec!["Review hooks", "Trust all and continue", "Continue without trusting (hooks won't run)"]);
        assert!(m.detail.iter().any(|d| d == "3 hooks are new or changed."), "{:?}", m.detail);
        assert_eq!(m.trust(), Some((Trust::Hooks, 1)));
        assert_eq!(m.keys(1).unwrap(), "\x1b[B\r");
        assert_eq!(m.keys(2).unwrap(), "\x1b[B\x1b[B\r");

        let m = fixture("codex-trust").unwrap();
        assert_eq!(m.trust(), Some((Trust::Folder, 0)));
        assert_eq!(m.keys(0).unwrap(), "\r");
        let m = fixture("claude-trust").unwrap();
        assert_eq!(m.trust(), Some((Trust::Folder, 0)));

        let m = fixture("grok-trust").unwrap();
        assert_eq!(m.question, "Do you trust the contents of this directory?");
        assert_eq!(labels(&m), vec!["Yes, proceed", "No, quit"]);
        assert_eq!(m.style, Style::Keyed);
        assert_eq!(m.trust(), Some((Trust::Folder, 0)));
        assert_eq!(m.keys(0).unwrap(), "y");
        assert_eq!(m.keys(1).unwrap(), "n");

        // Codex 0.177.4 in a folder it has not seen (2026-12-28). Not recognised, the wake line was
        // typed into it.
        let m = fixture("codex-trust-access").unwrap();
        assert_eq!(m.question, "Trust this folder?");
        assert_eq!(labels(&m), vec!["Trust and continue", "Back to Agent Command Center"]);
        assert_eq!(m.trust(), Some((Trust::Folder, 0)));
        assert_eq!(m.keys(0).unwrap(), "\r");

        // Agy in a narrow terminal, with a blank line above its status line.
        let m = parse(&screen("Do you trust the contents of this project?\n\n> Yes, I trust this folder\n  No, exit\n\n  ↑/↓ Navigate · enter Confirm\n\n                    auto · Gemini Neon · high")).unwrap();
        assert_eq!(labels(&m), vec!["Yes, I trust this folder", "No, exit"]);
        assert_eq!(m.trust(), Some((Trust::Folder, 0)));

        // Permission menus are not trust prompts.
        for name in ["claude-permission", "codex-cli", "agy", "grok", "opencode", "pi"] {
            assert_eq!(fixture(name).unwrap().trust(), None, "{name}");
        }
        // A keyed list needs a question and its keys; a footer must stand apart.
        assert_eq!(parse(&screen("Totals\nBuilt files      3\nWarnings         0")), None);
        assert_eq!(parse(&screen("Continue?\nYes, proceed      y\nNo, quit      n\nfooter")), None);
        assert_eq!(parse(&screen("Continue?\nYes      y\nAlso yes      y")), None);
    }

    #[test]
    fn shell_menus_and_lettered_choices() {
        let m = fixture("shell-select").unwrap();
        assert_eq!(m.question, "Where should this build go?");
        assert_eq!(labels(&m), vec!["staging", "production", "cancel"]);
        assert_eq!(m.style, Style::Numbered(None));
        assert_eq!(m.keys(1).unwrap(), "2\r");

        let m = fixture("lettered").unwrap();
        assert_eq!(labels(&m), vec!["keep ours", "keep theirs", "open the merge tool"]);
        assert_eq!(m.keys(2).unwrap(), "c\r");
        let m = parse(&screen("Proceed with deployment? (yes/no)")).unwrap();
        assert_eq!(m.keys(0).unwrap(), "yes\r");
    }

    /// Agy wraps a long option at the edge of the screen and starts its second line at the left edge.
    #[test]
    fn options_wrapped_at_the_edge_are_one_option() {
        let m = fixture("agy-wrapped").unwrap();
        assert_eq!(m.question, "Run this command?");
        assert_eq!(m.style, Style::Numbered(Some(0)));
        assert_eq!(labels(&m), vec![
            "Yes, run command",
            "Yes, and always allow in this conversation for commands that start with 'century-board reply b57875de-5504-418d-b0b9-e4511e698df0 --body \"@Gammy รันตรวจแ...'",
            "Yes, and always allow for commands that start with 'century-board reply b57875de-5504-418d-b0b9-e4511e698df0 --body \"@Gammy รันตรวจแ...' (Persist to settings.json)",
            "No, cancel",
        ]);
        assert_eq!(m.keys(3).unwrap(), "\x1b[B\x1b[B\x1b[B\r");
        // The last option can be the long one.
        let last = parse(&screen("Run this command for the whole team right now?\n> 1. Yes\n  2. No, and tell the agent what it should do instead\nof this")).unwrap();
        assert_eq!(labels(&last)[1], "No, and tell the agent what it should do instead of this");
        // Text at the left edge under a short line is not a part of the option.
        assert_eq!(parse(&screen("Which of these two should I take for the next release?\n> 1. A\n  2. B\nThen I went on with the work")), None);
    }

    #[test]
    fn no_false_menus_from_agent_answers_or_build_output() {
        assert_eq!(fixture("negative-agent-list"), None);
        assert_eq!(fixture("negative-build"), None);
        assert_eq!(fixture("unparsed-attention"), None);
        assert_eq!(parse(&screen("1. Install dependencies\n2. Build release binary")), None);
        assert_eq!(parse(&screen("")), None);
        assert_eq!(parse(&screen("Which one?\n> only one option")), None);
        // Two markers: not a single selection.
        assert_eq!(parse(&screen("Pick?\n❯ 1. A\n❯ 2. B")), None);
        // Out of order numbers.
        assert_eq!(parse(&screen("Pick?\n1. A\n3. B")), None);
    }

    #[test]
    fn fingerprint_changes_with_the_prompt_and_labels_lose_key_hints() {
        let a = fixture("claude-permission").unwrap();
        let b = fixture("codex-cli").unwrap();
        assert_ne!(a.fingerprint(), b.fingerprint());
        assert_eq!(a.fingerprint(), fixture("claude-permission").unwrap().fingerprint());
        assert_eq!(tidy("Yes, proceed (y)"), "Yes, proceed");
        assert_eq!(tidy("Allow all (shift+tab)"), "Allow all");
        assert_eq!(tidy("Use (beta) mode"), "Use (beta) mode");
    }
}
