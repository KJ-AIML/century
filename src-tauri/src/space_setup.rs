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
pub(crate) const SETUP_FIELDS: [&str; 3] = ["pinnedBrief", "requiredKeys", "folders"];

fn key_ok(key: &str) -> bool {
    let mut chars = key.chars();
    key.len() <= 64
        && chars.next().is_some_and(|c| c.is_ascii_uppercase())
        && chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

fn folder_ok(name: &str) -> bool {
    const RESERVED: [&str; 4] = ["con", "prn", "aux", "nul"];
    let numbered = |p: &str| name.strip_prefix(p).is_some_and(|n| n.len() == 1 && matches!(n.as_bytes()[0], b'1'..=b'9'));
    let mut chars = name.chars();
    name.len() <= 40
        && chars.next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        && !RESERVED.contains(&name)
        && !numbered("com")
        && !numbered("lpt")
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
            _ => folders(v)?,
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
}
