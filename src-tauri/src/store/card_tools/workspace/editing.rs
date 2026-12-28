//! Local editor only. The ordinary path parser still rejects dotfiles.
use super::*;
pub(super) mod replace;
pub(crate) use replace::recover;
use sha2::{Digest, Sha256};
use std::io::Write;

pub(in crate::store::card_tools) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(in crate::store::card_tools) fn env_name(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or("");
    name == ".env"
        || name.strip_prefix(".env.").is_some_and(|suffix| {
            !suffix.is_empty()
                && suffix.split('.').all(|part| {
                    !part.is_empty()
                        && part
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                })
                && !protected_name(suffix)
        })
}

fn read_text(file: impl Read) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    file.take(TEXT_LIMIT as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > TEXT_LIMIT || bytes.contains(&0) || std::str::from_utf8(&bytes).is_err() {
        return Err("Only UTF-8 text up to 128 KiB can be edited.".into());
    }
    Ok(bytes)
}

fn mask(text: &str) -> String {
    static KEY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=").unwrap());
    text.split('\n')
        .map(|line| {
            if line.is_empty() {
                String::new()
            } else if let Some(found) = KEY.captures(line) {
                format!("{}=••••••", &found[1])
            } else {
                "••••••".to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn encoded(original: &[u8], text: &str) -> Result<Vec<u8>> {
    if text.len() > TEXT_LIMIT || text.contains('\0') {
        return Err("Only UTF-8 text up to 128 KiB can be saved.".into());
    }
    let bom = original.starts_with(b"\xef\xbb\xbf");
    let mut endings = Vec::new();
    let mut bytes = original.iter().peekable();
    while let Some(b) = bytes.next() {
        match b {
            b'\r' if bytes.peek() == Some(&&b'\n') => {
                bytes.next();
                endings.push("\r\n");
            }
            b'\r' => endings.push("\r"),
            b'\n' => endings.push("\n"),
            _ => {}
        }
    }
    let mut out = String::new();
    if bom {
        out.push('\u{feff}');
    }
    let normalized = text
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    for (index, line) in normalized.split('\n').enumerate() {
        if index > 0 {
            out.push_str(
                endings
                    .get(index - 1)
                    .or(endings.first())
                    .copied()
                    .unwrap_or("\n"),
            );
        }
        out.push_str(line);
    }
    if out.len() > TEXT_LIMIT {
        return Err("File exceeds 128 KiB after restoring line endings.".into());
    }
    Ok(out.into_bytes())
}

impl ProjectFiles {
    pub(in crate::store::card_tools) fn editor_path(&self, picked: &Path) -> Result<String> {
        if !handle::local_directory(picked) {
            return Err(RESTRICTED.into());
        }
        let real = picked.canonicalize()?;
        let path = real
            .strip_prefix(self.root()?)?
            .to_str()
            .ok_or(RESTRICTED)?
            .replace('\\', "/");
        if env_name(&path) {
            if picked.file_name() != real.file_name()
                || handle::reparse(&fs::symlink_metadata(picked)?)
            {
                return Err(RESTRICTED.into());
            }
            return Ok(path);
        }
        self.picked_path(picked)
    }

    fn editor_open(&mut self, path: &str, private: bool) -> Result<(File, PathBuf)> {
        if private {
            if !env_name(path) {
                return Err(RESTRICTED.into());
            }
            if let Some((dir, _)) = path.rsplit_once('/') {
                if relative_path(dir)? != dir || self.ignored_entry(dir, true)? {
                    return Err(RESTRICTED.into());
                }
            }
            let root = self.root()?;
            let (file, actual) = handle::open_regular(root, Path::new(path))?.ok_or(MISSING)?;
            if actual != root.join(path) {
                return Err(RESTRICTED.into());
            }
            Ok((file, actual))
        } else {
            if relative_path(path)? != path || !matches!(kind(path), "text" | "markdown" | "html") {
                return Err(RESTRICTED.into());
            }
            let (file, actual) = self.opened(path)?;
            if actual != self.root()?.join(path) {
                return Err(RESTRICTED.into());
            }
            Ok((file, actual))
        }
    }

    pub(in crate::store::card_tools) fn env_identity(&mut self, path: &str) -> Result<String> {
        handle::identity(&self.editor_open(path, true)?.0)
    }

    pub(in crate::store::card_tools) fn env_view(
        &mut self,
        path: &str,
        expected: &str,
        show: bool,
    ) -> Result<Value> {
        let (file, _) = self.editor_open(path, true)?;
        if handle::identity(&file)? != expected {
            return Err(REPLACED.into());
        }
        let bytes = read_text(file)?;
        let text = std::str::from_utf8(&bytes)?.trim_start_matches('\u{feff}');
        let display = if show { text.to_owned() } else { mask(text) };
        Ok(
            json!({"state":"ok","private":true,"revealed":show,"kind":"text","path":path,
            "text":display,"baseHash":digest(&bytes)}),
        )
    }

    pub(in crate::store::card_tools) fn replace_text(
        &mut self,
        path: &str,
        expected: Option<&str>,
        hash: &str,
        text: &str,
    ) -> Result<(String, String)> {
        let private = expected.is_some() && env_name(path);
        let (file, target) = self.editor_open(path, private)?;
        let identity = handle::identity(&file)?;
        if expected.is_some_and(|id| id != identity) {
            return Err(REPLACED.into());
        }
        let perms = file.metadata()?.permissions();
        if perms.readonly() {
            return Err("The file is read-only.".into());
        }
        let old = read_text(file)?;
        let changed =
            "This file changed on disk. Your edits were not saved. Reopen the file to review it.";
        if digest(&old) != hash {
            return Err(changed.into());
        }
        if private {
            let original = std::str::from_utf8(&old)?.trim_start_matches('\u{feff}');
            if text == mask(original)
                || text.matches("••••••").count() > original.matches("••••••").count()
            {
                return Err("Masked values cannot be saved. Show values before editing.".into());
            }
        }
        let bytes = encoded(&old, text)?;
        let parent = target.parent().ok_or(RESTRICTED)?;
        let directory = handle::hold_directory(parent)?;
        let mut locked = replace::lock(&target, &identity)?;
        let mut tmp = replace::Stage::new(&directory, parent, &locked)?;
        tmp.write(&bytes, perms)?;
        let next_id = tmp.identity();
        // The same checked handle stays open until the platform replacement completes.
        if digest(&read_text(&mut locked)?) != hash {
            return Err(changed.into());
        }
        tmp.commit(&target, &locked, &identity)?;
        Ok((next_id, digest(&bytes)))
    }

    pub(in crate::store::card_tools) fn copy_new(
        &mut self,
        target: &Path,
        mut source: File,
    ) -> Result<String> {
        let parent = target.parent().ok_or(RESTRICTED)?;
        if !handle::local_directory(parent) {
            return Err(RESTRICTED.into());
        }
        let parent = parent.canonicalize()?;
        let root = self.root()?.to_owned();
        let name = target.file_name().ok_or(RESTRICTED)?;
        let target = parent.join(name);
        let rel = relative_path(target.strip_prefix(&root)?.to_str().ok_or(RESTRICTED)?)?;
        if self.ignored(&rel)? || root.join(&rel) != target {
            return Err(RESTRICTED.into());
        }
        let _guard = handle::hold_directory(&parent)?;
        let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
        std::io::copy(&mut source, &mut tmp)?;
        tmp.as_file().sync_all()?;
        if let Err(error) = tmp.persist_noclobber(target) {
            if error.error.kind() == ErrorKind::AlreadyExists {
                return Err(
                    "A file with this name already exists. Choose a new name for the copy.".into(),
                );
            }
            return Err(error.error.into());
        }
        Ok(rel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn editor_preserves_encoding_rechecks_hash_and_blocks_escapes() {
        let dir = tempfile::tempdir().unwrap();
        let mut project = ProjectFiles::new(Some(dir.path().to_owned())).unwrap();
        let file = dir.path().join("note.txt");
        let old = b"\xef\xbb\xbfhi\r\nbye\r\n";
        fs::write(&file, old).unwrap();
        let base = project.preview("note.txt").unwrap()["baseHash"]
            .as_str()
            .unwrap()
            .to_owned();
        assert_eq!(base, digest(old));
        let (_, next) = project
            .replace_text("note.txt", None, &base, "new\nbye\n")
            .unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"\xef\xbb\xbfnew\r\nbye\r\n");
        assert!(project
            .replace_text("note.txt", None, &base, "stale")
            .is_err());
        assert!(project
            .replace_text("note.txt", None, &next, &"x".repeat(TEXT_LIMIT + 1))
            .is_err());
        for bad in [
            "../note.txt",
            "note.txt:stream",
            "C:/note.txt",
            ".env",
            ".git/config",
            "credentials.json",
            "//share/note.txt",
        ] {
            assert!(project.replace_text(bad, None, &next, "x").is_err());
        }
        assert_eq!(fs::read(&file).unwrap(), b"\xef\xbb\xbfnew\r\nbye\r\n");
        let copy = dir.path().join("copy.txt");
        assert_eq!(
            project.copy_new(&copy, File::open(&file).unwrap()).unwrap(),
            "copy.txt"
        );
        assert!(project.copy_new(&copy, File::open(&file).unwrap()).is_err());
        assert_eq!(fs::read(&copy).unwrap(), fs::read(&file).unwrap());
        fs::write(&file, [0xff, 0xf0]).unwrap();
        assert!(project
            .replace_text("note.txt", None, &digest(&[0xff, 0xf0]), "x")
            .is_err());
    }

    #[test]
    fn editor_private_selection_masks_and_rechecks_identity() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(".env.local");
        fs::write(dir.path().join(".gitignore"), ".env*\n").unwrap();
        fs::write(
            &file,
            "KEY=hidden\nexport VAR=other\n# hidden\ncontinuation",
        )
        .unwrap();
        let mut project = ProjectFiles::new(Some(dir.path().to_owned())).unwrap();
        let path = project.editor_path(&file).unwrap();
        assert!(relative_path(&path).is_err());
        assert!(!env_name(".env.pem"));
        let id = project.env_identity(&path).unwrap();
        let masked = project.env_view(&path, &id, false).unwrap();
        assert!(masked["text"]
            .as_str()
            .unwrap()
            .starts_with("KEY=••••••\nVAR=••••••"));
        assert!(!masked.to_string().contains("hidden"));
        assert!(project.env_view(&path, "wrong", true).is_err());
        assert!(masked.get("size").is_none());
        let base = masked["baseHash"].as_str().unwrap();
        for text in [masked["text"].as_str().unwrap(), "KEY=••••••\nOTHER=value"] {
            assert!(project.replace_text(&path, Some(&id), base, text).is_err());
        }
        assert!(project
            .replace_text(&path, None, base, "KEY=change")
            .is_err());
        let (new_id, _) = project
            .replace_text(&path, Some(&id), base, "KEY=change")
            .unwrap();
        assert_eq!(
            project.env_view(&path, &new_id, true).unwrap()["text"],
            "KEY=change"
        );
        assert!(project.env_view(&path, &id, true).is_err());
    }
}
