use super::Result;
use base64::{engine::general_purpose::STANDARD, Engine};
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

mod exclude;
pub(super) mod editing;
mod handle;
pub(in crate::store) mod decisions;

pub(super) fn cached_file(root: &Path, relative: &Path) -> Result<File> {
    let root = root.canonicalize()?;
    if !handle::local_directory(&root) {
        return Err(RESTRICTED.into());
    }
    let (file, _) = handle::open_regular(&root, relative)?.ok_or(MISSING)?;
    Ok(file)
}

/// Shows a project folder in Finder / Explorer (`project.reveal`), like `file.reveal` does a file.
pub(in crate::store) fn reveal_folder(path: &Path) -> Result<()> {
    handle::reveal(path)
}

const TEXT_LIMIT: usize = 128 * 1024;
const IMAGE_LIMIT: usize = 4 * 1024 * 1024;
const IGNORE_LIMIT: usize = 512 * 1024;
const RESTRICTED: &str = "This file is outside the project's preview rules.";
/// The path no longer names a file in the project (moved or deleted).
pub(super) const MISSING: &str = "This file is no longer available in the project.";
/// The path names a different file than the one picked (replaced since it was opened).
pub(super) const REPLACED: &str = "This file was replaced since you opened it.";

fn protected_name(name: &str) -> bool {
    let name = name.to_lowercase();
    let stem = name.split('.').next().unwrap_or("");
    let reserved = matches!(
        stem,
        "con" | "prn" | "aux" | "nul" | "conin$" | "conout$" | "clock$"
    ) || ["com", "lpt"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|n| {
            matches!(
                n,
                "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    });
    let secret = name.split(|c: char| !c.is_alphanumeric()).any(|part| {
        matches!(
            part,
            "credential"
                | "credentials"
                | "secret"
                | "secrets"
                | "password"
                | "passwords"
                | "keychain"
                | "keystore"
        )
    });
    name.starts_with('.')
        || reserved
        || secret
        || matches!(
            name.as_str(),
            "appdata"
                | "system volume information"
                | "$recycle.bin"
                | "kubeconfig"
                | "auth.json"
                | "tokens.json"
                | "oauth.json"
                | "service-account.json"
                | "service_account.json"
                | "ntuser.dat"
                | "netrc"
        )
        || name.starts_with("id_rsa")
        || name.starts_with("id_ed25519")
        || name.starts_with("id_ecdsa")
        || matches!(
            name.rsplit('.').next(),
            Some(
                "env" | "pem" | "p12" | "pfx" | "key" | "keytab" | "ppk" | "kdbx" | "jks" | "ovpn"
            )
        )
}

/// Dot folders that hold keys, sign-ins or repository internals.
fn private_folder(name: &str) -> bool {
    let name = name.trim_start_matches('.').to_lowercase();
    name.starts_with("env")
        || protected_name(&name)
        || matches!(
            name.as_str(),
            "git" | "ssh" | "aws" | "azure" | "gnupg" | "kube" | "docker" | "config" | "password-store"
        )
}

pub(super) fn relative_path(raw: &str) -> Result<String> {
    checked_path(raw, false)
}

/// `dot_folders` also allows folders like `.loom-dev/` (never `private_folder` ones). The file
/// name itself always follows the usual rules.
fn checked_path(raw: &str, dot_folders: bool) -> Result<String> {
    let raw = raw.replace('\\', "/");
    let path = raw.trim_start_matches("./");
    let mut parts = path.split('/');
    let skill_manifest = matches!(parts.next(), Some(".agents" | ".claude" | ".codex"))
        && parts.next() == Some("skills")
        && parts.next().is_some()
        && parts.next() == Some("SKILL.md")
        && parts.next().is_none();
    let last = path.split('/').count() - 1;
    if path.is_empty()
        || path.len() > 32767
        || path.starts_with('/')
        || path.split('/').enumerate().any(|(index, part)| {
            part.is_empty()
                || part.ends_with([' ', '.'])
                || (protected_name(part)
                    && !(index == 0 && skill_manifest)
                    && !(dot_folders && index < last && part.starts_with('.') && !private_folder(part)))
                || part
                    .chars()
                    .any(|c| c.is_control() || r#"<>:"|?*"#.contains(c))
        })
    {
        return Err(RESTRICTED.into());
    }
    Ok(path.to_owned())
}

pub(super) fn kind(path: &str) -> &'static str {
    let name = path.rsplit('/').next().unwrap_or(path);
    let ext = name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "md" | "mdx" | "markdown" => "markdown",
        "htm" | "html" => "html",
        "png" | "jpg" | "jpeg" | "gif" | "webp" => "image",
        "txt" | "rs" | "js" | "mjs" | "cjs" | "ts" | "mts" | "cts" | "tsx" | "jsx" | "css"
        | "scss" | "less" | "vue" | "svelte" | "py" | "go" | "c" | "cc" | "cpp" | "h" | "hpp"
        | "cs" | "java" | "kt" | "swift" | "rb" | "php" | "sh" | "ps1" | "sql" | "json"
        | "jsonl" | "jsonc" | "yaml" | "yml" | "toml" | "xml" | "svg" | "csv" | "tsv" | "ini"
        | "lock" | "diff" | "patch" | "log" => "text",
        _ if matches!(name, "Makefile" | "Dockerfile" | "README" | "LICENSE") => "text",
        _ => "file",
    }
}

// Keep a quoted or Markdown path together, so a name containing spaces does
// not create a second, unrelated reference to just its last word.
pub(super) fn mentions(body: &str) -> BTreeSet<String> {
    static TOKENS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r#"(?m)\x60([^\x60\r\n]+)\x60|\]\(\s*<([^>\r\n]+)>\s*\)|\]\(([^)\r\n]+)\)|"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s\[\](){}<>"'\x60]+)"#
    ).expect("static file reference pattern")
    });
    let mut paths = BTreeSet::new();
    for captures in TOKENS.captures_iter(body) {
        if let Some(value) = captures.iter().skip(1).flatten().next() {
            collect_mention(value.as_str(), &mut paths);
        }
    }
    paths
}

fn collect_mention(text: &str, paths: &mut BTreeSet<String>) {
    if text.contains('=') {
        static ATTRIBUTES: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r#"(?:^|[\s<])[a-zA-Z_:][a-zA-Z0-9_.:-]*\s*=\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s<>"'\x60]+))"#)
                .expect("static attribute reference pattern")
        });
        let mut assignments = ATTRIBUTES.captures_iter(text).peekable();
        if assignments.peek().is_some() {
            for capture in assignments {
                if let Some(value) = capture.iter().skip(1).flatten().next() {
                    add_path(value.as_str().trim_end_matches('/'), paths);
                }
            }
            return;
        }
    }
    add_path(text, paths);
}

fn add_path(text: &str, paths: &mut BTreeSet<String>) {
    let text = text
        .trim_matches(|c: char| matches!(c, ',' | ';' | '!' | '?' | '*' | '“' | '”' | '‘' | '’'))
        .trim_end_matches('.');
    let text = text.split("#L").next().unwrap_or(text);
    if let Ok(path) = relative_path(text) {
        if kind(&path) != "file"
            || matches!(
                path.rsplit('.').next(),
                Some("pdf" | "zip" | "docx" | "xlsx" | "pptx" | "wasm")
            )
        {
            paths.insert(path);
        }
    }
}

pub(super) struct ProjectFiles {
    root: Option<PathBuf>,
    ignore_base: Option<PathBuf>,
    filters: HashMap<PathBuf, Gitignore>,
    global: Gitignore,
    /// See `named_by_post`.
    named: bool,
}

impl ProjectFiles {
    /// For reading a file that an agent's post on the card names in full: agents keep their
    /// output in dot folders and Git-ignored ones, so those are readable. Names that look like
    /// secrets, private folders, links and anything outside the project stay refused.
    pub(super) fn named_by_post(path: Option<PathBuf>) -> Result<Self> {
        Ok(Self { named: true, ..Self::new(path)? })
    }

    pub(super) fn new(path: Option<PathBuf>) -> Result<Self> {
        let root = match path {
            Some(path) if handle::local_directory(&path) => match path.canonicalize() {
                Ok(path) if path.parent().is_some() && handle::local_directory(&path) => Some(path),
                Ok(_) => None,
                Err(e) if e.kind() == ErrorKind::NotFound => None,
                Err(e) => return Err(e.into()),
            },
            _ => None,
        };
        // A project can be an attached subdirectory of a larger checkout.
        // Its repository-level exclusions still apply to every card.
        let ignore_base = root.as_ref().map(|folder| {
            folder
                .ancestors()
                .find(|parent| fs::symlink_metadata(parent.join(".git")).is_ok())
                .unwrap_or(folder)
                .to_owned()
        });
        let global = match &ignore_base {
            Some(root) => {
                let (rules, error) = GitignoreBuilder::new(root).build_global();
                if error.is_some() {
                    return Err("Could not read the user's Git ignore rules.".into());
                }
                rules
            }
            None => Gitignore::empty(),
        };
        Ok(Self {
            root,
            ignore_base,
            filters: HashMap::new(),
            global,
            named: false,
        })
    }

    pub(super) fn root(&self) -> Result<&Path> {
        self.root.as_deref().ok_or_else(|| {
            "Attach an available local project folder to preview or select a file.".into()
        })
    }

    pub(super) fn picked_path(&self, picked: &Path) -> Result<String> {
        if !handle::local_directory(picked) {
            return Err(RESTRICTED.into());
        }
        let absolute = picked.canonicalize()?;
        let rel = absolute
            .strip_prefix(self.root()?)
            .map_err(|_| RESTRICTED)?;
        checked_path(rel.to_str().ok_or("The file name is not valid Unicode.")?, self.named)
    }

    fn rules(&mut self, dir: &Path) -> Result<&Gitignore> {
        if !self.filters.contains_key(dir) {
            let root = self
                .ignore_base
                .as_deref()
                .ok_or("The project folder is unavailable.")?;
            let mut builder = GitignoreBuilder::new(dir);
            builder.case_insensitive(cfg!(windows))?;
            let mut sources = Vec::new();
            if dir == root {
                if let Some(exclude) = exclude::repository_file(root)? {
                    sources.push(exclude);
                }
            }
            for name in [dir.join(".gitignore"), dir.join(".ignore")] {
                let relative = name.strip_prefix(root)?;
                match exclude::named_source(root, relative) {
                    Ok(Some(source)) => sources.push(source),
                    Ok(None) => continue,
                    Err(_) => {
                        return Err("Could not safely read the project's ignore rules.".into())
                    }
                }
            }
            for (file, name) in sources {
                let mut data = String::new();
                file.take((IGNORE_LIMIT + 1) as u64)
                    .read_to_string(&mut data)?;
                if data.len() > IGNORE_LIMIT {
                    return Err(
                        "The project's ignore rules are too large to preview files safely.".into(),
                    );
                }
                for line in data.lines() {
                    builder.add_line(Some(name.clone()), line)?;
                }
            }
            self.filters.insert(dir.to_owned(), builder.build()?);
        }
        Ok(self.filters.get(dir).expect("inserted ignore matcher"))
    }

    fn ignored(&mut self, path: &str) -> Result<bool> {
        self.ignored_entry(path, false)
    }

    fn ignored_entry(&mut self, path: &str, is_directory: bool) -> Result<bool> {
        let project = self.root()?;
        let base = self
            .ignore_base
            .as_deref()
            .ok_or("The project folder is unavailable.")?;
        let relative = project.strip_prefix(base)?.join(path);
        let mut current = base.to_owned();
        let mut active = Vec::new();
        let mut existing_dir = true;
        let mut parts = relative.components().peekable();
        while let Some(part) = parts.next() {
            if existing_dir && !self.named {
                let rules = self.rules(&current)?;
                if !rules.is_empty() {
                    active.push(rules.clone());
                }
            }
            current.push(part);
            let directory = parts.peek().is_some() || is_directory;
            let mut ignored = !self.named && self.global.matched(&current, directory).is_ignore();
            for rules in &active {
                let hit = rules.matched(&current, directory);
                if !hit.is_none() {
                    ignored = hit.is_ignore();
                }
            }
            if ignored {
                return Ok(true);
            }
            if directory && existing_dir {
                existing_dir = match fs::symlink_metadata(&current) {
                    Ok(meta) => {
                        if handle::reparse(&meta) {
                            return Err(RESTRICTED.into());
                        }
                        meta.is_dir()
                    }
                    Err(e)
                        if e.kind() == ErrorKind::NotFound
                            || e.kind() == ErrorKind::NotADirectory =>
                    {
                        false
                    }
                    Err(e) => return Err(e.into()),
                };
            }
        }
        Ok(false)
    }

    pub(super) fn skills(&mut self) -> Result<Value> {
        let Some(root) = self.root.clone() else {
            return Ok(json!([]));
        };
        let mut found = Vec::new();
        for folder in [
            "skills",
            ".agents/skills",
            ".claude/skills",
            ".codex/skills",
        ] {
            if !matches!(self.ignored_entry(folder, true), Ok(false)) {
                continue;
            }
            let Ok(names) = handle::child_directories(&root, Path::new(folder)) else {
                continue;
            };
            for name in names {
                let path = format!("{folder}/{name}/SKILL.md");
                if let Some(row) = self.row(&path)? {
                    if row["exists"] == true {
                        found.push(row);
                    }
                }
                if found.len() == 100 {
                    return Ok(Value::Array(found));
                }
            }
        }
        Ok(Value::Array(found))
    }

    pub(super) fn row(&mut self, path: &str) -> Result<Option<Value>> {
        if relative_path(path).is_err() {
            return Ok(None);
        }
        let exists = if self.root.is_none() {
            false
        } else {
            if !matches!(self.ignored(path), Ok(false)) {
                return Ok(None);
            }
            match handle::open_regular(self.root()?, Path::new(path)) {
                Ok(Some((_, canonical))) => {
                    let Some(rel) = self.canonical_relative(&canonical) else {
                        return Ok(None);
                    };
                    if rel != path && !matches!(self.ignored(&rel), Ok(false)) {
                        return Ok(None);
                    }
                    true
                }
                Ok(None) => false,
                Err(_) => return Ok(None),
            }
        };
        Ok(Some(json!({"path":path,"kind":kind(path),"exists":exists})))
    }

    fn canonical_relative(&self, absolute: &Path) -> Option<String> {
        checked_path(absolute.strip_prefix(self.root.as_ref()?).ok()?.to_str()?, self.named).ok()
    }

    pub(super) fn opened(&mut self, path: &str) -> Result<(File, PathBuf)> {
        if self.ignored(path)? {
            return Err(RESTRICTED.into());
        }
        let (file, absolute) =
            handle::open_regular(self.root()?, Path::new(path))?.ok_or(MISSING)?;
        let canonical = self.canonical_relative(&absolute).ok_or(RESTRICTED)?;
        if canonical != path && self.ignored(&canonical)? {
            return Err(RESTRICTED.into());
        }
        Ok((file, absolute))
    }

    /// The identity of the file this path opens now (see `handle::identity`).
    pub(super) fn identity(&mut self, path: &str) -> Result<String> {
        let (file, _) = self.opened(path)?;
        handle::identity(&file)
    }

    pub(super) fn preview(&mut self, path: &str) -> Result<Value> {
        self.preview_as(path, None)
    }

    /// Like `preview`, and when `expect` is set the opened handle must still be that file.
    /// Every byte is read from the verified handle, never by reopening the path.
    pub(super) fn preview_as(&mut self, path: &str, expect: Option<&str>) -> Result<Value> {
        let (file, _) = self.opened(path)?;
        if expect.is_some_and(|id| handle::identity(&file).ok().as_deref() != Some(id)) {
            return Err(REPLACED.into());
        }
        let file_kind = kind(path);
        let size = file.metadata()?.len();
        let mut out = json!({"path":path,"kind":file_kind,"size":size,"truncated":false});
        if file_kind == "file" {
            return Ok(out);
        }
        let limit = if file_kind == "image" {
            IMAGE_LIMIT
        } else {
            TEXT_LIMIT
        };
        if file_kind == "image" && size > limit as u64 {
            return Err("Image previews support files up to 4 MiB.".into());
        }
        let mut bytes = Vec::new();
        file.take((limit + 1) as u64).read_to_end(&mut bytes)?;
        if file_kind == "image" {
            if bytes.len() > limit {
                return Err("Image previews support files up to 4 MiB.".into());
            }
            let mime = match imagesize::image_type(&bytes)? {
                imagesize::ImageType::Png => "image/png",
                imagesize::ImageType::Jpeg => "image/jpeg",
                imagesize::ImageType::Webp => "image/webp",
                imagesize::ImageType::Gif => "image/gif",
                _ => return Err("This file is not a supported raster image.".into()),
            };
            let dimensions = imagesize::blob_size(&bytes)?;
            if dimensions.width == 0
                || dimensions.height == 0
                || dimensions.width.saturating_mul(dimensions.height) > 24_000_000
            {
                return Err("Image previews support up to 24 megapixels.".into());
            }
            out["width"] = json!(dimensions.width);
            out["height"] = json!(dimensions.height);
            out["dataUrl"] = json!(format!("data:{mime};base64,{}", STANDARD.encode(bytes)));
        } else {
            let truncated = bytes.len() > limit;
            bytes.truncate(limit);
            let text = match std::str::from_utf8(&bytes) {
                Ok(text) => text,
                Err(e) if truncated && e.error_len().is_none() => {
                    std::str::from_utf8(&bytes[..e.valid_up_to()])?
                }
                Err(_) => return Err("This file does not contain UTF-8 text.".into()),
            };
            if text.contains('\0') {
                return Err("Binary content has no text preview.".into());
            }
            static SECRETS: LazyLock<Regex> = LazyLock::new(|| {
                Regex::new(
                r#"(?im)-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-(?:proj-|ant-)?)[A-Za-z0-9_-]{20,}|["']?(?:access_token|refresh_token|client_secret|aws_secret_access_key|api_key)["']?\s*[:=]\s*["'][A-Za-z0-9._=/+-]{16,}["']"#
            ).expect("static credential signature pattern")
            });
            if SECRETS.is_match(text) {
                return Err(
                    "This file contains credential material and cannot be previewed.".into(),
                );
            }
            if !truncated {
                out["baseHash"] = json!(editing::digest(&bytes));
            }
            out["text"] = json!(text);
            out["truncated"] = json!(truncated);
        }
        Ok(out)
    }

    pub(super) fn reveal(&mut self, path: &str) -> Result<Value> {
        let (_file, canonical) = self.opened(path)?;
        handle::reveal(&canonical)?;
        Ok(Value::Bool(true))
    }
}
