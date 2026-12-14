//! Editable Space setup (docs/team/2026-12-11-loki-editable-setup.md): the Space-wide parts of
//! "Set up <Space> on this Mac" that `desktop.spaceUpdate` sends to `PATCH /v1/spaces/:id`:
//!
//! - `pinnedBrief`: the brief every new agent receives (up to 1200 characters, may be empty);
//! - `requiredKeys`: `[{key, description, required}]`, the names of the keys each device needs.
//!   Names only: the values stay in each device's local store (`desktop.spaceSecretSet`);
//! - `folders`: the starter folders every device makes under `./<space>-ws/`.
//!
//! Same rules as `relay/src/setup.ts`, checked here so a typo never costs a round trip. A relay
//! deployed before these fields answers "Send a Space field to change ..." (or the settings-only
//! answer of W3): the op then says to update the relay. The Space detail carries `setupEdit: 1`
//! on a relay that has them; the wizard checks it before offering Space-wide edits.

use serde_json::{json, Map, Value};

pub(crate) const UPDATE_RELAY_SETUP: &str =
    "This Cloud Relay can't change the Space's setup for everyone yet. Update the relay, then try again.";
/// What a relay without the setup fields answers a PATCH that only has them.
pub(crate) const NO_SPACE_FIELD: &str = "Send a Space field to change";
pub(crate) const RELAY_KEY: &str = "CENTURY_RELAY_SECRET";
const BRIEF_MAX: usize = 1200;
const KEYS_MAX: usize = 24;
const KEY_DESCRIPTION_MAX: usize = 200;
const FOLDERS_MAX: usize = 12;
const REPOS_MAX: usize = 30;
const REPO_URL_MAX: usize = 500;
const REPO_BRANCH_MAX: usize = 128;
pub(crate) const SETUP_FIELDS: [&str; 5] = ["pinnedBrief", "requiredKeys", "folders", "repos", "autoCheckpoint"];
pub(crate) const REPOS_START_MARKER: &str = "<!-- century:repos -->";
pub(crate) const REPOS_END_MARKER: &str = "<!-- /century:repos -->";

fn key_ok(key: &str) -> bool {
    let mut chars = key.chars();
    key.len() <= 64
        && chars.next().is_some_and(|c| c.is_ascii_uppercase())
        && chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

fn is_windows_reserved(stem: &str) -> bool {
    const RESERVED: [&str; 4] = ["con", "prn", "aux", "nul"];
    let lower = stem.to_ascii_lowercase();
    let numbered = |p: &str| lower.strip_prefix(p).is_some_and(|n| n.len() == 1 && matches!(n.as_bytes()[0], b'1'..=b'9'));
    RESERVED.contains(&lower.as_str()) || numbered("com") || numbered("lpt")
}

fn folder_ok(name: &str) -> bool {
    let mut chars = name.chars();
    name.len() <= 40
        && chars.next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        && !is_windows_reserved(name)
}

pub(crate) fn repo_name_ok(name: &str) -> bool {
    if name.is_empty() || name.len() > 64 || name == "." || name == ".." || name.ends_with('.') {
        return false;
    }
    if !name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_' | '.')) {
        return false;
    }
    let stem = name.split('.').next().unwrap_or(name);
    !is_windows_reserved(stem)
}

fn host_ok(host: &str) -> bool {
    !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

pub(crate) fn repo_url_error(url: &str) -> Option<&'static str> {
    if url.is_empty() || url.len() > REPO_URL_MAX || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Some("Repo URL must be https://, git@host:path, or ssh:// with no spaces.");
    }
    if let Some(rest) = url.strip_prefix("https://") {
        let Some(slash) = rest.find('/') else {
            return Some("Repo URL needs a host and path, like https://github.com/org/repo.git.");
        };
        if slash == 0 || slash == rest.len() - 1 {
            return Some("Repo URL needs a host and path, like https://github.com/org/repo.git.");
        }
        let authority = &rest[..slash];
        if authority.contains('@') {
            return Some("Repo URL must not contain a username or password.");
        }
        let host = authority.split(':').next().unwrap_or("");
        if !host_ok(host) {
            return Some("Repo URL has an invalid host.");
        }
        return None;
    }
    if let Some(rest) = url.strip_prefix("ssh://") {
        let Some(slash) = rest.find('/') else {
            return Some("Repo URL needs a host and path, like ssh://git@github.com/org/repo.git.");
        };
        if slash == 0 || slash == rest.len() - 1 {
            return Some("Repo URL needs a host and path, like ssh://git@github.com/org/repo.git.");
        }
        let mut authority = &rest[..slash];
        if let Some(at) = authority.find('@') {
            let user = &authority[..at];
            if user != "git" {
                return Some("Repo URL must not contain a username or password.");
            }
            authority = &authority[at + 1..];
        }
        let host = authority.split(':').next().unwrap_or("");
        if !host_ok(host) {
            return Some("Repo URL has an invalid host.");
        }
        return None;
    }
    if let Some(rest) = url.strip_prefix("git@") {
        let Some(colon) = rest.find(':') else {
            return Some("SSH repo URL looks like git@github.com:org/repo.git.");
        };
        if colon == 0 || colon == rest.len() - 1 {
            return Some("SSH repo URL looks like git@github.com:org/repo.git.");
        }
        let host = &rest[..colon];
        let path = &rest[colon + 1..];
        if !host_ok(host) || host.contains('/') || host.contains('@') || path.is_empty() || path.starts_with('/') {
            return Some("SSH repo URL looks like git@github.com:org/repo.git.");
        }
        return None;
    }
    Some("Repo URL must start with https://, git@, or ssh://.")
}

pub(crate) fn git_branch_ok(branch: &str) -> bool {
    if branch.is_empty() || branch.len() > REPO_BRANCH_MAX || branch.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    if branch.starts_with(['/', '.', '-']) || branch.ends_with(['/', '.']) || branch.ends_with(".lock") {
        return false;
    }
    if branch.contains("..") || branch.contains("@{") || branch.contains("//") {
        return false;
    }
    if branch.chars().any(|c| matches!(c, '~' | '^' | ':' | '?' | '*' | '[' | '\\')) {
        return false;
    }
    branch.split('/').all(|p| !p.is_empty() && !p.starts_with('.') && !p.ends_with(".lock"))
}

pub(crate) fn repos(v: &Value) -> Result<Value, String> {
    let rows = v
        .as_array()
        .filter(|a| a.len() <= REPOS_MAX)
        .ok_or_else(|| format!("Keep at most {REPOS_MAX} repositories."))?;
    let mut out: Vec<Value> = Vec::new();
    for row in rows {
        if !row.is_object() {
            return Err("Each repo has a name and a url.".into());
        }
        let name = row["name"].as_str().map(str::trim).unwrap_or_default();
        if !repo_name_ok(name) {
            return Err("Repo names use lowercase letters, digits, -, _ and . (1–64 chars, no Windows reserved names).".into());
        }
        if out.iter().any(|r| r["name"] == name) {
            return Err(format!("{name} is in the repo list twice."));
        }
        let url = row["url"].as_str().map(str::trim).unwrap_or_default();
        if let Some(err) = repo_url_error(url) {
            return Err(err.into());
        }
        let mut entry = Map::new();
        entry.insert("name".into(), json!(name));
        entry.insert("url".into(), json!(url));
        if let Some(raw_branch) = row.get("branch").filter(|b| !b.is_null()) {
            let b = raw_branch.as_str().ok_or("Repo branch must be text.")?.trim();
            if !b.is_empty() {
                if !git_branch_ok(b) {
                    return Err(format!("Invalid git branch name: {b}."));
                }
                entry.insert("branch".into(), json!(b));
            }
        }
        out.push(Value::Object(entry));
    }
    Ok(Value::Array(out))
}

pub(crate) fn auto_checkpoint(v: &Value) -> Result<Value, String> {
    v.as_bool()
        .map(|b| json!(b))
        .ok_or_else(|| "autoCheckpoint must be true or false.".to_owned())
}

/// Renders the `<!-- century:repos --> ... <!-- /century:repos -->` block in `docs/SETUP.md`,
/// leaving every other line of the file untouched.
pub(crate) fn update_setup_md_repos(existing: &str, repos_list: &[Value]) -> String {
    let mut lines = Vec::new();
    lines.push(REPOS_START_MARKER.to_owned());
    lines.push("## Repositories".to_owned());
    if repos_list.is_empty() {
        lines.push("_No repositories configured yet._".to_owned());
    } else {
        for r in repos_list {
            let name = r["name"].as_str().unwrap_or("");
            let url = r["url"].as_str().unwrap_or("");
            let branch = r["branch"].as_str().unwrap_or("");
            if branch.is_empty() {
                lines.push(format!("- `{name}` — {url}"));
            } else {
                lines.push(format!("- `{name}` — {url} (branch `{branch}`)"));
            }
        }
    }
    lines.push(REPOS_END_MARKER.to_owned());
    let block = lines.join("\n");

    let norm = existing.replace("\r\n", "\n").replace('\r', "\n");
    if let (Some(start), Some(end_rel)) = (norm.find(REPOS_START_MARKER), norm.find(REPOS_END_MARKER)) {
        if end_rel >= start {
            let end = end_rel + REPOS_END_MARKER.len();
            return format!("{}{}{}", &norm[..start], block, &norm[end..]);
        }
    }
    let trimmed = norm.trim_end_matches('\n');
    if trimmed.is_empty() {
        format!("{block}\n")
    } else {
        format!("{trimmed}\n\n{block}\n")
    }
}

pub(crate) fn brief(v: &Value) -> Result<Value, String> {
    let text = v.as_str().ok_or("The Space brief is text.")?.replace("\r\n", "\n").replace('\r', "\n");
    let text = text.trim();
    if text.chars().count() > BRIEF_MAX || text.contains('\0') {
        return Err(format!("The Space brief is up to {BRIEF_MAX} characters."));
    }
    Ok(json!(text))
}

pub(crate) fn required_keys(v: &Value) -> Result<Value, String> {
    let rows = v.as_array().filter(|a| a.len() <= KEYS_MAX).ok_or(format!("Keep at most {KEYS_MAX} required keys."))?;
    let mut out: Vec<Value> = Vec::new();
    for row in rows {
        let key = row["key"].as_str().map(str::trim).unwrap_or_default();
        if !key_ok(key) {
            return Err("Key names use capital letters, digits and _ and start with a letter, like OPENAI_API_KEY.".into());
        }
        if key == RELAY_KEY {
            return Err(format!("{RELAY_KEY} comes from the relay connection; it is not a Space key."));
        }
        if out.iter().any(|r| r["key"] == key) {
            return Err(format!("{key} is in the list twice."));
        }
        let description = row["description"].as_str().map(str::trim).unwrap_or_default();
        if description.chars().count() > KEY_DESCRIPTION_MAX || description.chars().any(char::is_control) {
            return Err(format!("A key description is one line of at most {KEY_DESCRIPTION_MAX} characters."));
        }
        // Only the name, the description and required/optional: a value never leaves the device.
        out.push(json!({ "key": key, "description": description, "required": row["required"].as_bool() != Some(false) }));
    }
    Ok(Value::Array(out))
}

pub(crate) fn folders(v: &Value) -> Result<Value, String> {
    let rows = v.as_array().filter(|a| a.len() <= FOLDERS_MAX).ok_or(format!("Keep at most {FOLDERS_MAX} starter folders."))?;
    let mut out: Vec<&str> = Vec::new();
    for row in rows {
        let name = row.as_str().map(str::trim).unwrap_or_default();
        if !folder_ok(name) {
            return Err("Folder names use lowercase letters, digits, - and _ (up to 40), like design or repos.".into());
        }
        if out.contains(&name) {
            return Err(format!("{name}/ is in the list twice."));
        }
        out.push(name);
    }
    Ok(json!(out))
}

/// Adds the setup fields `p` carries to a `PATCH /v1/spaces/:id` body, checked.
pub(crate) fn add_fields(p: &Value, body: &mut Map<String, Value>) -> Result<(), String> {
    for key in SETUP_FIELDS {
        let Some(v) = p.get(key).filter(|v| !v.is_null()) else { continue };
        let checked = match key {
            "pinnedBrief" => brief(v)?,
            "requiredKeys" => required_keys(v)?,
            "folders" => folders(v)?,
            "repos" => repos(v)?,
            "autoCheckpoint" => auto_checkpoint(v)?,
            _ => continue,
        };
        body.insert(key.to_owned(), checked);
    }
    Ok(())
}

/// True when the body changes the Space's setup (so an old relay's answer means "update it").
pub(crate) fn has_setup(body: &Value) -> bool {
    SETUP_FIELDS.iter().any(|k| body.get(*k).is_some())
}

/// The chat channel the pinned brief is posted to on first join: #general when this device
/// joins it, else the first channel it joins (a Space may have no #general at all).
pub(crate) fn brief_channel<'a>(joined: &[&'a str]) -> Option<&'a str> {
    joined.iter().copied().find(|n| *n == "general").or_else(|| joined.first().copied())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(p: Value) -> Result<Value, String> {
        let mut map = Map::new();
        add_fields(&p, &mut map).map(|_| Value::Object(map))
    }

    #[test]
    fn brief_is_trimmed_one_text_and_may_be_empty() {
        assert_eq!(body(json!({"pinnedBrief": "  Read rules/AGENTS.md.\r\nThen #news. "})).unwrap(), json!({"pinnedBrief": "Read rules/AGENTS.md.\nThen #news."}));
        assert_eq!(body(json!({"pinnedBrief": ""})).unwrap(), json!({"pinnedBrief": ""}));
        assert!(body(json!({"pinnedBrief": 3})).is_err());
        assert!(body(json!({"pinnedBrief": "x".repeat(1201)})).unwrap_err().contains("1200"));
        assert_eq!(body(json!({"pinnedBrief": "ก".repeat(1200)})).unwrap()["pinnedBrief"].as_str().unwrap().chars().count(), 1200, "Thai counts characters");
    }

    #[test]
    fn required_keys_carry_names_never_values() {
        let out = body(json!({"requiredKeys": [
            {"key": "OPENAI_API_KEY", "description": " review bot ", "value": "sk-secret"},
            {"key": "SENTRY_DSN", "required": false},
        ]}))
        .unwrap();
        assert_eq!(out["requiredKeys"], json!([
            {"key": "OPENAI_API_KEY", "description": "review bot", "required": true},
            {"key": "SENTRY_DSN", "description": "", "required": false},
        ]));
        assert!(!out.to_string().contains("sk-secret"));
        for bad in ["lower", "1KEY", "A-B", "", RELAY_KEY] {
            assert!(body(json!({"requiredKeys": [{"key": bad}]})).is_err(), "{bad}");
        }
        assert!(body(json!({"requiredKeys": [{"key": "A"}, {"key": "A"}]})).unwrap_err().contains("twice"));
        assert!(body(json!({"requiredKeys": [{"key": "A", "description": "a\nb"}]})).is_err());
        let many: Vec<Value> = (0..25).map(|i| json!({"key": format!("K{i}")})).collect();
        assert!(body(json!({"requiredKeys": many})).is_err());
        assert_eq!(body(json!({"requiredKeys": []})).unwrap(), json!({"requiredKeys": []}));
    }

    #[test]
    fn folders_are_portable_names() {
        assert_eq!(body(json!({"folders": ["docs", "rules", "design-assets", "repos"]})).unwrap()["folders"], json!(["docs", "rules", "design-assets", "repos"]));
        for bad in ["Docs", ".git", "a/b", "..", "con", "lpt1", "com9", "", "a b"] {
            assert!(body(json!({"folders": [bad]})).is_err(), "{bad}");
        }
        assert!(body(json!({"folders": ["com10"]})).is_ok(), "only COM1-9 are devices");
        assert!(body(json!({"folders": ["docs", "docs"]})).unwrap_err().contains("twice"));
    }

    #[test]
    fn setup_fields_are_detected() {
        assert!(has_setup(&json!({"pinnedBrief": ""})));
        assert!(!has_setup(&json!({"name": "x"})));
        assert_eq!(body(json!({"name": "x"})).unwrap(), json!({}));
    }

    #[test]
    fn the_brief_goes_to_general_or_the_first_channel_joined() {
        assert_eq!(brief_channel(&["dev", "general"]), Some("general"));
        assert_eq!(brief_channel(&["onboarding", "news"]), Some("onboarding"));
        assert_eq!(brief_channel(&[]), None);
    }

    #[test]
    fn repos_validation_rejects_credentials_and_reserved_names() {
        let ok = body(json!({"repos": [
            {"name": "loom-pitch", "url": "https://github.com/org/loom-pitch.git", "branch": "main"},
            {"name": "api_v2.0", "url": "git@github.com:org/api.git"},
            {"name": "web", "url": "ssh://git@github.com/org/web.git", "branch": "release/v1"},
            {"name": "plain-ssh", "url": "ssh://github.com/org/plain.git", "branch": ""}
        ]}))
        .unwrap();
        assert_eq!(
            ok["repos"],
            json!([
                {"name": "loom-pitch", "url": "https://github.com/org/loom-pitch.git", "branch": "main"},
                {"name": "api_v2.0", "url": "git@github.com:org/api.git"},
                {"name": "web", "url": "ssh://git@github.com/org/web.git", "branch": "release/v1"},
                {"name": "plain-ssh", "url": "ssh://github.com/org/plain.git"}
            ])
        );
        assert_eq!(body(json!({"repos": []})).unwrap(), json!({"repos": []}));
        for bad_name in ["", ".", "..", "Upper", "a/b", "a b", "con", "nul", "prn.txt", "com1", "lpt9", "trail.", &"x".repeat(65)] {
            assert!(
                body(json!({"repos": [{"name": bad_name, "url": "https://github.com/org/r.git"}]})).is_err(),
                "bad name: {bad_name}"
            );
        }
        assert!(body(json!({"repos": [{"name": "com10", "url": "https://github.com/org/r.git"}]})).is_ok());
        assert!(body(json!({"repos": [
            {"name": "a", "url": "https://github.com/o/a.git"},
            {"name": "a", "url": "https://github.com/o/b.git"}
        ]}))
        .unwrap_err()
        .contains("twice"));

        for bad_url in [
            "",
            "https://github.com",
            "https://github.com/",
            "http://github.com/org/r.git",
            "file:///tmp/repo.git",
            "/local/path",
            "https://user:ghp_secret@github.com/org/r.git",
            "https://token@github.com/org/r.git",
            "ssh://user:pass@github.com/org/r.git",
            "ssh://alice@github.com/org/r.git",
            "git@github.com:",
            "https://github.com/org/r.git extra",
        ] {
            assert!(
                body(json!({"repos": [{"name": "r", "url": bad_url}]})).is_err(),
                "bad url: {bad_url}"
            );
        }

        for bad_branch in ["-flag", "a..b", "a@{b}", "a//b", "a~1", "a^b", "a:b", "/lead", "trail/", "a.lock", "a b"] {
            assert!(
                body(json!({"repos": [{"name": "r", "url": "https://github.com/o/r.git", "branch": bad_branch}]})).is_err(),
                "bad branch: {bad_branch}"
            );
        }

        let many: Vec<Value> = (0..31)
            .map(|i| json!({"name": format!("r{i}"), "url": format!("https://github.com/o/r{i}.git")}))
            .collect();
        assert!(body(json!({"repos": many})).unwrap_err().contains("30"));
        assert_eq!(body(json!({"autoCheckpoint": false})).unwrap(), json!({"autoCheckpoint": false}));
        assert!(body(json!({"autoCheckpoint": "yes"})).is_err());
    }

    #[test]
    fn setup_md_repos_block_replaces_only_between_markers() {
        let orig = "# Setup\n\nKeep me.\n\n<!-- century:repos -->\nold\n<!-- /century:repos -->\n\nFooter stays.\n";
        let updated = update_setup_md_repos(
            orig,
            &[json!({"name": "loom-pitch", "url": "https://github.com/org/loom-pitch.git", "branch": "main"})],
        );
        assert!(updated.contains("Keep me."));
        assert!(updated.contains("Footer stays."));
        assert!(!updated.contains("\nold\n"));
        assert!(updated.contains("`loom-pitch` — https://github.com/org/loom-pitch.git (branch `main`)"));

        let appended = update_setup_md_repos("# Setup\n\nIntro.\n", &[]);
        assert!(appended.starts_with("# Setup\n\nIntro.\n\n<!-- century:repos -->"));
        assert!(appended.contains("No repositories configured yet."));
    }
}
