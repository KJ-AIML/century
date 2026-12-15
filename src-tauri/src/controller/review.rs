//! Batch 2 · P4 Review: compare one session's worktree branch with local `main`, read-only.
//!
//! `review.summary {taskId, sessionId, base?, scope?}` validates that the session is on the card,
//! that its worktree belongs to the project's repository, is registered there and has the
//! session's branch checked out, then resolves local `refs/heads/<base>` and the session HEAD to
//! object IDs. The committed comparison is merge-base..HEAD (`main...HEAD`); staged, unstaged and
//! untracked changes are listed separately. `review.file` loads one bounded patch on selection.
//!
//! Never fetches, never switches branches, never writes: every Git call runs with fixed arguments,
//! `--no-optional-locks`, literal paths after `--`, no external diff, textconv, fsmonitor or
//! clean/smudge filters, a time limit and an output cap. Replies name branches and repository-
//! relative paths only, never an absolute folder.
use super::{checked_directory, field, Controller, Reply};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

pub(crate) const DEFAULT_BASE: &str = "main";
const GIT_TIMEOUT: Duration = Duration::from_secs(10);
/// Listing output (name-status, numstat, ls-files, worktree list).
const LIST_CAP: usize = 4 * 1024 * 1024;
/// One file's patch, and the most lines of it that are returned.
const PATCH_CAP: usize = 512 * 1024;
const PATCH_LINES: usize = 4000;
/// Rows per section (committed, staged, unstaged, untracked).
const MAX_ROWS: usize = 500;
/// Untracked files are read directly (Git has no diff for them): bounded bytes, regular files only.
const UNTRACKED_CAP: u64 = 256 * 1024;
const SMALL_CAP: usize = 64 * 1024;

// ---------------------------------------------------------------- bounded git runner

struct Run {
    ok: bool,
    out: Vec<u8>,
    truncated: bool,
}

/// Neutralises a repository's clean/smudge/process filter drivers (an agent can write the
/// repository config; reading a diff must never run a configured program).
#[derive(Default, Clone)]
pub(crate) struct Guard {
    overrides: Vec<String>,
}

impl Guard {
    fn for_repo(dir: &Path) -> Result<Self, String> {
        let run = git_run(dir, &Guard::default(), &["config", "-z", "--get-regexp", r"^filter\."], SMALL_CAP)?;
        let mut names: Vec<String> = Vec::new();
        for entry in run.out.split(|b| *b == 0).filter(|e| !e.is_empty()) {
            let text = String::from_utf8_lossy(entry);
            let key = text.split('\n').next().unwrap_or("");
            let Some(rest) = key.strip_prefix("filter.") else { continue };
            let Some(dot) = rest.rfind('.') else { continue };
            let name = &rest[..dot];
            if name.contains('=') || name.contains('\n') {
                return Err("This repository's filter settings cannot be reviewed safely.".into());
            }
            if !names.iter().any(|n| n == name) {
                names.push(name.to_owned());
            }
        }
        let mut overrides = Vec::new();
        for name in names {
            for (k, v) in [("clean", ""), ("smudge", ""), ("process", ""), ("required", "false")] {
                overrides.push("-c".into());
                overrides.push(format!("filter.{name}.{k}={v}"));
            }
        }
        Ok(Self { overrides })
    }
}

/// Runs one read-only Git command in `dir` with a time limit and an output cap.
fn git_run(dir: &Path, guard: &Guard, args: &[&str], cap: usize) -> Result<Run, String> {
    let mut command = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    for var in [
        "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_EXTERNAL_DIFF", "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_COMMON_DIR", "GIT_DIFF_OPTS",
        "GIT_PAGER", "PAGER", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
    ] {
        command.env_remove(var);
    }
    command
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .arg("-C")
        .arg(dir)
        .args(["--no-optional-locks", "--literal-pathspecs", "--no-pager"])
        .args(["-c", "core.fsmonitor=false", "-c", "core.quotepath=false", "-c", "color.ui=never"])
        .args(["-c", "diff.noprefix=false", "-c", "diff.relative=false", "-c", "core.untrackedCache=false"])
        .args(&guard.overrides)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = command.spawn().map_err(|_| "Git is needed to review changes.".to_string())?;
    let mut stdout = child.stdout.take().ok_or("Git did not start.")?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 16 * 1024];
        let mut truncated = false;
        loop {
            match stdout.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.len() > cap {
                        buf.truncate(cap);
                        truncated = true;
                        break;
                    }
                }
            }
        }
        let _ = tx.send((buf, truncated));
    });
    let deadline = Instant::now() + GIT_TIMEOUT;
    let (out, truncated) = match rx.recv_timeout(GIT_TIMEOUT) {
        Ok(pair) => pair,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Git took longer than 10 seconds. Retry, or review a smaller change.".into());
        }
    };
    if truncated {
        let _ = child.kill();
        let _ = child.wait();
        return Ok(Run { ok: true, out, truncated });
    }
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(Run { ok: status.success(), out, truncated }),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Git took longer than 10 seconds. Retry, or review a smaller change.".into());
            }
        }
    }
}

fn git_text(dir: &Path, guard: &Guard, args: &[&str]) -> Option<String> {
    let run = git_run(dir, guard, args, SMALL_CAP).ok()?;
    run.ok.then(|| String::from_utf8_lossy(&run.out).trim().to_owned())
}

/// Resolves a full ref to a commit object ID (never a short name, so tags or remotes can't win).
fn commit_of(dir: &Path, guard: &Guard, full_ref: &str) -> Option<String> {
    let spec = format!("{full_ref}^{{commit}}");
    git_text(dir, guard, &["rev-parse", "--verify", "--quiet", "--end-of-options", &spec]).filter(|o| is_oid(o))
}

fn is_oid(s: &str) -> bool {
    (s.len() == 40 || s.len() == 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn short(oid: &str) -> String {
    oid.chars().take(7).collect()
}

/// A local branch name we are willing to put after `refs/heads/`.
pub(crate) fn valid_branch(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with(['-', '/', '.'])
        && !name.ends_with(['/', '.'])
        && !name.ends_with(".lock")
        && !name.contains("..")
        && !name.contains("//")
        && !name.contains("@{")
        && !name.chars().any(|c| c.is_control() || c.is_whitespace() || "~^:?*[\\".contains(c))
}

fn same_dir(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

fn canon(p: &Path) -> Option<PathBuf> {
    std::fs::canonicalize(p).ok()
}

// ---------------------------------------------------------------- problems (frame 08c)

fn problem(kind: &str, title: String, reason: String) -> Value {
    json!({"ok": false, "problem": kind, "title": title, "reason": reason})
}

/// A validated session worktree: repository root, worktree folder, branch and its tip.
#[derive(Debug, Clone)]
pub(crate) struct Target {
    pub repo: PathBuf,
    pub tree: PathBuf,
    pub branch: String,
    pub head: String,
}

/// Checks that `tree` is a worktree of a repository inside `workspace`, registered there, with
/// `refs/heads/<branch>` checked out. Err is a problem reply (missing tree, not registered,
/// detached, missing or mismatched branch).
pub(crate) fn locate(workspace: &Path, tree: &Path, branch: &str, who: &str) -> Result<(Target, Guard), Value> {
    if !valid_branch(branch) {
        return Err(problem("missingBranch", format!("{who}'s branch name can't be reviewed"),
            "The recorded branch name is not a valid local branch. Retry after the session is recreated, or pick another session.".into()));
    }
    if !tree.is_dir() {
        return Err(problem("missingTree", format!("{who}'s worktree folder is missing"),
            format!("The folder for branch {branch} was moved or removed. Restore it and retry, or pick another session.")));
    }
    let plain = Guard::default();
    let common = git_text(tree, &plain, &["rev-parse", "--git-common-dir"]);
    let repo = common.and_then(|c| {
        let p = PathBuf::from(c);
        let abs = canon(&if p.is_absolute() { p } else { tree.join(p) })?;
        if abs.file_name().and_then(|n| n.to_str()) == Some(".git") { abs.parent().map(Path::to_path_buf) } else { None }
    });
    let Some(repo) = repo else {
        return Err(problem("missingTree", format!("{who}'s worktree is not a git checkout"),
            format!("The folder for branch {branch} is no longer a git worktree. Retry, or pick another session.")));
    };
    let inside = match canon(workspace) {
        Some(ws) => repo.starts_with(&ws) || ws.starts_with(&repo),
        None => false,
    };
    if !inside {
        return Err(problem("notRegistered", format!("{who}'s worktree belongs to another repository"),
            "Review only compares worktrees of this project's repository. Pick another session.".into()));
    }
    let guard = Guard::for_repo(&repo).map_err(|e| problem("notRegistered", "This repository can't be reviewed".into(), e))?;
    let list = git_run(&repo, &guard, &["worktree", "list", "--porcelain", "-z"], LIST_CAP)
        .map_err(|e| problem("missingTree", "Could not list the worktrees".into(), e))?;
    let tree_canon = canon(tree);
    let mut entry: Option<Vec<String>> = None;
    let mut current: Vec<String> = Vec::new();
    for tok in list.out.split(|b| *b == 0) {
        if tok.is_empty() {
            if !current.is_empty() {
                let path = current[0].strip_prefix("worktree ").map(PathBuf::from);
                if path.as_deref().and_then(canon).is_some_and(|p| Some(&p) == tree_canon.as_ref()) {
                    entry = Some(std::mem::take(&mut current));
                    break;
                }
                current.clear();
            }
            continue;
        }
        current.push(String::from_utf8_lossy(tok).into_owned());
    }
    // The project's own checkout is not a session worktree.
    let Some(entry) = entry.filter(|_| !same_dir(&repo, tree)) else {
        return Err(problem("notRegistered", format!("{who}'s folder is not a registered worktree"),
            format!("Git in this project does not list the folder for branch {branch} as a worktree. Retry, or pick another session.")));
    };
    if entry.iter().any(|l| l == "detached") {
        return Err(problem("detached", format!("{who}'s worktree is on a detached HEAD"),
            format!("Review compares branch {branch} with main, but the worktree has no branch checked out. Check out {branch} in it, then retry.")));
    }
    let checked_out = entry.iter().find_map(|l| l.strip_prefix("branch refs/heads/")).unwrap_or("").to_owned();
    let full = format!("refs/heads/{branch}");
    let Some(tip) = commit_of(&repo, &guard, &full) else {
        return Err(problem("missingBranch", format!("Branch {branch} is missing"),
            format!("{who}'s branch {branch} no longer exists in this repository. Retry after it is restored, or pick another session.")));
    };
    if checked_out != branch {
        let now = if checked_out.is_empty() { "another branch".to_owned() } else { format!("branch {checked_out}") };
        return Err(problem("mismatched", format!("{who}'s worktree is on {now}"),
            format!("This session works on {branch}, but its worktree has {now} checked out. Switch it back yourself, then retry.")));
    }
    let head = entry.iter().find_map(|l| l.strip_prefix("HEAD ")).unwrap_or("").to_owned();
    if head != tip {
        return Err(problem("mismatched", format!("{who}'s branch tip moved"),
            format!("Branch {branch} changed while it was being read. Retry.")));
    }
    Ok((Target { repo, tree: tree.to_path_buf(), branch: branch.to_owned(), head }, guard))
}

fn local_branches(repo: &Path, guard: &Guard, except: &str) -> Vec<String> {
    let Ok(run) = git_run(repo, guard, &["for-each-ref", "--format=%(refname)%00", "refs/heads/"], LIST_CAP) else {
        return Vec::new();
    };
    String::from_utf8_lossy(&run.out)
        .split(['\0', '\n'])
        .filter_map(|r| r.strip_prefix("refs/heads/"))
        .filter(|b| *b != except && valid_branch(b))
        .take(200)
        .map(str::to_owned)
        .collect()
}

// ---------------------------------------------------------------- listings

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Row {
    pub path: String,
    pub old_path: Option<String>,
    pub status: char,
    pub added: Option<u64>,
    pub deleted: Option<u64>,
}

impl Row {
    fn json(&self) -> Value {
        json!({
            "path": self.path, "oldPath": self.old_path, "status": self.status.to_string(),
            "added": self.added, "deleted": self.deleted,
            "binary": self.added.is_none() && self.deleted.is_none() && self.status != 'U',
            "deletedFile": self.status == 'D',
        })
    }
}

const DIFF_FLAGS: [&str; 5] = ["--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=none", "-z"];

/// Which comparison a section is: committed (base..head), staged (index vs HEAD), unstaged.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Section {
    Committed,
    Staged,
    Unstaged,
    Untracked,
}

impl Section {
    pub(crate) fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "committed" => Self::Committed,
            "staged" => Self::Staged,
            "unstaged" => Self::Unstaged,
            "untracked" => Self::Untracked,
            _ => return None,
        })
    }
    /// The range arguments for `git diff`.
    fn range(self, mb: &str, head: &str) -> Vec<String> {
        match self {
            Self::Committed => vec![mb.to_owned(), head.to_owned()],
            Self::Staged => vec!["--cached".into(), head.to_owned()],
            Self::Unstaged | Self::Untracked => vec![],
        }
    }
}

fn diff_args<'a>(kind: &'a str, range: &'a [String], extra: &[&'a str]) -> Vec<&'a str> {
    let mut a = vec!["diff"];
    a.extend_from_slice(&DIFF_FLAGS);
    a.push("-M");
    a.push(kind);
    a.extend_from_slice(extra);
    a.extend(range.iter().map(String::as_str));
    a.push("--");
    a
}

/// `git diff --name-status -z` + `--numstat -z` for one section, zipped into rows.
fn list_section(dir: &Path, guard: &Guard, range: &[String]) -> Result<(Vec<Row>, bool), String> {
    let names = git_run(dir, guard, &diff_args("--name-status", range, &[]), LIST_CAP)?;
    if !names.ok {
        return Err("Git could not compare these changes.".into());
    }
    let stats = git_run(dir, guard, &diff_args("--numstat", range, &[]), LIST_CAP)?;
    let mut rows = parse_name_status(&names.out);
    let nums = parse_numstat(&stats.out);
    for row in rows.iter_mut() {
        if let Some((a, d)) = nums.iter().find(|(p, _, _)| p == &row.path).map(|(_, a, d)| (*a, *d)) {
            row.added = a;
            row.deleted = d;
        }
    }
    let truncated = names.truncated || rows.len() > MAX_ROWS;
    rows.truncate(MAX_ROWS);
    Ok((rows, truncated))
}

pub(crate) fn parse_name_status(out: &[u8]) -> Vec<Row> {
    let mut toks = out.split(|b| *b == 0).map(|t| String::from_utf8_lossy(t).into_owned());
    let mut rows = Vec::new();
    while let Some(status) = toks.next() {
        let Some(code) = status.chars().next() else { continue };
        if matches!(code, 'R' | 'C') {
            let (Some(old), Some(new)) = (toks.next(), toks.next()) else { break };
            rows.push(Row { path: new, old_path: Some(old), status: code, added: Some(0), deleted: Some(0) });
        } else {
            let Some(path) = toks.next() else { break };
            rows.push(Row { path, old_path: None, status: code, added: Some(0), deleted: Some(0) });
        }
    }
    rows
}

/// (path, added, deleted); None for both means binary.
pub(crate) fn parse_numstat(out: &[u8]) -> Vec<(String, Option<u64>, Option<u64>)> {
    let mut toks = out.split(|b| *b == 0).map(|t| String::from_utf8_lossy(t).into_owned());
    let mut rows = Vec::new();
    while let Some(tok) = toks.next() {
        let mut parts = tok.splitn(3, '\t');
        let (Some(a), Some(d), Some(path)) = (parts.next(), parts.next(), parts.next()) else { continue };
        let path = if path.is_empty() {
            let _old = toks.next();
            match toks.next() { Some(new) => new, None => break }
        } else {
            path.to_owned()
        };
        rows.push((path, a.parse().ok(), d.parse().ok()));
    }
    rows
}

fn untracked(dir: &Path, guard: &Guard) -> Result<(Vec<String>, bool), String> {
    let run = git_run(dir, guard, &["ls-files", "--others", "--exclude-standard", "-z", "--"], LIST_CAP)?;
    if !run.ok {
        return Err("Git could not list untracked files.".into());
    }
    let mut files: Vec<String> = run.out.split(|b| *b == 0).filter(|t| !t.is_empty()).map(|t| String::from_utf8_lossy(t).into_owned()).collect();
    if run.truncated {
        files.pop(); // the last name may be cut
    }
    let truncated = run.truncated || files.len() > MAX_ROWS;
    files.truncate(MAX_ROWS);
    Ok((files, truncated))
}

fn section_json(rows: &[Row], truncated: bool) -> Value {
    let added: u64 = rows.iter().filter_map(|r| r.added).sum();
    let deleted: u64 = rows.iter().filter_map(|r| r.deleted).sum();
    json!({"files": rows.iter().map(Row::json).collect::<Vec<_>>(), "truncated": truncated, "added": added, "deleted": deleted})
}

/// The whole review for a validated target against local `refs/heads/<base>`.
pub(crate) fn summary(t: &Target, guard: &Guard, base: &str, who: &str) -> Value {
    let bases = local_branches(&t.repo, guard, &t.branch);
    let head = json!({"name": t.branch, "ref": format!("refs/heads/{}", t.branch), "oid": t.head, "short": short(&t.head)});
    let missing = |reason: String| {
        let mut v = problem("noBase", format!("No local {base} branch to compare with"), reason);
        v["bases"] = json!(bases);
        v["head"] = head.clone();
        v["branch"] = json!(t.branch);
        v
    };
    if !valid_branch(base) {
        return missing("Choose a local branch to compare with.".into());
    }
    let Some(base_oid) = commit_of(&t.repo, guard, &format!("refs/heads/{base}")) else {
        return missing(format!("This repository has no local branch {base}. Nothing is fetched: choose a local branch to compare {} with.", t.branch));
    };
    let Some(mb_run) = git_run(&t.repo, guard, &["merge-base", "--all", "--end-of-options", &base_oid, &t.head], SMALL_CAP).ok() else {
        return problem("unrelated", "Could not compare the histories".into(), "Git did not answer in time. Retry.".into());
    };
    let bases_found: Vec<String> = String::from_utf8_lossy(&mb_run.out).lines().map(str::trim).filter(|l| is_oid(l)).map(str::to_owned).collect();
    let Some(mb) = bases_found.first().cloned() else {
        let mut v = problem("unrelated", format!("{} and {base} share no history", t.branch),
            format!("{who}'s branch {} has no common commit with local {base}, so there is nothing to compare. Choose another base, or retry.", t.branch));
        v["bases"] = json!(bases);
        v["head"] = head;
        v["branch"] = json!(t.branch);
        return v;
    };
    let counts = git_text(&t.repo, guard, &["rev-list", "--left-right", "--count", &format!("{base_oid}...{}", t.head)]).unwrap_or_default();
    let mut parts = counts.split_whitespace();
    let behind: u64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let ahead: u64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let mut out = match changes(&t.tree, guard, Some(&mb), &t.head) {
        Ok(v) => v,
        Err(e) => return problem("failed", "Could not read the changes".into(), e),
    };
    out["ok"] = json!(true);
    out["scope"] = json!("branch");
    out["branch"] = json!(t.branch);
    out["head"] = head;
    out["base"] = json!({"name": base, "ref": format!("refs/heads/{base}"), "oid": base_oid, "short": short(&base_oid), "local": true});
    out["mergeBase"] = json!({"oid": mb, "short": short(&mb)});
    out["ambiguousBases"] = json!(bases_found.iter().skip(1).map(|o| short(o)).collect::<Vec<_>>());
    out["ahead"] = json!(ahead);
    out["behind"] = json!(behind);
    out["bases"] = json!(bases);
    out
}

/// Committed (when `mb` is given), staged, unstaged and untracked rows plus totals.
fn changes(tree: &Path, guard: &Guard, mb: Option<&str>, head: &str) -> Result<Value, String> {
    let committed = match mb {
        Some(mb) => Some(list_section(tree, guard, &Section::Committed.range(mb, head))?),
        None => None,
    };
    let staged = list_section(tree, guard, &Section::Staged.range("", head))?;
    let unstaged = list_section(tree, guard, &Section::Unstaged.range("", head))?;
    let (new_files, new_trunc) = untracked(tree, guard)?;
    let mut uncommitted: Vec<&str> = staged.0.iter().chain(unstaged.0.iter()).map(|r| r.path.as_str()).chain(new_files.iter().map(String::as_str)).collect();
    uncommitted.sort_unstable();
    uncommitted.dedup();
    let committed_count = committed.as_ref().map_or(0, |c| c.0.len());
    let mut all: Vec<&str> = committed.iter().flat_map(|c| c.0.iter().map(|r| r.path.as_str())).chain(uncommitted.iter().copied()).collect();
    all.sort_unstable();
    all.dedup();
    let sum = |f: fn(&Row) -> Option<u64>| -> u64 {
        committed.iter().flat_map(|c| c.0.iter()).chain(staged.0.iter()).chain(unstaged.0.iter()).filter_map(f).sum()
    };
    Ok(json!({
        "committed": committed.as_ref().map(|(rows, tr)| section_json(rows, *tr)),
        "staged": section_json(&staged.0, staged.1),
        "unstaged": section_json(&unstaged.0, unstaged.1),
        "untracked": {"files": new_files.iter().map(|p| json!({"path": p, "status": "?"})).collect::<Vec<_>>(), "truncated": new_trunc},
        "totals": {"files": all.len(), "committed": committed_count, "uncommitted": uncommitted.len(),
            "added": sum(|r| r.added), "deleted": sum(|r| r.deleted)},
    }))
}

/// Review uncommitted changes of a session that works directly in the project folder (08c).
pub(crate) fn uncommitted(workspace: &Path) -> Value {
    let plain = Guard::default();
    let top = git_text(workspace, &plain, &["rev-parse", "--show-toplevel"]).map(PathBuf::from);
    if !top.as_deref().is_some_and(|t| same_dir(t, workspace)) {
        return problem("notGit", "This project folder is not a git repository".into(),
            "Review compares git changes. Open a session with its own worktree, or pick another session.".into());
    }
    let guard = match Guard::for_repo(workspace) {
        Ok(g) => g,
        Err(e) => return problem("notGit", "This repository can't be reviewed".into(), e),
    };
    let branch = git_text(workspace, &guard, &["symbolic-ref", "--short", "-q", "HEAD"]).unwrap_or_default();
    let Some(head) = commit_of(workspace, &guard, "HEAD") else {
        return problem("missingBranch", "This repository has no commits yet".into(), "Commit once, then retry.".into());
    };
    let mut out = match changes(workspace, &guard, None, &head) {
        Ok(v) => v,
        Err(e) => return problem("failed", "Could not read the changes".into(), e),
    };
    out["ok"] = json!(true);
    out["scope"] = json!("uncommitted");
    out["branch"] = json!(branch);
    out["head"] = json!({"name": branch, "ref": if branch.is_empty() { "HEAD".to_owned() } else { format!("refs/heads/{branch}") }, "oid": head, "short": short(&head)});
    out
}

// ---------------------------------------------------------------- one file's patch

/// Splits a unified diff into hunks with old and new line numbers. Deletions keep their old
/// line number; additions their new one. Stops after `PATCH_LINES` lines.
pub(crate) fn parse_patch(bytes: &[u8], cut: bool) -> Value {
    let text = String::from_utf8_lossy(bytes);
    let mut lines: Vec<&str> = text.split('\n').collect();
    if cut {
        lines.pop(); // a partial last line
    } else if lines.last() == Some(&"") {
        lines.pop();
    }
    let mut hunks: Vec<Value> = Vec::new();
    let mut rows: Vec<Value> = Vec::new();
    let mut header = String::new();
    let (mut old, mut new) = (0u64, 0u64);
    let mut binary = false;
    let mut count = 0usize;
    let mut truncated = cut;
    let flush = |hunks: &mut Vec<Value>, header: &mut String, rows: &mut Vec<Value>| {
        if !header.is_empty() {
            hunks.push(json!({"header": std::mem::take(header), "lines": std::mem::take(rows)}));
        }
    };
    let mut in_hunk = false;
    for raw in lines {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if !in_hunk && (line.starts_with("Binary files ") || line == "GIT binary patch") {
            binary = true;
            continue;
        }
        if let Some(rest) = line.strip_prefix("@@ ") {
            flush(&mut hunks, &mut header, &mut rows);
            let (o, n) = hunk_start(rest);
            old = o;
            new = n;
            header = line.chars().take(300).collect();
            in_hunk = true;
            continue;
        }
        if !in_hunk {
            continue;
        }
        if count >= PATCH_LINES {
            truncated = true;
            break;
        }
        let (kind, body) = match line.chars().next() {
            Some(' ') => (" ", &line[1..]),
            Some('+') => ("+", &line[1..]),
            Some('-') => ("-", &line[1..]),
            Some('\\') => {
                if let Some(last) = rows.last_mut() {
                    last["noEol"] = json!(true);
                }
                continue;
            }
            None => (" ", ""),
            _ => {
                in_hunk = false;
                continue;
            }
        };
        let body: String = body.chars().take(2000).collect();
        let row = match kind {
            "+" => { new += 1; json!({"t": "+", "o": null, "n": new, "s": body}) }
            "-" => { old += 1; json!({"t": "-", "o": old, "n": null, "s": body}) }
            _ => { old += 1; new += 1; json!({"t": " ", "o": old, "n": new, "s": body}) }
        };
        rows.push(row);
        count += 1;
    }
    flush(&mut hunks, &mut header, &mut rows);
    json!({"hunks": hunks, "binary": binary, "truncated": truncated, "lines": count})
}

/// "-a,b +c,d @@ ..." → (a - 1, c - 1): the counters before the first line of the hunk.
fn hunk_start(rest: &str) -> (u64, u64) {
    let mut old = 0;
    let mut new = 0;
    for part in rest.split_whitespace().take(2) {
        let num = |s: &str| s.split(',').next().and_then(|x| x.parse::<u64>().ok()).unwrap_or(1).saturating_sub(1);
        if let Some(o) = part.strip_prefix('-') {
            old = num(o);
        } else if let Some(n) = part.strip_prefix('+') {
            new = num(n);
        }
    }
    (old, new)
}

/// A repository-relative path from the listing: no absolute, drive, parent or empty parts.
fn safe_rel(path: &str) -> Option<PathBuf> {
    if path.is_empty() || path.contains('\0') || path.len() > 4096 {
        return None;
    }
    let p = Path::new(path);
    p.components().all(|c| matches!(c, Component::Normal(_))).then(|| p.to_path_buf())
}

/// Bounded patch for one row of a section. The path must be in that section's listing.
pub(crate) fn file_patch(tree: &Path, guard: &Guard, mb: Option<&str>, head: &str, section: Section, path: &str) -> Value {
    if section == Section::Untracked {
        return untracked_patch(tree, guard, path);
    }
    if section == Section::Committed && mb.is_none() {
        return problem("failed", "Nothing committed to compare".into(), "Retry.".into());
    }
    let range = section.range(mb.unwrap_or(""), head);
    let (rows, _) = match list_section(tree, guard, &range) {
        Ok(r) => r,
        Err(e) => return problem("failed", "Could not read the changes".into(), e),
    };
    let Some(row) = rows.into_iter().find(|r| r.path == path) else {
        return problem("stale", "This file is no longer in the list".into(), "The changes moved on. Retry to reload the list.".into());
    };
    let mut args = diff_args("-U3", &range, &["--src-prefix=a/", "--dst-prefix=b/", "--no-relative"]);
    if let Some(old) = row.old_path.as_deref() {
        args.push(old);
    }
    args.push(&row.path);
    let run = match git_run(tree, guard, &args, PATCH_CAP) {
        Ok(r) => r,
        Err(e) => return problem("failed", "Could not read this file's changes".into(), e),
    };
    let mut out = parse_patch(&run.out, run.truncated);
    out["ok"] = json!(true);
    out["path"] = json!(row.path);
    out["oldPath"] = json!(row.old_path);
    out["status"] = json!(row.status.to_string());
    out["section"] = json!(section_name(section));
    if row.added.is_none() && row.deleted.is_none() {
        out["binary"] = json!(true);
    }
    out
}

fn section_name(s: Section) -> &'static str {
    match s {
        Section::Committed => "committed",
        Section::Staged => "staged",
        Section::Unstaged => "unstaged",
        Section::Untracked => "untracked",
    }
}

fn untracked_patch(tree: &Path, guard: &Guard, path: &str) -> Value {
    let gone = || problem("stale", "This file is no longer untracked".into(), "Retry to reload the list.".into());
    let Ok((files, _)) = untracked(tree, guard) else { return gone() };
    if !files.iter().any(|f| f == path) {
        return gone();
    }
    let Some(rel) = safe_rel(path) else { return gone() };
    let full = tree.join(&rel);
    let regular = std::fs::symlink_metadata(&full).is_ok_and(|m| m.file_type().is_file());
    let contained = match (canon(&full), canon(tree)) {
        (Some(f), Some(t)) => f.starts_with(&t),
        _ => false,
    };
    if !regular || !contained {
        return problem("unsafe", "This file can't be previewed".into(), "Only regular files inside the worktree are shown.".into());
    }
    let mut bytes = Vec::new();
    let read = std::fs::File::open(&full).and_then(|f| f.take(UNTRACKED_CAP + 1).read_to_end(&mut bytes));
    if read.is_err() {
        return gone();
    }
    let cut = bytes.len() as u64 > UNTRACKED_CAP;
    bytes.truncate(UNTRACKED_CAP as usize);
    let binary = bytes.iter().take(8000).any(|b| *b == 0);
    let mut hunks = Vec::new();
    let mut count = 0;
    let mut truncated = cut;
    if !binary && !bytes.is_empty() {
        let text = String::from_utf8_lossy(&bytes);
        let mut lines: Vec<&str> = text.split('\n').collect();
        if cut {
            lines.pop();
        } else if lines.last() == Some(&"") {
            lines.pop();
        }
        if lines.len() > PATCH_LINES {
            lines.truncate(PATCH_LINES);
            truncated = true;
        }
        count = lines.len();
        let rows: Vec<Value> = lines.iter().enumerate().map(|(i, l)| {
            let s: String = l.strip_suffix('\r').unwrap_or(l).chars().take(2000).collect();
            json!({"t": "+", "o": null, "n": i + 1, "s": s})
        }).collect();
        hunks.push(json!({"header": format!("@@ -0,0 +1,{count} @@"), "lines": rows}));
    }
    json!({"ok": true, "path": path, "oldPath": null, "status": "?", "section": "untracked",
        "hunks": hunks, "binary": binary, "truncated": truncated, "lines": count})
}

// ---------------------------------------------------------------- controller ops

impl Controller {
    /// `review.summary` and `review.file` (read-only; see the module docs).
    pub(super) fn review_op(&self, op: &str, p: &Value) -> Reply {
        let task = field(p, "taskId")?;
        let session_id = field(p, "sessionId")?;
        let members = self.store.apply("task.members", json!({"taskId": task}))?;
        if !members.as_array().is_some_and(|m| m.iter().any(|s| s["id"].as_str() == Some(session_id))) {
            return Err("This session is not on this card.".into());
        }
        let session = self.store.apply("session.get", json!({"sessionId": session_id}))?;
        let who = session["name"].as_str().filter(|n| !n.trim().is_empty()).unwrap_or("This session").to_owned();
        let ws = self.store.apply("workspace.get", json!({"workspaceId": field(&session, "workspaceId")?}))?;
        let workspace = checked_directory(field(&ws, "path")?).map_err(|_| "This project's folder is not available.".to_string())?;
        let base = p["base"].as_str().map(str::trim).filter(|b| !b.is_empty()).unwrap_or(DEFAULT_BASE).to_owned();
        let scope = p["scope"].as_str().unwrap_or("branch");
        let tree = session["worktree"].as_str().filter(|s| !s.trim().is_empty()).map(PathBuf::from);
        let branch = session["branch"].as_str().unwrap_or("").trim().to_owned();
        let with_session = |mut v: Value| {
            v["session"] = json!({"id": session_id, "name": who});
            v["taskId"] = json!(task);
            Ok(v)
        };
        // Frame 08c: a session that works directly in the project folder has no branch to review.
        let Some(tree) = tree else {
            if scope == "uncommitted" {
                if op == "review.file" {
                    return with_session(self.review_file_uncommitted(&workspace, p));
                }
                return with_session(uncommitted(&workspace));
            }
            return with_session(problem("noWorktree", format!("{who} has no worktree branch to review"),
                format!("Review compares a session's worktree branch with main. {who} works directly in the project folder.")));
        };
        let (target, guard) = match locate(&workspace, &tree, &branch, &who) {
            Ok(pair) => pair,
            Err(v) => {
                let mut v = v;
                v["branch"] = json!(branch);
                return with_session(v);
            }
        };
        match op {
            "review.summary" => with_session(summary(&target, &guard, &base, &who)),
            "review.file" => {
                let section = p["section"].as_str().and_then(Section::parse).ok_or("Choose a file to review.")?;
                let path = field(p, "path")?;
                // The reply must match the tip the list was read at; a moved branch asks for a reload.
                if let Some(seen) = p["head"].as_str().filter(|h| !h.is_empty()) {
                    if seen != target.head {
                        return with_session(problem("stale", format!("Branch {} moved", target.branch),
                            "New commits arrived since this list was loaded. Retry to reload it.".into()));
                    }
                }
                let mb = if section == Section::Committed {
                    let Some(base_oid) = commit_of(&target.repo, &guard, &format!("refs/heads/{base}")).filter(|_| valid_branch(&base)) else {
                        return with_session(problem("noBase", format!("No local {base} branch to compare with"), "Choose a local branch, then retry.".into()));
                    };
                    let run = git_text(&target.repo, &guard, &["merge-base", "--end-of-options", &base_oid, &target.head]);
                    match run.filter(|o| is_oid(o)) {
                        Some(mb) => Some(mb),
                        None => return with_session(problem("unrelated", "No common history".into(), "Retry.".into())),
                    }
                } else {
                    None
                };
                with_session(file_patch(&target.tree, &guard, mb.as_deref(), &target.head, section, path))
            }
            _ => Err(format!("Unknown review request: {op}")),
        }
    }

    fn review_file_uncommitted(&self, workspace: &Path, p: &Value) -> Value {
        let Some(section) = p["section"].as_str().and_then(Section::parse).filter(|s| *s != Section::Committed) else {
            return problem("failed", "Choose a file to review".into(), "Retry.".into());
        };
        let Some(path) = p["path"].as_str() else {
            return problem("failed", "Choose a file to review".into(), "Retry.".into());
        };
        let Ok(guard) = Guard::for_repo(workspace) else {
            return problem("notGit", "This repository can't be reviewed".into(), "Retry.".into());
        };
        let Some(head) = commit_of(workspace, &guard, "HEAD") else {
            return problem("missingBranch", "This repository has no commits yet".into(), "Retry.".into());
        };
        file_patch(workspace, &guard, None, &head, section, path)
    }
}

#[cfg(test)]
#[path = "tests/review.rs"]
mod tests;
