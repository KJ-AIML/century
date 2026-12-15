//! Terminal reports for an agent nobody is watching (KJ, 2026-12-15).
//!
//! Terminal agents ask the terminal about itself when they start: where the cursor is (CPR),
//! which terminal it is (DA1, DA2, XTVERSION), its colours (OSC 10 / 11 / 12) and its
//! capabilities (XTGETTCAP). In Century the terminal is xterm.js in the window, and it only
//! sees the output while the terminal is on screen. An agent started on call with no viewer got
//! no answers and waited for its timeouts (OpenCode about 1.8 s per start).
//!
//! The rule: **whoever delivers the query answers it.**
//! - A viewer is attached while the window read this terminal in the last `VIEWER_WINDOW`
//!   (xterm.js polls `terminal.read` every 12 to 140 ms while the terminal is shown, and stops
//!   when it is hidden). Then nothing here answers: xterm.js does, exactly as before.
//! - Otherwise this answers like xterm.js 6 would (the same identity and Century's terminal
//!   colours) and drops the query from the stored output, so a viewer opened later does not
//!   answer it a second time.
//!
//! Only queries xterm.js answers by itself are answered here (plus XTGETTCAP, answered "not
//! supported" as xterm does): kitty keyboard and graphics queries, DECRQM, OSC 4 and window
//! size reports get no answer from either, and agents detect that with the DA1 answer they ask
//! for right after. Windows does not use this: ConPTY is the terminal of the program and answers
//! the device reports itself.
use std::time::Duration;

/// A `terminal.read` this recent means the terminal is on screen in the window.
pub(super) const VIEWER_WINDOW: Duration = Duration::from_millis(1500);
/// What xterm.js 6 says for XTVERSION (the bundled renderer, ui/assets/xterm).
const XTVERSION: &str = "xterm.js(6.0.0)";
/// Century's terminal colours (ui/task-terminal.css: graphite in every theme).
const FOREGROUND: &str = "rgb:eded/eded/efef";
const BACKGROUND: &str = "rgb:0f0f/0f0f/1010";
const CURSOR: &str = "rgb:f8f8/6a6a/4b4b";
/// A string sequence (OSC, DCS, APC) longer than this is output, never a query: pass it on.
const HOLD_LIMIT: usize = 4096;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum State {
    Ground,
    Escape,
    /// ESC with intermediates (`ESC ( B`): ends at a final byte.
    EscapeMore,
    Csi,
    /// OSC / DCS / APC / PM / SOS body, until BEL or ST.
    Str,
    StrEscape,
    /// A long string being passed through without holding it.
    Passing,
    PassingEscape,
}

/// One piece of output: bytes to keep, or a complete query with its raw bytes.
#[derive(Debug, PartialEq)]
pub(super) enum Piece {
    Output(Vec<u8>),
    Query(Query, Vec<u8>),
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Query {
    /// CSI 6 n (`private`: CSI ? 6 n).
    CursorPosition { private: bool },
    /// CSI 5 n.
    Status,
    /// CSI c / CSI 0 c.
    Primary,
    /// CSI > c / CSI > 0 c.
    Secondary,
    /// CSI > q / CSI > 0 q.
    Version,
    /// OSC 10 / 11 / 12 ; ? with its terminator (BEL or ST).
    Colour { code: u8, bel: bool },
    /// DCS + q <hex names> ST.
    Capability(String),
}

impl Query {
    /// The answer, given the cursor (1-based row, column).
    pub(super) fn answer(&self, cursor: (usize, usize)) -> Vec<u8> {
        let text = match self {
            Query::CursorPosition { private: false } => format!("\x1b[{};{}R", cursor.0, cursor.1),
            Query::CursorPosition { private: true } => format!("\x1b[?{};{}R", cursor.0, cursor.1),
            Query::Status => "\x1b[0n".into(),
            Query::Primary => "\x1b[?1;2c".into(),
            Query::Secondary => "\x1b[>0;276;0c".into(),
            Query::Version => format!("\x1bP>|{XTVERSION}\x1b\\"),
            Query::Colour { code, bel } => {
                let value = match code {
                    10 => FOREGROUND,
                    11 => BACKGROUND,
                    _ => CURSOR,
                };
                format!("\x1b]{code};{value}{}", if *bel { "\x07" } else { "\x1b\\" })
            }
            Query::Capability(names) => format!("\x1bP0+r{names}\x1b\\"),
        };
        text.into_bytes()
    }
}

/// Splits a terminal's output into output bytes and the queries in it, across reads (a query
/// cut by a read boundary is held until its end arrives).
#[derive(Default)]
pub(super) struct Scanner {
    state: Option<State>,
    held: Vec<u8>,
}

impl Scanner {
    pub(super) fn split(&mut self, data: &[u8]) -> Vec<Piece> {
        let mut pieces = Vec::new();
        let mut out: Vec<u8> = Vec::with_capacity(data.len());
        for &b in data {
            let state = self.state.unwrap_or(State::Ground);
            match state {
                State::Ground => {
                    if b == 0x1b {
                        self.held.clear();
                        self.held.push(b);
                        self.state = Some(State::Escape);
                    } else {
                        out.push(b);
                    }
                }
                State::Passing | State::PassingEscape => {
                    out.push(b);
                    self.state = Some(match (state, b) {
                        (_, 0x07) | (State::PassingEscape, b'\\') => State::Ground,
                        (_, 0x1b) => State::PassingEscape,
                        _ => State::Passing,
                    });
                }
                _ => {
                    // CAN / SUB cancel a sequence; ESC inside a CSI starts a new one.
                    if b == 0x18 || b == 0x1a || (b == 0x1b && matches!(state, State::Escape | State::EscapeMore | State::Csi)) {
                        out.append(&mut self.held);
                        self.state = Some(State::Ground);
                        if b == 0x1b {
                            self.held.push(b);
                            self.state = Some(State::Escape);
                        } else {
                            out.push(b);
                        }
                        continue;
                    }
                    self.held.push(b);
                    let next = match (state, b) {
                        (State::Escape, b'[') => Some(State::Csi),
                        (State::Escape, b']' | b'P' | b'_' | b'^' | b'X') => Some(State::Str),
                        (State::Escape | State::EscapeMore, 0x20..=0x2f) => Some(State::EscapeMore),
                        (State::Escape | State::EscapeMore, _) => None,
                        (State::Csi, 0x40..=0x7e) => None,
                        (State::Csi, _) => Some(State::Csi),
                        (State::Str | State::StrEscape, 0x07) => None,
                        (State::StrEscape, b'\\') => None,
                        (State::Str | State::StrEscape, 0x1b) => Some(State::StrEscape),
                        (State::Str | State::StrEscape, _) => Some(State::Str),
                        _ => None,
                    };
                    match next {
                        Some(State::Str) if self.held.len() > HOLD_LIMIT => {
                            out.append(&mut self.held);
                            self.state = Some(State::Passing);
                        }
                        Some(next) => self.state = Some(next),
                        None => {
                            self.state = Some(State::Ground);
                            let raw = std::mem::take(&mut self.held);
                            match classify(&raw) {
                                Some(query) => {
                                    if !out.is_empty() {
                                        pieces.push(Piece::Output(std::mem::take(&mut out)));
                                    }
                                    pieces.push(Piece::Query(query, raw));
                                }
                                None => out.extend_from_slice(&raw),
                            }
                        }
                    }
                }
            }
        }
        if !out.is_empty() {
            pieces.push(Piece::Output(out));
        }
        pieces
    }
}

/// The query a complete escape sequence asks, if it is one this answers.
fn classify(raw: &[u8]) -> Option<Query> {
    match raw.get(1)? {
        b'[' => {
            let body = &raw[2..raw.len() - 1];
            let last = *raw.last()?;
            let (prefix, params) = match body.first() {
                Some(c @ (b'?' | b'>' | b'=' | b'<')) => (Some(*c), &body[1..]),
                _ => (None, body),
            };
            let zero = params.is_empty() || params == b"0";
            match (prefix, params, last) {
                (None, b"6", b'n') => Some(Query::CursorPosition { private: false }),
                (Some(b'?'), b"6", b'n') => Some(Query::CursorPosition { private: true }),
                (None, b"5", b'n') => Some(Query::Status),
                (None, _, b'c') if zero => Some(Query::Primary),
                (Some(b'>'), _, b'c') if zero => Some(Query::Secondary),
                (Some(b'>'), _, b'q') if zero => Some(Query::Version),
                _ => None,
            }
        }
        b']' => {
            let bel = raw.last() == Some(&0x07);
            let end = if bel { raw.len() - 1 } else { raw.len().checked_sub(2)? };
            let body = raw.get(2..end)?;
            let code = match body {
                b"10;?" => 10,
                b"11;?" => 11,
                b"12;?" => 12,
                _ => return None,
            };
            Some(Query::Colour { code, bel })
        }
        b'P' => {
            let end = if raw.last() == Some(&0x07) { raw.len() - 1 } else { raw.len().checked_sub(2)? };
            let names = raw.get(2..end)?.strip_prefix(b"+q")?;
            let ok = !names.is_empty() && names.iter().all(|c| c.is_ascii_hexdigit() || *c == b';');
            ok.then(|| Query::Capability(String::from_utf8_lossy(names).into_owned()))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn queries(pieces: &[Piece]) -> Vec<Query> {
        pieces.iter().filter_map(|p| match p { Piece::Query(q, _) => Some(q.clone()), _ => None }).collect()
    }

    fn output(pieces: &[Piece]) -> Vec<u8> {
        pieces.iter().flat_map(|p| match p { Piece::Output(b) => b.clone(), _ => Vec::new() }).collect()
    }

    #[test]
    fn finds_the_startup_queries_of_real_agents() {
        // Codex 0.177.4, OpenCode 1.19.5 and Claude Code as captured on 2026-12-14 (tests/live-cli).
        let codex = b"\x1b[?2004h\x1b[>4;0m\x1b[>7u\x1b[?1004h\x1b[?u\x1b[8$p\x1b[?1007$p\x1b[c\x1b[6n\x1b]10;?\x1b\\\x1b]11;?\x1b\\\x1b[?2026h";
        let mut s = Scanner::default();
        let pieces = s.split(codex);
        assert_eq!(queries(&pieces), vec![Query::Primary, Query::CursorPosition { private: false },
            Query::Colour { code: 10, bel: false }, Query::Colour { code: 11, bel: false }]);
        assert_eq!(output(&pieces), b"\x1b[?2004h\x1b[>4;0m\x1b[>7u\x1b[?1004h\x1b[?u\x1b[8$p\x1b[?1007$p\x1b[?2026h");

        let opencode = b"\x1b[?2031h\x1b]10;?\x07\x1b]11;?\x07\x1b[>0q\x1b[?25l\x1b[s\x1b[6n\x1bP+q4d73\x1b\\\x1b[?1016$p\x1b[?u\x1b_Gi=31337,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b[14t";
        let pieces = Scanner::default().split(opencode);
        assert_eq!(queries(&pieces), vec![Query::Colour { code: 10, bel: true }, Query::Colour { code: 11, bel: true },
            Query::Version, Query::CursorPosition { private: false }, Query::Capability("4d73".into())]);
        // Kitty keyboard and graphics, DECRQM and window size: xterm.js does not answer them either.
        let kept = output(&pieces);
        assert!(kept.windows(4).any(|w| w == b"[?u\x1b"));
        assert!(kept.windows(3).any(|w| w == b"_Gi"));
        assert!(kept.ends_with(b"\x1b[14t"));

        let claude = b"\x1b[1C\x1b[4A\x1b[>0q\x1b[?u\x1b]7501;?\x07\x1b[c";
        assert_eq!(queries(&Scanner::default().split(claude)), vec![Query::Version, Query::Primary]);
    }

    #[test]
    fn answers_like_xterm_js_with_century_colours() {
        assert_eq!(Query::CursorPosition { private: false }.answer((3, 7)), b"\x1b[3;7R");
        assert_eq!(Query::CursorPosition { private: true }.answer((1, 1)), b"\x1b[?1;1R");
        assert_eq!(Query::Primary.answer((1, 1)), b"\x1b[?1;2c");
        assert_eq!(Query::Secondary.answer((1, 1)), b"\x1b[>0;276;0c");
        assert_eq!(Query::Version.answer((1, 1)), b"\x1bP>|xterm.js(6.0.0)\x1b\\");
        assert_eq!(Query::Colour { code: 11, bel: true }.answer((1, 1)), b"\x1b]11;rgb:0f0f/0f0f/1010\x07");
        assert_eq!(Query::Colour { code: 10, bel: false }.answer((1, 1)), b"\x1b]10;rgb:eded/eded/efef\x1b\\");
        assert_eq!(Query::Capability("4d73".into()).answer((1, 1)), b"\x1bP0+r4d73\x1b\\");
    }

    #[test]
    fn holds_a_query_cut_by_a_read_and_passes_long_strings_and_text() {
        let mut s = Scanner::default();
        let first = s.split(b"hello \x1b[");
        assert_eq!(output(&first), b"hello ");
        let second = s.split(b"6nworld");
        assert_eq!(queries(&second), vec![Query::CursorPosition { private: false }]);
        assert_eq!(output(&second), b"world");

        // A long OSC (an image, a hyperlink) is output: passed on without being held for ever.
        let mut long = b"\x1b]1337;File=".to_vec();
        long.extend(std::iter::repeat_n(b'A', HOLD_LIMIT + 10));
        let pieces = s.split(&long);
        assert!(queries(&pieces).is_empty());
        let mut rest = s.split(b"AAA\x07after");
        let mut all = output(&pieces);
        all.append(&mut output(&rest));
        assert!(all.ends_with(b"AAA\x07after"));
        assert_eq!(all.len(), long.len() + 9);
        rest.clear();

        // Ordinary output, colours, cursor moves and text with an ESC that is cancelled stay.
        let text = "\x1b[38;2;1;2;3mใช่\x1b[2;5H\x1b(B\x1b7\x1b8 \x1b[1\x18ok".as_bytes();
        let pieces = Scanner::default().split(text);
        assert!(queries(&pieces).is_empty());
        assert_eq!(output(&pieces), text);
        // Not queries: a colour set, a DA3 request, a cursor report with other params.
        let pieces = Scanner::default().split(b"\x1b]11;#000000\x07\x1b[=c\x1b[2;3n\x1b[1c");
        assert!(queries(&pieces).is_empty());
    }
}
