//! A small VT screen model for prompt detection (docs/team/2026-12-11-loki-terminal-prompts.md).
//!
//! Terminal agents (Claude Code, Codex, Agy, Grok, OpenCode, Pi) draw their choice menus with
//! cursor moves and repaints, so the plain-text tail of the byte stream is a jumble of frames.
//! This keeps what is *visible* instead: a grid the size of the terminal, fed every output
//! byte, that understands the sequences those TUIs use (cursor position and motion, erase,
//! insert / delete, scroll regions, the alternate screen, save / restore). Colours and other
//! attributes are ignored. It never answers the terminal (no device reports): it only reads.

const MAX_PARAMS: usize = 16;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum State {
    Ground,
    Escape,
    /// ESC ( / ) / * / + / # / % : one more byte selects a character set or test.
    Charset,
    Csi,
    /// OSC, DCS, SOS, PM or APC: skipped until BEL or ST.
    String,
    StringEscape,
}

#[derive(Clone)]
pub(super) struct Screen {
    cols: usize,
    rows: usize,
    grid: Vec<Vec<String>>,
    saved_main: Option<Vec<Vec<String>>>,
    x: usize,
    y: usize,
    /// The last column was written: the next printable character wraps first.
    wrap_next: bool,
    saved: (usize, usize),
    top: usize,
    bottom: usize,
    state: State,
    params: Vec<u32>,
    private: bool,
    utf8: Vec<u8>,
}

impl Default for Screen {
    fn default() -> Self {
        Self::new(120, 32)
    }
}

fn blank_row(cols: usize) -> Vec<String> {
    vec![String::new(); cols]
}

/// Zero-width marks that combine with the previous cell (Latin accents, Thai vowels and tones,
/// variation selectors, joiners).
fn combining(c: char) -> bool {
    matches!(c as u32,
        0x0300..=0x036F | 0x0E31 | 0x0E34..=0x0E3A | 0x0E47..=0x0E4E | 0x200B..=0x200F
        | 0xFE00..=0xFE0F | 0x20D0..=0x20FF)
}

/// Characters a terminal draws two cells wide (CJK, Hangul, full-width forms, most emoji).
fn wide(c: char) -> bool {
    matches!(c as u32,
        0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF
        | 0xFE30..=0xFE4F | 0xFF00..=0xFF60 | 0xFFE0..=0xFFE6 | 0x1F300..=0x1F64F
        | 0x1F900..=0x1F9FF | 0x20000..=0x3FFFD)
}

impl Screen {
    pub(super) fn new(cols: usize, rows: usize) -> Self {
        let (cols, rows) = (cols.clamp(1, 1000), rows.clamp(1, 500));
        Self {
            cols,
            rows,
            grid: vec![blank_row(cols); rows],
            saved_main: None,
            x: 0,
            y: 0,
            wrap_next: false,
            saved: (0, 0),
            top: 0,
            bottom: rows - 1,
            state: State::Ground,
            params: Vec::new(),
            private: false,
            utf8: Vec::new(),
        }
    }

    pub(super) fn resize(&mut self, cols: usize, rows: usize) {
        let (cols, rows) = (cols.clamp(1, 1000), rows.clamp(1, 500));
        if cols == self.cols && rows == self.rows {
            return;
        }
        for row in self.grid.iter_mut() {
            row.resize(cols, String::new());
        }
        // Keep the bottom of the screen (where prompts are) when it shrinks.
        if rows < self.grid.len() {
            let drop = self.grid.len() - rows;
            self.grid.drain(..drop);
            self.y = self.y.saturating_sub(drop);
        }
        while self.grid.len() < rows {
            self.grid.push(blank_row(cols));
        }
        self.cols = cols;
        self.rows = rows;
        self.top = 0;
        self.bottom = rows - 1;
        self.x = self.x.min(cols - 1);
        self.y = self.y.min(rows - 1);
        self.wrap_next = false;
        self.saved_main = None;
    }

    /// The visible rows as text, right-trimmed. A cell nothing was drawn in is a space (TUIs
    /// such as Claude Code move the cursor over the gaps between words), except the right half
    /// of a wide character.
    pub(super) fn lines(&self) -> Vec<String> {
        self.grid
            .iter()
            .map(|row| {
                let mut text = String::with_capacity(row.len());
                for (i, cell) in row.iter().enumerate() {
                    if !cell.is_empty() {
                        text.push_str(cell);
                    } else if !(i > 0 && row[i - 1].chars().next().is_some_and(wide)) {
                        text.push(' ');
                    }
                }
                text.trim_end().to_owned()
            })
            .collect()
    }

    /// Columns and rows.
    pub(super) fn size(&self) -> (usize, usize) {
        (self.cols, self.rows)
    }

    /// The cursor as a terminal reports it (1-based row, column).
    pub(super) fn cursor(&self) -> (usize, usize) {
        (self.y + 1, self.x + 1)
    }

    pub(super) fn feed(&mut self, data: &[u8]) {
        for &b in data {
            self.byte(b);
        }
    }

    fn byte(&mut self, b: u8) {
        match self.state {
            State::Ground => self.ground(b),
            State::Escape => self.escape(b),
            State::Charset => self.state = State::Ground,
            State::Csi => self.csi(b),
            State::String => match b {
                0x07 => self.state = State::Ground,
                0x1b => self.state = State::StringEscape,
                _ => {}
            },
            State::StringEscape => {
                self.state = if b == b'\\' { State::Ground } else { State::String };
            }
        }
    }

    fn ground(&mut self, b: u8) {
        if !self.utf8.is_empty() || b >= 0x80 {
            if b < 0x80 || (b & 0xC0 == 0xC0 && !self.utf8.is_empty()) {
                // A broken sequence: drop what was pending.
                self.utf8.clear();
                if b < 0x80 {
                    return self.ground(b);
                }
            }
            self.utf8.push(b);
            let need = match self.utf8[0] {
                0xC0..=0xDF => 2,
                0xE0..=0xEF => 3,
                0xF0..=0xF7 => 4,
                _ => {
                    self.utf8.clear();
                    return;
                }
            };
            if self.utf8.len() == need {
                let text = String::from_utf8_lossy(&self.utf8).into_owned();
                self.utf8.clear();
                for c in text.chars() {
                    self.print(c);
                }
            }
            return;
        }
        match b {
            0x1b => self.state = State::Escape,
            b'\r' => {
                self.x = 0;
                self.wrap_next = false;
            }
            b'\n' | 0x0b | 0x0c => self.line_feed(),
            0x08 => {
                self.x = self.x.saturating_sub(1);
                self.wrap_next = false;
            }
            b'\t' => {
                self.x = ((self.x / 8) + 1) * 8;
                self.x = self.x.min(self.cols - 1);
            }
            0x20..=0x7e => self.print(b as char),
            _ => {}
        }
    }

    fn print(&mut self, c: char) {
        if combining(c) {
            let (y, x) = if self.wrap_next { (self.y, self.x) } else { (self.y, self.x.saturating_sub(1)) };
            self.grid[y][x].push(c);
            return;
        }
        let width = if wide(c) { 2 } else { 1 };
        if self.wrap_next || self.x + width > self.cols {
            self.x = 0;
            self.line_feed();
        }
        self.wrap_next = false;
        self.grid[self.y][self.x] = c.to_string();
        if width == 2 && self.x + 1 < self.cols {
            self.grid[self.y][self.x + 1] = String::new();
        }
        if self.x + width >= self.cols {
            self.x = self.cols - 1;
            self.wrap_next = true;
        } else {
            self.x += width;
        }
    }

    fn line_feed(&mut self) {
        self.wrap_next = false;
        if self.y == self.bottom {
            self.scroll_up(1);
        } else if self.y + 1 < self.rows {
            self.y += 1;
        }
    }

    fn scroll_up(&mut self, n: usize) {
        for _ in 0..n.min(self.bottom + 1 - self.top) {
            self.grid.remove(self.top);
            self.grid.insert(self.bottom, blank_row(self.cols));
        }
    }

    fn scroll_down(&mut self, n: usize) {
        for _ in 0..n.min(self.bottom + 1 - self.top) {
            self.grid.remove(self.bottom);
            self.grid.insert(self.top, blank_row(self.cols));
        }
    }

    fn escape(&mut self, b: u8) {
        self.state = State::Ground;
        match b {
            b'[' => {
                self.state = State::Csi;
                self.params.clear();
                self.params.push(0);
                self.private = false;
            }
            b']' | b'P' | b'X' | b'^' | b'_' => self.state = State::String,
            b'(' | b')' | b'*' | b'+' | b'#' | b'%' => self.state = State::Charset,
            b'7' => self.saved = (self.x, self.y),
            b'8' => {
                (self.x, self.y) = self.saved;
                self.wrap_next = false;
            }
            b'D' => self.line_feed(),
            b'E' => {
                self.x = 0;
                self.line_feed();
            }
            b'M' => {
                if self.y == self.top {
                    self.scroll_down(1);
                } else {
                    self.y = self.y.saturating_sub(1);
                }
            }
            b'c' => *self = Self::new(self.cols, self.rows),
            _ => {}
        }
    }

    fn param(&self, i: usize, default: u32) -> usize {
        match self.params.get(i).copied() {
            Some(0) | None => default as usize,
            Some(n) => n as usize,
        }
    }

    fn csi(&mut self, b: u8) {
        match b {
            b'0'..=b'9' => {
                if let Some(last) = self.params.last_mut() {
                    *last = last.saturating_mul(10).saturating_add((b - b'0') as u32).min(100_000);
                }
                return;
            }
            b';' | b':' => {
                if self.params.len() < MAX_PARAMS {
                    self.params.push(0);
                }
                return;
            }
            b'?' | b'>' | b'<' | b'=' => {
                self.private = true;
                return;
            }
            0x20..=0x2f => return,
            _ => {}
        }
        self.state = State::Ground;
        let (rows, cols) = (self.rows, self.cols);
        self.wrap_next = false;
        match b {
            b'A' => self.y = self.y.saturating_sub(self.param(0, 1)).max(if self.y >= self.top { self.top } else { 0 }),
            b'B' | b'e' => self.y = (self.y + self.param(0, 1)).min(if self.y <= self.bottom { self.bottom } else { rows - 1 }),
            b'C' | b'a' => self.x = (self.x + self.param(0, 1)).min(cols - 1),
            b'D' => self.x = self.x.saturating_sub(self.param(0, 1)),
            b'E' => {
                self.y = (self.y + self.param(0, 1)).min(rows - 1);
                self.x = 0;
            }
            b'F' => {
                self.y = self.y.saturating_sub(self.param(0, 1));
                self.x = 0;
            }
            b'G' | b'`' => self.x = (self.param(0, 1) - 1).min(cols - 1),
            b'd' => self.y = (self.param(0, 1) - 1).min(rows - 1),
            b'H' | b'f' => {
                self.y = (self.param(0, 1) - 1).min(rows - 1);
                self.x = (self.param(1, 1) - 1).min(cols - 1);
            }
            b'J' => match self.param(0, 0) {
                0 => {
                    self.erase_line(self.y, self.x, cols);
                    for y in self.y + 1..rows {
                        self.grid[y] = blank_row(cols);
                    }
                }
                1 => {
                    for y in 0..self.y {
                        self.grid[y] = blank_row(cols);
                    }
                    self.erase_line(self.y, 0, self.x + 1);
                }
                _ => self.grid = vec![blank_row(cols); rows],
            },
            b'K' => match self.param(0, 0) {
                0 => self.erase_line(self.y, self.x, cols),
                1 => self.erase_line(self.y, 0, self.x + 1),
                _ => self.erase_line(self.y, 0, cols),
            },
            b'X' => {
                let end = (self.x + self.param(0, 1)).min(cols);
                self.erase_line(self.y, self.x, end);
            }
            b'P' => {
                let n = self.param(0, 1).min(cols - self.x);
                let row = &mut self.grid[self.y];
                row.drain(self.x..self.x + n);
                row.resize(cols, String::new());
            }
            b'@' => {
                let n = self.param(0, 1).min(cols - self.x);
                let row = &mut self.grid[self.y];
                for _ in 0..n {
                    row.insert(self.x, String::new());
                }
                row.truncate(cols);
            }
            b'L' if (self.top..=self.bottom).contains(&self.y) => {
                for _ in 0..self.param(0, 1).min(self.bottom + 1 - self.y) {
                    self.grid.remove(self.bottom);
                    self.grid.insert(self.y, blank_row(cols));
                }
            }
            b'M' if (self.top..=self.bottom).contains(&self.y) => {
                for _ in 0..self.param(0, 1).min(self.bottom + 1 - self.y) {
                    self.grid.remove(self.y);
                    self.grid.insert(self.bottom, blank_row(cols));
                }
            }
            b'S' if !self.private => self.scroll_up(self.param(0, 1)),
            b'T' if !self.private => self.scroll_down(self.param(0, 1)),
            b'r' if !self.private => {
                let top = self.param(0, 1) - 1;
                let bottom = self.param(1, rows as u32) - 1;
                if top < bottom && bottom < rows {
                    self.top = top;
                    self.bottom = bottom;
                } else {
                    self.top = 0;
                    self.bottom = rows - 1;
                }
                self.x = 0;
                self.y = 0;
            }
            b's' if !self.private => self.saved = (self.x, self.y),
            b'u' if !self.private => (self.x, self.y) = self.saved,
            b'h' | b'l' if self.private => {
                let on = b == b'h';
                for mode in self.params.clone() {
                    if matches!(mode, 47 | 1047 | 1049) {
                        self.alternate(on);
                    }
                }
            }
            _ => {}
        }
    }

    fn erase_line(&mut self, y: usize, from: usize, to: usize) {
        for cell in &mut self.grid[y][from.min(self.cols)..to.min(self.cols)] {
            cell.clear();
        }
    }

    fn alternate(&mut self, on: bool) {
        if on && self.saved_main.is_none() {
            let blank = vec![blank_row(self.cols); self.rows];
            self.saved_main = Some(std::mem::replace(&mut self.grid, blank));
        } else if !on {
            if let Some(main) = self.saved_main.take() {
                self.grid = main;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(s: &Screen) -> String {
        s.lines().join("\n").trim_end().to_owned()
    }

    #[test]
    fn repaints_with_cursor_moves_keep_only_the_visible_frame() {
        let mut s = Screen::new(40, 6);
        s.feed(b"Working...\r\n\x1b[2K> 1. Yes\r\n  2. No");
        // The TUI moves the selection: up one line, rewrite both rows.
        s.feed(b"\x1b[1A\r\x1b[2K  1. Yes\r\n\x1b[2K> 2. No");
        assert_eq!(text(&s), "Working...\n  1. Yes\n> 2. No");
        // Absolute positioning and erase to end of screen.
        s.feed(b"\x1b[2;1H\x1b[JDone");
        assert_eq!(text(&s), "Working...\nDone");
    }

    #[test]
    fn scrolls_wraps_and_keeps_utf8_split_across_chunks() {
        let mut s = Screen::new(10, 3);
        s.feed(b"one\r\ntwo\r\nthree\r\nfour");
        assert_eq!(s.lines(), vec!["two", "three", "four"]);
        s.feed(b"\r\n0123456789AB");
        assert_eq!(s.lines()[1..], ["0123456789".to_owned(), "AB".to_owned()]);
        let thai = "ใช่ ไม่".as_bytes();
        let mut s = Screen::new(20, 2);
        s.feed(&thai[..4]);
        s.feed(&thai[4..]);
        assert_eq!(s.lines()[0], "ใช่ ไม่");
        let mut s = Screen::new(20, 2);
        s.feed("╭──╮\r\n│❯ │".as_bytes());
        assert_eq!(s.lines(), vec!["╭──╮", "│❯ │"]);
    }

    #[test]
    fn gaps_the_cursor_jumps_over_are_spaces() {
        // Claude Code's first-run trust prompt (real bytes): words placed with CSI n G.
        let mut s = Screen::new(120, 32);
        s.feed(include_bytes!("fixtures/claude-trust-folder.ansi"));
        let lines = s.lines();
        assert!(lines.iter().any(|l| l.starts_with(" Quick safety check: Is this a project you created")), "{lines:?}");
        assert!(lines.iter().any(|l| l == "   Yes, I trust this folder"), "{lines:?}");
        let menu = super::super::menu::parse(&lines).unwrap();
        assert_eq!(menu.trust(), Some((super::super::menu::Trust::Folder, 1)));
        // Claude Code 2.1.358 in an agent's own worktree (2026-12-28).
        let mut s = Screen::new(120, 32);
        s.feed(include_bytes!("fixtures/claude-trust-repository.ansi"));
        let menu = super::super::menu::parse(&s.lines()).unwrap();
        assert_eq!(menu.question, "Trust this repository?");
        assert_eq!(menu.trust(), Some((super::super::menu::Trust::Folder, 1)));
        // Agy: its status line at the bottom right is not part of the menu (2026-12-28).
        let mut s = Screen::new(120, 32);
        s.feed(include_bytes!("fixtures/agy-trust-project.ansi"));
        let menu = super::super::menu::parse(&s.lines()).unwrap();
        assert_eq!(menu.question, "Do you trust the contents of this project?");
        assert_eq!(menu.options.iter().map(|o| o.label.as_str()).collect::<Vec<_>>(), vec!["Yes, I trust this folder", "No, exit"]);
        assert_eq!(menu.trust(), Some((super::super::menu::Trust::Folder, 0)));
        // The right half of a wide character is not a space.
        let mut s = Screen::new(10, 1);
        s.feed("界a\x1b[5Gb".as_bytes());
        assert_eq!(s.lines(), vec!["界a b"]);
        assert_eq!(s.cursor(), (1, 6));
    }

    #[test]
    fn alternate_screen_osc_and_scroll_region() {
        let mut s = Screen::new(20, 4);
        s.feed(b"shell$ claude\r\n");
        s.feed(b"\x1b[?1049h\x1b]0;title\x07\x1b[HTUI frame");
        assert_eq!(text(&s), "TUI frame");
        s.feed(b"\x1b[?1049l");
        assert_eq!(text(&s), "shell$ claude");
        let mut s = Screen::new(20, 4);
        s.feed(b"a\r\nb\r\nc\r\nd");
        s.feed(b"\x1b[1;3r\x1b[3;1H\r\nnew");
        assert_eq!(s.lines(), vec!["b", "c", "new", "d"]);
        s.resize(10, 2);
        assert_eq!(s.lines(), vec!["new", "d"]);
    }
}
