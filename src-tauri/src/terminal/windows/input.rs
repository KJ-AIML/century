use std::io::{self, Write};
use std::sync::atomic::{AtomicBool, Ordering};

// ConPTY advertises Windows key records with DECSET 9001. Older hosts still
// receive the original UTF-8. A pipe read can split the capability sequence.
#[derive(Default)]
pub(super) struct ModeReader(usize);

impl ModeReader {
    pub fn observe(&mut self, bytes: &[u8], enabled: &AtomicBool) {
        const PREFIX: &[u8] = b"\x1b[?9001";
        for &b in bytes {
            if self.0 == PREFIX.len() {
                if matches!(b, b'h' | b'l') {
                    enabled.store(b == b'h', Ordering::Relaxed);
                }
            } else if b == PREFIX[self.0] {
                self.0 += 1;
                continue;
            }
            self.0 = usize::from(b == 0x1b);
        }
    }
}

#[derive(Copy, Clone, Default, PartialEq)]
enum Sequence {
    #[default]
    Text,
    Escape,
    Csi,
    ControlString {
        bell: bool,
    },
    StringEscape {
        bell: bool,
    },
}

#[derive(Default)]
pub(super) struct Keyboard {
    sequence: Sequence,
    scratch: Vec<u8>,
}

impl Keyboard {
    pub fn write(&mut self, pipe: &mut impl Write, bytes: &[u8], win32: bool) -> io::Result<()> {
        use Sequence::*;
        if self.sequence == Text && bytes.is_ascii() && !bytes.contains(&0x1b) {
            return pipe.write_all(bytes);
        }
        let text = std::str::from_utf8(bytes).map_err(io::Error::other)?;
        for ch in text.chars() {
            if win32 && self.sequence == Text && !ch.is_ascii() && !ch.is_control() {
                // Layout-free Unicode input. ConPTY can otherwise synthesize an
                // Alt+numpad sequence for a combining mark that PSReadLine drops.
                // VK=0 is also accepted by the Windows PowerShell 5 line editor.
                for unit in ch.encode_utf16(&mut [0; 2]) {
                    write!(self.scratch, "\x1b[0;0;{unit};1;0;1_\x1b[0;0;{unit};0;0;1_")?;
                }
            } else {
                self.scratch
                    .extend_from_slice(ch.encode_utf8(&mut [0; 4]).as_bytes());
            }
            // Carry partial control strings across IPC writes. Device replies
            // and clipboard/control-string payloads are already VT data.
            self.sequence = match (self.sequence, ch) {
                (_, '\x18' | '\x1a' | '\u{9c}') => Text,
                (ControlString { bell } | StringEscape { bell }, '\x1b') => StringEscape { bell },
                (StringEscape { .. }, '\\') | (ControlString { bell: true }, '\x07') => Text,
                (ControlString { bell } | StringEscape { bell }, _) => ControlString { bell },
                (_, '\x1b') => Escape,
                (Escape, ']') | (_, '\u{9d}') => ControlString { bell: true },
                (Escape, 'P' | 'X' | '^' | '_')
                | (_, '\u{90}' | '\u{98}' | '\u{9e}' | '\u{9f}') => ControlString { bell: false },
                (Escape, '[') | (_, '\u{9b}') => Csi,
                (Csi, '@'..='~') => Text,
                (Csi, _) => Csi,
                (Escape, ' '..='/') => Escape,
                _ => Text,
            };
            if self.scratch.len() >= 8192 {
                pipe.write_all(&self.scratch)?;
                self.scratch.clear();
            }
        }
        pipe.write_all(&self.scratch)?;
        self.scratch.clear();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn negotiation_preserves_vt_and_encodes_only_unicode_key_text() {
        let mode = AtomicBool::new(false);
        let mut reader = ModeReader::default();
        reader.observe(b"\x1b[?9", &mode);
        assert!(!mode.load(Ordering::Relaxed));
        reader.observe(b"001h", &mode);
        assert!(mode.load(Ordering::Relaxed));
        let mut writer = Keyboard::default();
        let mut output = Vec::new();
        for chunk in [
            "\x1b[A\x1b[200~",
            "้🍊",
            "\x1b[201~\r",
            "\x1b]2;na",
            "ïve\x1b",
            "\\",
        ] {
            writer.write(&mut output, chunk.as_bytes(), true).unwrap();
        }
        let packet = |unit| format!("\x1b[0;0;{unit};1;0;1_\x1b[0;0;{unit};0;0;1_");
        let units: String = "้🍊".encode_utf16().map(packet).collect();
        assert_eq!(
            String::from_utf8(output).unwrap(),
            format!("\x1b[A\x1b[200~{units}\x1b[201~\r\x1b]2;naïve\x1b\\")
        );
        reader.observe(b"\x1b[?9001l", &mode);
        assert!(!mode.load(Ordering::Relaxed));
        let mut fallback = Vec::new();
        writer
            .write(&mut fallback, "พร้อม".as_bytes(), false)
            .unwrap();
        assert_eq!(fallback, "พร้อม".as_bytes());
    }
}
