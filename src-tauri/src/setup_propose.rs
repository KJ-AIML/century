//! Agent-proposed Space setup changes (docs/team/2026-12-13-grok-space-setup.md).
//!
//! `century-board setup show` prints the current Space setup. `setup propose` checks a JSON
//! proposal with the same rules as `space_setup.rs` and `relay/src/setup.ts`, then stores a
//! pending request (`setup.propose`, like `prompt.open`). Nothing is written until the owner
//! presses Apply for everyone (`desktop.spaceSetupApply`), which runs the existing Space ops in
//! order and reports which step failed if one does.

use crate::space_channels::{channel_name_error, channel_slug};
use crate::space_setup::{self, RELAY_KEY};
use crate::spaces::is_syncable_rel_path;
use crate::store::Store;
use crate::team::Team;
use serde_json::{json, Map, Value};
use std::path::Path;

const FILE_MAX: usize = 512 * 1024;
const SUMMARY_MAX: usize = 300;
const WORK_ROOMS: [&str; 3] = ["task-board", "issues", "share-resources"];
pub(crate) const SETUP_ANSWER_FENCE: &str = "century-setup";

/// Current setup as JSON for `century-board setup show`.
pub fn show(detail: &Value) -> Value {
    let space = &detail["space"];
    let keys: Vec<Value> = space["blueprint"]["credentials"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|k| k["key"] != RELAY_KEY)
        .map(|k| {
            json!({
                "key": k["key"],
                "description": k["scope"].as_str().or(k["description"].as_str()).unwrap_or(""),
                "required": k["required"].as_bool() != Some(false),
            })
        })
        .collect();
    let folders = match space["blueprint"]["folders"].as_array() {
        Some(f) if !f.is_empty() => json!(f),
        _ => json!(["repos", "docs", "rules", "share-resources"]),
    };
    let repos: Vec<Value> = space["blueprint"]["repos"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let name = r["name"].as_str()?;
            let url = r["url"].as_str()?;
            let mut obj = Map::new();
            obj.insert("name".into(), json!(name));
            obj.insert("url".into(), json!(url));
            if let Some(b) = r["branch"].as_str().filter(|s| !s.is_empty()) {
                obj.insert("branch".into(), json!(b));
            }
            Some(Value::Object(obj))
        })
        .collect();
    let auto_checkpoint = space["blueprint"]["autoCheckpoint"].as_bool().unwrap_or(true);
    let channels: Vec<Value> = detail["channels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["kind"] == "chat" && c["archived"] != true)
        .map(|c| json!({"id": c["id"], "name": c["name"], "topic": c["topic"].as_str().unwrap_or("")}))
        .collect();
    let files: Vec<Value> = detail["files"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|f| f["relPath"].as_str().map(|p| json!({"relPath": p})))
        .collect();
    json!({
        "spaceId": space["id"],
        "name": space["name"],
        "brief": space["pinnedBrief"].as_str().unwrap_or(""),
        "requiredKeys": keys,
        "folders": folders,
        "repos": repos,
        "autoCheckpoint": auto_checkpoint,
        "channels": channels,
        "files": files,
    })
}

/// A checked proposal plus the snapshot used on the card and the apply steps.
pub fn check_proposal(input: &Value, detail: &Value) -> Result<Value, String> {
    if !input.is_object() {
        return Err("Give the proposal as JSON: {\"summary\", \"brief\", \"requiredKeys\", \"folders\", \"channels\", \"files\"}.".into());
    }
    let summary = clip_line(input["summary"].as_str().unwrap_or(""), SUMMARY_MAX);
    let mut proposal = Map::new();
    if !summary.is_empty() {
        proposal.insert("summary".into(), json!(summary));
    }
    if let Some(v) = input.get("brief").filter(|v| !v.is_null()) {
        proposal.insert("brief".into(), space_setup::brief(v)?);
    }
    if let Some(v) = input.get("requiredKeys").filter(|v| !v.is_null()) {
        proposal.insert("requiredKeys".into(), space_setup::required_keys(v)?);
    }
    if let Some(v) = input.get("folders").filter(|v| !v.is_null()) {
        proposal.insert("folders".into(), space_setup::folders(v)?);
    }
    if let Some(v) = input.get("repos").filter(|v| !v.is_null()) {
        proposal.insert("repos".into(), check_repos_proposal(v, detail)?);
    }
    if let Some(v) = input.get("autoCheckpoint").filter(|v| !v.is_null()) {
        proposal.insert("autoCheckpoint".into(), space_setup::auto_checkpoint(v)?);
    }
    if let Some(v) = input.get("channels").filter(|v| !v.is_null()) {
        proposal.insert("channels".into(), check_channels(v, detail)?);
    }
    if let Some(v) = input.get("files").filter(|v| !v.is_null()) {
        proposal.insert("files".into(), check_files(v)?);
    }
    let steps = steps_of(&proposal, detail)?;
    if steps.is_empty() {
        return Err("The proposal has no changes.".into());
    }
    let title = if summary.is_empty() {
        change_title(&proposal)
    } else {
        summary.clone()
    };
    let before = before_of(detail, &proposal);
    Ok(json!({
        "kind": "setup",
        "title": title,
        "detail": change_detail(&proposal),
        "proposal": proposal,
        "before": before,
        "steps": steps,
        "spaceId": detail["space"]["id"],
        "options": [
            {"id": "apply", "label": "Apply for everyone"},
            {"id": "reject", "label": "Reject"}
        ],
        "questions": [],
        "text": false,
    }))
}

fn clip_line(text: &str, max: usize) -> String {
    let clean: String = text.chars().filter(|c| *c == ' ' || !c.is_control()).collect();
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    match clean.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &clean[..end]),
        None => clean,
    }
}

fn chats(detail: &Value) -> Vec<&Value> {
    detail["channels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["kind"] == "chat" && c["archived"] != true)
        .collect()
}

fn find_chat<'a>(detail: &'a Value, name: &str) -> Option<&'a Value> {
    let want = channel_slug(name);
    chats(detail).into_iter().find(|c| c["name"] == want || c["name"] == name)
}

fn check_channels(v: &Value, detail: &Value) -> Result<Value, String> {
    let obj = v.as_object().ok_or("\"channels\" is {add, rename, topic, remove}.")?;
    for key in obj.keys() {
        if !matches!(key.as_str(), "add" | "rename" | "topic" | "remove") {
            return Err(format!("Unknown channels field \"{key}\"."));
        }
    }
    let mut out = Map::new();
    let mut names: Vec<String> = chats(detail)
        .into_iter()
        .filter_map(|c| c["name"].as_str().map(str::to_owned))
        .collect();

    let add = list(v, "add")?;
    let mut added = Vec::new();
    for row in add {
        let name = row_name(row, "add")?;
        if let Some(err) = channel_name_error(&name) {
            return Err(err.into());
        }
        let slug = channel_slug(&name);
        if WORK_ROOMS.contains(&slug.as_str()) {
            return Err(format!("#{slug} is the name of a work room. Pick another name."));
        }
        if names.iter().any(|n| n == &slug) {
            return Err(format!("#{slug} is already in this Space."));
        }
        names.push(slug.clone());
        let topic = row["topic"].as_str().unwrap_or("").replace(['\r', '\n'], " ");
        let topic: String = topic.trim().chars().take(240).collect();
        added.push(json!({"name": name.trim(), "topic": topic}));
    }
    if !added.is_empty() {
        out.insert("add".into(), json!(added));
    }

    let mut renamed = Vec::new();
    for row in list(v, "rename")? {
        let from = row_field(row, "from").or_else(|_| row_field(row, "name"))?;
        let to = row_field(row, "to")?;
        let from_slug = channel_slug(&from);
        if find_chat(detail, &from).is_none() && !names.iter().any(|n| n == &from_slug) {
            return Err(format!("#{from_slug} is not a chat channel in this Space."));
        }
        if let Some(err) = channel_name_error(&to) {
            return Err(err.into());
        }
        let to_slug = channel_slug(&to);
        if WORK_ROOMS.contains(&to_slug.as_str()) {
            return Err(format!("#{to_slug} is the name of a work room. Pick another name."));
        }
        if names.iter().any(|n| n == &to_slug && *n != from_slug) {
            return Err(format!("#{to_slug} is already in this Space."));
        }
        if let Some(n) = names.iter_mut().find(|n| *n == &from_slug) {
            *n = to_slug.clone();
        }
        renamed.push(json!({"from": from_slug, "to": to.trim()}));
    }
    if !renamed.is_empty() {
        out.insert("rename".into(), json!(renamed));
    }

    let mut topics = Vec::new();
    for row in list(v, "topic")? {
        let name = row_name(row, "topic")?;
        let slug = channel_slug(&name);
        if find_chat(detail, &name).is_none() && !names.iter().any(|n| n == &slug) {
            return Err(format!("#{slug} is not a chat channel in this Space."));
        }
        let topic = row["topic"].as_str().ok_or("Each topic change needs \"topic\".")?.replace(['\r', '\n'], " ");
        let topic: String = topic.trim().chars().take(240).collect();
        topics.push(json!({"name": slug, "topic": topic}));
    }
    if !topics.is_empty() {
        out.insert("topic".into(), json!(topics));
    }

    let mut removed = Vec::new();
    for row in list(v, "remove")? {
        let name = match row {
            Value::String(s) => s.clone(),
            _ => row_name(row, "remove")?,
        };
        let slug = channel_slug(&name);
        if find_chat(detail, &name).is_none() && !names.iter().any(|n| n == &slug) {
            return Err(format!("#{slug} is not a chat channel in this Space."));
        }
        names.retain(|n| n != &slug);
        removed.push(json!(slug));
    }
    if !removed.is_empty() {
        out.insert("remove".into(), json!(removed));
    }
    if names.is_empty() {
        return Err("A Space keeps at least one chat channel.".into());
    }
    Ok(Value::Object(out))
}

fn list<'a>(v: &'a Value, key: &str) -> Result<&'a [Value], String> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(&[]),
        Some(Value::Array(a)) => Ok(a),
        Some(_) => Err(format!("\"channels.{key}\" must be a list.")),
    }
}

fn row_name(row: &Value, field: &str) -> Result<String, String> {
    match row {
        Value::String(s) => Ok(s.clone()),
        _ => row["name"].as_str().map(str::to_owned).filter(|s| !s.trim().is_empty())
            .ok_or_else(|| format!("Each channels.{field} item needs a name.")),
    }
}

fn row_field(row: &Value, key: &str) -> Result<String, String> {
    row[key].as_str().map(str::to_owned).filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Each rename needs \"{key}\"."))
}

fn check_repos_proposal(v: &Value, detail: &Value) -> Result<Value, String> {
    if v.is_array() {
        return space_setup::repos(v);
    }
    let obj = v.as_object().ok_or("\"repos\" must be a list or {add, remove}.")?;
    for key in obj.keys() {
        if !matches!(key.as_str(), "add" | "remove") {
            return Err(format!("Unknown repos field \"{key}\"."));
        }
    }
    let mut out = Map::new();
    let add_raw = match obj.get("add") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) => space_setup::repos(&Value::Array(a.clone()))?
            .as_array()
            .cloned()
            .unwrap_or_default(),
        Some(_) => return Err("\"repos.add\" must be a list.".into()),
    };
    let mut remove_raw = Vec::new();
    match obj.get("remove") {
        None | Some(Value::Null) => {}
        Some(Value::Array(a)) => {
            for item in a {
                let name = match item {
                    Value::String(s) => s.trim(),
                    _ => item["name"].as_str().map(str::trim).unwrap_or(""),
                };
                if name.is_empty() {
                    return Err("Each repos.remove item needs a repo name.".into());
                }
                remove_raw.push(json!(name));
            }
        }
        Some(_) => return Err("\"repos.remove\" must be a list.".into()),
    }
    if !add_raw.is_empty() {
        out.insert("add".into(), Value::Array(add_raw));
    }
    if !remove_raw.is_empty() {
        out.insert("remove".into(), Value::Array(remove_raw));
    }
    let proposal_val = Value::Object(out);
    // Validate the resulting merged repo list now (uniqueness, max 30, etc.).
    let _ = merged_repos(&proposal_val, detail)?;
    Ok(proposal_val)
}

fn merged_repos(repos_prop: &Value, detail: &Value) -> Result<Value, String> {
    if repos_prop.is_array() {
        return space_setup::repos(repos_prop);
    }
    let mut current: Vec<Value> = show(detail)["repos"].as_array().cloned().unwrap_or_default();
    if let Some(removes) = repos_prop.get("remove").and_then(Value::as_array) {
        for r in removes {
            let name = r.as_str().unwrap_or("");
            if !current.iter().any(|c| c["name"] == name) {
                return Err(format!("Repo \"{name}\" is not in this Space."));
            }
            current.retain(|c| c["name"] != name);
        }
    }
    if let Some(adds) = repos_prop.get("add").and_then(Value::as_array) {
        for a in adds {
            let name = a["name"].as_str().unwrap_or("");
            if current.iter().any(|c| c["name"] == name) {
                return Err(format!("Repo \"{name}\" is already in this Space."));
            }
            current.push(a.clone());
        }
    }
    space_setup::repos(&Value::Array(current))
}

fn check_files(v: &Value) -> Result<Value, String> {
    let rows = v.as_array().ok_or("\"files\" must be a list of {relPath, content}.")?;
    if rows.len() > 24 {
        return Err("Keep at most 24 files in one proposal.".into());
    }
    let mut out = Vec::new();
    for row in rows {
        let rel = row["relPath"].as_str().map(str::trim).unwrap_or("");
        if !is_syncable_rel_path(rel) {
            return Err("Files must be inside docs/, rules/ or share-resources/.".into());
        }
        let content = row["content"].as_str().ok_or(format!("{rel} needs \"content\"."))?;
        if content.len() > FILE_MAX || content.contains('\0') {
            return Err("A Space file is at most 512 KiB.".into());
        }
        if rel.ends_with(".json") || rel.ends_with(".JSON") {
            serde_json::from_str::<Value>(content).map_err(|e| format!("Not valid JSON in {rel}: {e}"))?;
        }
        if out.iter().any(|f: &Value| f["relPath"] == rel) {
            return Err(format!("{rel} is listed twice."));
        }
        out.push(json!({"relPath": rel, "content": content.replace("\r\n", "\n").replace('\r', "\n")}));
    }
    Ok(json!(out))
}

fn steps_of(proposal: &Map<String, Value>, detail: &Value) -> Result<Vec<Value>, String> {
    let mut steps = Vec::new();
    let mut update = Map::new();
    if let Some(v) = proposal.get("brief") {
        update.insert("pinnedBrief".into(), v.clone());
    }
    if let Some(v) = proposal.get("requiredKeys") {
        update.insert("requiredKeys".into(), v.clone());
    }
    if let Some(v) = proposal.get("folders") {
        update.insert("folders".into(), v.clone());
    }
    if let Some(v) = proposal.get("repos") {
        let merged = merged_repos(v, detail)?;
        update.insert("repos".into(), merged);
    }
    if let Some(v) = proposal.get("autoCheckpoint") {
        update.insert("autoCheckpoint".into(), v.clone());
    }
    if !update.is_empty() {
        let label = update_label(&update);
        steps.push(json!({"op": "desktop.spaceUpdate", "label": label, "payload": update}));
    }
    if let Some(ch) = proposal.get("channels") {
        for row in ch["add"].as_array().into_iter().flatten() {
            let name = row["name"].as_str().unwrap_or("");
            steps.push(json!({
                "op": "desktop.spaceCreateChannel",
                "label": format!("Add #{name}"),
                "payload": {"name": name, "kind": "chat", "topic": row["topic"]}
            }));
        }
        for row in ch["rename"].as_array().into_iter().flatten() {
            let from = row["from"].as_str().unwrap_or("");
            let to = row["to"].as_str().unwrap_or("");
            steps.push(json!({
                "op": "desktop.spaceChannelUpdate",
                "label": format!("Rename #{from} to #{to}"),
                "payload": {"from": from, "name": to}
            }));
        }
        for row in ch["topic"].as_array().into_iter().flatten() {
            let name = row["name"].as_str().unwrap_or("");
            steps.push(json!({
                "op": "desktop.spaceChannelUpdate",
                "label": format!("Set #{name} topic"),
                "payload": {"from": name, "topic": row["topic"]}
            }));
        }
        for name in ch["remove"].as_array().into_iter().flatten() {
            let name = name.as_str().unwrap_or("");
            steps.push(json!({
                "op": "desktop.spaceChannelDelete",
                "label": format!("Delete #{name}"),
                "payload": {"from": name, "confirm": name}
            }));
        }
    }
    for file in proposal.get("files").and_then(Value::as_array).into_iter().flatten() {
        let rel = file["relPath"].as_str().unwrap_or("");
        // The version the owner sees next to the proposal (0: no such file): applying never replaces a newer one.
        let base = detail["files"].as_array().into_iter().flatten().find(|f| f["relPath"] == rel).map_or(0, |f| f["version"].as_u64().unwrap_or(1));
        steps.push(json!({
            "op": "desktop.spaceFileSave",
            "label": format!("Save {rel}"),
            "payload": {"relPath": rel, "content": file["content"], "baseVersion": base}
        }));
    }
    Ok(steps)
}

fn update_label(update: &Map<String, Value>) -> String {
    let mut parts = Vec::new();
    if update.contains_key("pinnedBrief") {
        parts.push("Save pinned brief");
    }
    if update.contains_key("requiredKeys") {
        parts.push("Save required keys");
    }
    if update.contains_key("folders") {
        parts.push("Save starter folders");
    }
    if update.contains_key("repos") {
        parts.push("Save repositories");
    }
    if update.contains_key("autoCheckpoint") {
        parts.push("Save auto checkpoint");
    }
    parts.join(", ")
}

fn change_title(proposal: &Map<String, Value>) -> String {
    let mut parts = Vec::new();
    if proposal.contains_key("brief") {
        parts.push("brief");
    }
    if proposal.contains_key("requiredKeys") {
        parts.push("keys");
    }
    if proposal.contains_key("folders") {
        parts.push("folders");
    }
    if proposal.contains_key("repos") {
        parts.push("repos");
    }
    if proposal.contains_key("autoCheckpoint") {
        parts.push("auto checkpoint");
    }
    if proposal.get("channels").is_some() {
        parts.push("channels");
    }
    if proposal.get("files").is_some() {
        parts.push("files");
    }
    match parts.as_slice() {
        [] => "Space setup change".into(),
        [one] => format!("Update Space {one}"),
        _ => format!("Update Space {}", parts.join(", ")),
    }
}

fn change_detail(proposal: &Map<String, Value>) -> String {
    let mut lines = Vec::new();
    if proposal.contains_key("brief") {
        lines.push("Pinned brief".to_owned());
    }
    if let Some(keys) = proposal.get("requiredKeys").and_then(Value::as_array) {
        lines.push(format!("{} required key name(s)", keys.len()));
    }
    if let Some(folders) = proposal.get("folders").and_then(Value::as_array) {
        lines.push(format!("{} starter folder(s)", folders.len()));
    }
    if let Some(repos) = proposal.get("repos") {
        if let Some(arr) = repos.as_array() {
            lines.push(format!("{} repo(s)", arr.len()));
        } else if let Some(obj) = repos.as_object() {
            if let Some(n) = obj.get("add").and_then(Value::as_array).map(|a| a.len()).filter(|n| *n > 0) {
                lines.push(format!("Add {n} repo(s)"));
            }
            if let Some(n) = obj.get("remove").and_then(Value::as_array).map(|a| a.len()).filter(|n| *n > 0) {
                lines.push(format!("Remove {n} repo(s)"));
            }
        }
    }
    if let Some(ac) = proposal.get("autoCheckpoint").and_then(Value::as_bool) {
        lines.push(if ac { "Turn on auto checkpoint".into() } else { "Turn off auto checkpoint".into() });
    }
    if let Some(ch) = proposal.get("channels") {
        if let Some(n) = ch["add"].as_array().map(|a| a.len()).filter(|n| *n > 0) {
            lines.push(format!("Add {n} channel(s)"));
        }
        if let Some(n) = ch["rename"].as_array().map(|a| a.len()).filter(|n| *n > 0) {
            lines.push(format!("Rename {n} channel(s)"));
        }
        if let Some(n) = ch["topic"].as_array().map(|a| a.len()).filter(|n| *n > 0) {
            lines.push(format!("Edit {n} topic(s)"));
        }
        if let Some(n) = ch["remove"].as_array().map(|a| a.len()).filter(|n| *n > 0) {
            lines.push(format!("Remove {n} channel(s)"));
        }
    }
    if let Some(files) = proposal.get("files").and_then(Value::as_array) {
        for f in files {
            if let Some(p) = f["relPath"].as_str() {
                lines.push(p.to_owned());
            }
        }
    }
    lines.join(" · ")
}

fn before_of(detail: &Value, proposal: &Map<String, Value>) -> Value {
    let mut before = Map::new();
    if proposal.contains_key("brief") {
        before.insert("brief".into(), json!(detail["space"]["pinnedBrief"].as_str().unwrap_or("")));
    }
    if proposal.contains_key("requiredKeys") {
        before.insert("requiredKeys".into(), show(detail)["requiredKeys"].clone());
    }
    if proposal.contains_key("folders") {
        before.insert("folders".into(), show(detail)["folders"].clone());
    }
    if proposal.contains_key("repos") {
        before.insert("repos".into(), show(detail)["repos"].clone());
    }
    if proposal.contains_key("autoCheckpoint") {
        before.insert("autoCheckpoint".into(), show(detail)["autoCheckpoint"].clone());
    }
    if proposal.contains_key("channels") {
        before.insert("channels".into(), show(detail)["channels"].clone());
    }
    if let Some(files) = proposal.get("files").and_then(Value::as_array) {
        let mut snap = Vec::new();
        for f in files {
            let rel = f["relPath"].as_str().unwrap_or("");
            let now = detail["files"].as_array().into_iter().flatten().find(|x| x["relPath"] == rel);
            let content = now.and_then(|x| x["content"].as_str()).unwrap_or("");
            snap.push(json!({"relPath": rel, "content": content, "version": now.map_or(0, |x| x["version"].as_u64().unwrap_or(1))}));
        }
        before.insert("files".into(), json!(snap));
    }
    Value::Object(before)
}

/// The steps, saving each file over the version whose text the owner was shown on the card, never a newer
/// one. A card from before versions were kept uses the version of now.
fn over_what_was_shown(mut steps: Vec<Value>, before: &Value) -> Vec<Value> {
    for payload in steps.iter_mut().filter(|s| s["op"] == "desktop.spaceFileSave").map(|s| &mut s["payload"]) {
        let shown = before["files"].as_array().into_iter().flatten().find(|f| f["relPath"] == payload["relPath"]);
        if let Some(version) = shown.and_then(|f| f["version"].as_u64()) {
            payload["baseVersion"] = json!(version);
        }
    }
    steps
}

/// Runs apply steps in order. Stops on the first error; `done` lists what already went through.
pub fn apply_in_order(steps: &[Value], mut run: impl FnMut(&Value) -> Result<(), String>) -> Value {
    let mut done = Vec::new();
    for step in steps {
        match run(step) {
            Ok(()) => done.push(json!({
                "op": step["op"],
                "label": step["label"],
                "ok": true
            })),
            Err(err) => {
                return json!({
                    "ok": false,
                    "failed": {"op": step["op"], "label": step["label"], "error": err},
                    "done": done
                });
            }
        }
    }
    json!({"ok": true, "done": done})
}

/// The JSON `century-board setup propose --wait` prints, and the inbox fence.
pub fn setup_result(id: &str, status: &str, report: &Value, by: &str, device: &str) -> Value {
    json!({"id": id, "status": status, "report": report, "by": by, "device": device})
}

pub fn setup_reply_body(id: &str, status: &str, report: &Value, by: &str, device: &str) -> String {
    let result = setup_result(id, status, report, by, device);
    let line = match status {
        "applied" => "The owner applied your Space setup proposal for everyone.",
        "rejected" => "The owner rejected your Space setup proposal. Nothing changed.",
        "failed" => "The owner tried to apply your Space setup proposal; a step failed. See the report.",
        _ => "The Space setup proposal was closed.",
    };
    format!("{line}\n```{SETUP_ANSWER_FENCE}\n{}\n```", result)
}

/// `century-board setup show|propose`.
pub fn agent_command(db: &Path, args: &[String]) -> Result<Value, String> {
    let store = Store::open(db)?;
    let team = Team::detached(store, db.to_path_buf());
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = crate::space_work::Ctx { store: team.store(), relay: &relay };
    setup_cli(&cx, args, std::env::var("CENTURY_SESSION_ID").ok().as_deref())
}

fn setup_cli(cx: &crate::space_work::Ctx, args: &[String], env_session: Option<&str>) -> Result<Value, String> {
    let (cmd, rest) = args.split_first().ok_or_else(|| usage())?;
    match cmd.as_str() {
        "show" => setup_show(cx, rest, env_session),
        "propose" => setup_propose_cmd(cx, rest, env_session),
        _ => Err(usage()),
    }
}

fn usage() -> String {
    "Usage: century-board setup show [--space SPACE_ID]\n       century-board setup propose --json JSON | --stdin [--wait [--timeout SECONDS]] [--space SPACE_ID]".into()
}

fn setup_show(cx: &crate::space_work::Ctx, args: &[String], env_session: Option<&str>) -> Result<Value, String> {
    let (space, session) = flags(args, false)?;
    let session_id = session.or(env_session).filter(|s| !s.trim().is_empty())
        .ok_or("Supply --session or set CENTURY_SESSION_ID.")?;
    let me = cx.store.apply("session.get", json!({"sessionId": session_id}))?;
    let space_id = crate::space_work::local_space_for_cli(cx, me["workspaceId"].as_str().unwrap_or(""), space)?;
    let detail = (cx.relay)("GET", &format!("/v1/spaces/{space_id}"), None)?;
    Ok(show(&detail))
}

fn setup_propose_cmd(cx: &crate::space_work::Ctx, args: &[String], env_session: Option<&str>) -> Result<Value, String> {
    let mut it = args.iter().peekable();
    let task = match it.peek() {
        Some(a) if !a.starts_with("--") => it.next().cloned(),
        _ => None,
    };
    let (mut json_text, mut from_stdin, mut session, mut space, mut wait, mut timeout) =
        (None, false, None, None, false, None);
    while let Some(flag) = it.next() {
        let mut value = || it.next().cloned().ok_or_else(|| format!("Missing value for {flag}."));
        match flag.as_str() {
            "--json" => json_text = Some(value()?),
            "--stdin" => from_stdin = true,
            "--session" => session = Some(value()?),
            "--space" => space = Some(value()?),
            "--wait" => wait = true,
            "--timeout" => {
                let raw = value()?;
                timeout = Some(raw.parse::<u64>().map_err(|_| "--timeout needs a whole number of seconds.")?);
            }
            _ => return Err(format!("Unknown option {flag}.")),
        }
    }
    if timeout.is_some() && !wait {
        return Err("--timeout goes with --wait.".into());
    }
    let piped = from_stdin || json_text.as_deref() == Some("-");
    let has_json = json_text.as_deref().is_some_and(|t| t != "-");
    if has_json == piped || (json_text.as_deref() == Some("-") && from_stdin) {
        return Err("Give the proposal one way: --json JSON or --stdin.".into());
    }
    let text = if piped {
        use std::io::Read;
        let mut input = String::new();
        std::io::stdin().take(65537).read_to_string(&mut input).map_err(|e| e.to_string())?;
        if input.len() > 65536 {
            return Err("The proposal JSON is too long.".into());
        }
        input
    } else {
        json_text.unwrap()
    };
    let input: Value = serde_json::from_str(&text).map_err(|e| format!("The proposal JSON is not valid: {e}."))?;
    let session_id = session.as_deref().or(env_session).filter(|s| !s.trim().is_empty())
        .ok_or("Supply --session or set CENTURY_SESSION_ID.")?;
    let me = cx.store.apply("session.get", json!({"sessionId": session_id}))?;
    let space_id = crate::space_work::local_space_for_cli(cx, me["workspaceId"].as_str().unwrap_or(""), space.as_deref())?;
    let detail = (cx.relay)("GET", &format!("/v1/spaces/{space_id}"), None)?;
    let mut spec = check_proposal(&input, &detail)?;
    spec["spaceId"] = json!(space_id);
    let bound = std::env::var("CENTURY_SESSION_ID").ok();
    let mut open = json!({"sessionId": session_id, "source": "setup", "spec": spec, "wait": wait, "spaceId": space_id});
    if bound.as_deref() == Some(session_id) {
        if let Some(run) = std::env::var("CENTURY_RUN_ID").ok().filter(|r| !r.trim().is_empty()) {
            open["runId"] = json!(run);
        }
    }
    if let Some(t) = task {
        open["taskId"] = json!(t);
    }
    let opened = cx.store.apply("setup.propose", open)?;
    let id = opened["id"].as_str().ok_or("No request id.")?.to_owned();
    let pending = json!({"id": id, "status": "pending", "taskId": opened["taskId"], "messageId": opened["messageId"],
        "next": "The owner reviews a diff card and a Needs you item. Nothing changes until they press Apply for everyone. The result arrives in your inbox as a ```century-setup block (century-board wait)."});
    if !wait {
        return Ok(pending);
    }
    wait_setup(cx.store, &id, timeout.unwrap_or(110))
}

fn wait_setup(store: &Store, id: &str, timeout_secs: u64) -> Result<Value, String> {
    use std::time::{Duration, Instant};
    let every = Duration::from_millis(400);
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        let polled = store.apply("setup.poll", json!({"id": id}))?;
        match polled["status"].as_str() {
            Some("answered") => return Ok(polled["result"].clone()),
            Some("pending") if Instant::now() < deadline => std::thread::sleep(every),
            Some("pending") => {
                let row = store.apply("prompt.unwait", json!({"id": id}))?;
                if row["status"] == "answered" {
                    let polled = store.apply("setup.poll", json!({"id": id}))?;
                    return Ok(polled["result"].clone());
                }
                return Ok(json!({"id": id, "status": "pending",
                    "next": "No answer yet. The owner's decision arrives in your inbox as a ```century-setup block (century-board wait)."}));
            }
            other => return Ok(json!({"id": id, "status": other.unwrap_or("closed"),
                "next": "The proposal was closed before an answer."})),
        }
    }
}

fn flags<'a>(args: &'a [String], _unused: bool) -> Result<(Option<&'a str>, Option<&'a str>), String> {
    let mut space = None;
    let mut session = None;
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--space" => space = Some(it.next().ok_or("Missing value for --space.")?.as_str()),
            "--session" => session = Some(it.next().ok_or("Missing value for --session.")?.as_str()),
            flag if flag.starts_with("--") => return Err(format!("Unexpected setup option: {flag}.")),
            _ => return Err(usage()),
        }
    }
    Ok((space, session))
}

/// Apply or reject a pending setup proposal from this device (or relay an answer for a remote one).
pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "desktop.spaceSetupApply" => apply_now(team, p),
        "desktop.spaceSetupReject" => reject_now(team, p),
        _ => Err(format!("Unknown space operation: {op}")),
    }
}

fn apply_now(team: &Team, p: &Value) -> Result<Value, String> {
    let store = team.store();
    let device = store.team("space-device-info", &json!({}))?;
    let device_name = device["deviceName"].as_str().unwrap_or("This device");
    if let Some(id) = p["id"].as_str().filter(|s| !s.is_empty()) {
        let snap = store.apply("snapshot", json!({}))?;
        let prompt = snap["prompts"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|r| r["id"] == id)
            .cloned()
            .ok_or("This setup proposal no longer exists.")?;
        if prompt["status"] != "pending" {
            return Err("This setup proposal is already closed.".into());
        }
        if prompt["source"] != "setup" && prompt["spec"]["kind"] != "setup" {
            return Err("That request is not a Space setup proposal.".into());
        }
        let space_id = prompt["spec"]["spaceId"]
            .as_str()
            .or(p["spaceId"].as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .unwrap_or(live_space_id(team, &prompt)?);
        let detail = team.space_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
        let input = prompt_to_input(&prompt["spec"]["proposal"]);
        let checked = check_proposal(&input, &detail)?;
        let steps = over_what_was_shown(checked["steps"].as_array().cloned().unwrap_or_default(), &prompt["spec"]["before"]);
        let by = saved_by(device_name, &prompt["agent"]);
        let report = apply_in_order(&steps, |step| run_step(team, &space_id, step, &by));
        let status = if report["ok"] == true { "applied" } else { "failed" };
        let answered = store.apply(
            "prompt.answer",
            json!({"id": id, "choice": "apply", "device": device_name, "setupStatus": status, "report": report}),
        );
        match answered {
            Ok(row) => Ok(json!({"status": status, "report": report, "prompt": row})),
            Err(err) if status == "failed" => Ok(json!({"status": "failed", "report": report, "recordError": err})),
            Err(err) => Err(err),
        }
    } else {
        // Remote card: apply from the tagged spec, then prompt.relay.
        let task_id = p["taskId"].as_str().ok_or("Missing taskId.")?;
        let message_id = p["messageId"].as_str().ok_or("Missing messageId.")?;
        let thread = store.apply("task.thread", json!({"taskId": task_id}))?;
        let post = thread
            .as_array()
            .into_iter()
            .flatten()
            .find(|m| m["id"] == message_id)
            .ok_or("That proposal is not in this conversation.")?;
        let (_, tagged) = crate::prompts::marker(post["body"].as_str().unwrap_or("")).ok_or("That post is not a setup proposal.")?;
        if tagged["kind"] != "setup" {
            return Err("That post is not a setup proposal.".into());
        }
        // S6b: a peer's post never chooses the Space; the card's stored binding does.
        let space_id = bound_space_of_card(team, task_id, tagged["spaceId"].as_str())?;
        let detail = team.space_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
        let input = prompt_to_input(&tagged["proposal"]);
        let checked = check_proposal(&input, &detail)?;
        let steps = over_what_was_shown(checked["steps"].as_array().cloned().unwrap_or_default(), &tagged["before"]);
        let by = saved_by(device_name, &tagged["agent"]);
        let report = apply_in_order(&steps, |step| run_step(team, &space_id, step, &by));
        let status = if report["ok"] == true { "applied" } else { "failed" };
        let sent = store.apply(
            "prompt.relay",
            json!({"taskId": task_id, "messageId": message_id, "choice": "apply", "text": status, "report": report, "setupStatus": status}),
        )?;
        Ok(json!({"status": status, "report": report, "sent": sent}))
    }
}

fn reject_now(team: &Team, p: &Value) -> Result<Value, String> {
    let store = team.store();
    let device = store.team("space-device-info", &json!({}))?;
    let device_name = device["deviceName"].as_str().unwrap_or("This device");
    if let Some(id) = p["id"].as_str().filter(|s| !s.is_empty()) {
        store.apply("prompt.answer", json!({"id": id, "choice": "reject", "device": device_name, "setupStatus": "rejected"}))
    } else {
        store.apply(
            "prompt.relay",
            json!({"taskId": p["taskId"], "messageId": p["messageId"], "choice": "reject", "setupStatus": "rejected"}),
        )
    }
}

fn prompt_to_input(proposal: &Value) -> Value {
    let mut input = Map::new();
    for key in ["summary", "brief", "requiredKeys", "folders", "repos", "autoCheckpoint", "channels", "files"] {
        if let Some(v) = proposal.get(key).filter(|v| !v.is_null()) {
            input.insert(key.into(), v.clone());
        }
    }
    Value::Object(input)
}

fn live_space_id(team: &Team, prompt: &Value) -> Result<String, String> {
    if let Some(task) = prompt["taskId"].as_str() {
        return live_space_from_task(team, task);
    }
    Err("This proposal is not tied to a Space.".into())
}

/// The Space a remote proposal on this card may change: the card's own Space (from its stored
/// binding), or the only Space here when it is on the card's relay. A `tag` from the post
/// must name that same Space (this device's ID or the relay's), or nothing happens.
fn bound_space_of_card(team: &Team, task_id: &str, tag: Option<&str>) -> Result<String, String> {
    let card = team.task_context(task_id)?;
    let local = match card.local_space_id.clone() {
        Some(local) => local,
        None => {
            let only = live_space_from_task(team, task_id)?;
            if team.space_context(&only, None)?.relay_id != card.relay_id {
                return Err("This conversation is not a Space channel on that Space's relay. Nothing was changed.".into());
            }
            only
        }
    };
    if let Some(tag) = tag.map(str::trim).filter(|s| !s.is_empty()) {
        let ctx = team.space_context(&local, None)?;
        if tag != local && Some(tag) != ctx.remote_space_id.as_deref() {
            return Err("This proposal names another Space than this conversation's. Nothing was changed.".into());
        }
    }
    Ok(local)
}

fn live_space_from_task(team: &Team, task_id: &str) -> Result<String, String> {
    let local = team.store().team("space-local-list", &json!({}))?;
    let rows = local.as_array().cloned().unwrap_or_default();
    for row in &rows {
        if let Some(id) = row["spaceId"].as_str() {
            let got = team.store().team("space-local-get", &json!({"spaceId": id}))?;
            if got["channels"].as_array().into_iter().flatten().any(|c| c["localTaskId"] == task_id) {
                return Ok(id.to_owned());
            }
        }
    }
    if rows.len() == 1 {
        if let Some(id) = rows[0]["spaceId"].as_str() {
            return Ok(id.to_owned());
        }
    }
    Err("This conversation is not a Space channel. Pass the Space on the proposal.".into())
}

/// Who a file's history names: the device that applied the proposal, and the agent that wrote it.
fn saved_by(device: &str, agent: &Value) -> String {
    match agent.as_str().map(str::trim).filter(|a| !a.is_empty()) {
        Some(agent) => format!("{} ({device})", agent.chars().take(40).collect::<String>()),
        None => device.to_owned(),
    }
}

fn run_step(team: &Team, space_id: &str, step: &Value, device_name: &str) -> Result<(), String> {
    let op = step["op"].as_str().unwrap_or("");
    let mut payload = step["payload"].clone();
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("spaceId".into(), json!(space_id));
        if op == "desktop.spaceFileSave" {
            obj.entry("updatedBy".to_owned()).or_insert_with(|| json!(device_name));
        }
    }
    match op {
        "desktop.spaceUpdate" => {
            crate::space_admin::dispatch(team, op, &payload)?;
        }
        "desktop.spaceCreateChannel" => {
            crate::spaces::dispatch_space(team, op, &payload)?;
        }
        "desktop.spaceChannelUpdate" | "desktop.spaceChannelDelete" => {
            let from = payload["from"].as_str().unwrap_or("").to_owned();
            let detail = team.space_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
            let ch = find_chat(&detail, &from).ok_or_else(|| format!("#{from} is not a chat channel in this Space."))?;
            payload["channelId"] = ch["id"].clone();
            if op == "desktop.spaceChannelDelete" {
                payload["confirm"] = json!(ch["name"].as_str().unwrap_or(&from));
            }
            crate::space_channels::dispatch(team, op, &payload)?;
        }
        "desktop.spaceFileSave" => {
            crate::spaces::dispatch_space(team, op, &payload)?;
        }
        other => return Err(format!("Unknown apply step {other}.")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_an_agent_proposed_is_saved_under_its_name() {
        assert_eq!(saved_by("KJ-MBP", &json!("Jackal")), "Jackal (KJ-MBP)");
        assert_eq!(saved_by("KJ-MBP", &Value::Null), "KJ-MBP");
    }

    fn detail() -> Value {
        json!({
            "space": {
                "id": "sp1",
                "name": "Crew",
                "pinnedBrief": "Read rules.",
                "blueprint": {
                    "folders": ["docs", "rules", "share-resources"],
                    "credentials": [
                        {"key": "CENTURY_RELAY_SECRET", "scope": "relay", "required": true},
                        {"key": "GH_TOKEN", "scope": "PRs", "required": true}
                    ]
                }
            },
            "channels": [
                {"id": "c1", "name": "general", "kind": "chat", "topic": "hi"},
                {"id": "c2", "name": "news", "kind": "chat", "topic": ""},
                {"id": "c3", "name": "task-board", "kind": "board"}
            ],
            "files": [{"relPath": "docs/SETUP.md", "content": "# Setup\nclone nothing\n"}]
        })
    }

    #[test]
    fn show_lists_brief_keys_folders_channels_and_file_names() {
        let out = show(&detail());
        assert_eq!(out["brief"], "Read rules.");
        assert_eq!(out["requiredKeys"][0]["key"], "GH_TOKEN");
        assert_eq!(out["folders"], json!(["docs", "rules", "share-resources"]));
        assert_eq!(out["channels"][0]["name"], "general");
        assert_eq!(out["files"][0]["relPath"], "docs/SETUP.md");
        assert!(out["files"][0].get("content").is_none(), "show lists paths only");
    }

    #[test]
    fn empty_or_unknown_json_is_an_error_never_a_card() {
        assert!(check_proposal(&json!({}), &detail()).unwrap_err().contains("no changes"));
        assert!(check_proposal(&json!("x"), &detail()).unwrap_err().contains("JSON"));
        assert!(check_proposal(&json!({"brief": 3}), &detail()).is_err());
        assert!(check_proposal(&json!({"requiredKeys": [{"key": "lower"}]}), &detail()).unwrap_err().contains("capital letters"));
        assert!(check_proposal(&json!({"folders": ["Docs"]}), &detail()).is_err());
        assert!(check_proposal(&json!({"channels": {"add": [{"name": "task-board"}]}}), &detail()).unwrap_err().contains("work room"));
        assert!(check_proposal(&json!({"channels": {"remove": ["general", "news"]}}), &detail()).unwrap_err().contains("at least one"));
        assert!(check_proposal(&json!({"files": [{"relPath": "repos/x.md", "content": "a"}]}), &detail()).unwrap_err().contains("docs/"));
        let broken = json!({"files": [{"relPath": "share-resources/a.json", "content": "{"}]});
        assert!(check_proposal(&broken, &detail()).unwrap_err().contains("JSON"));
    }

    #[test]
    fn a_valid_proposal_is_ordered_steps() {
        let spec = check_proposal(&json!({
            "summary": "Add #design and clone note",
            "brief": "Start in #design.",
            "requiredKeys": [{"key": "OPENAI_API_KEY", "description": "reviews"}],
            "folders": ["docs", "rules", "share-resources", "design"],
            "channels": {"add": [{"name": "design", "topic": "UI"}], "rename": [{"from": "news", "to": "updates"}], "remove": ["general"]},
            "files": [{"relPath": "docs/SETUP.md", "content": "# Setup\nclone github.com/x/y\n"}]
        }), &detail()).unwrap();
        assert_eq!(spec["kind"], "setup");
        assert_eq!(spec["title"], "Add #design and clone note");
        let labels: Vec<&str> = spec["steps"].as_array().unwrap().iter().map(|s| s["label"].as_str().unwrap()).collect();
        assert_eq!(labels, [
            "Save pinned brief, Save required keys, Save starter folders",
            "Add #design",
            "Rename #news to #updates",
            "Delete #general",
            "Save docs/SETUP.md",
        ]);
        assert_eq!(spec["before"]["brief"], "Read rules.");
        assert_eq!(spec["proposal"]["channels"]["add"][0]["name"], "design");
        crate::prompts::checked_spec(&spec).unwrap();
        // A file goes over the version the card showed, however new the Space's is when Apply is pressed.
        let file = |steps: &[Value]| steps.last().unwrap()["payload"]["baseVersion"].clone();
        let steps = spec["steps"].as_array().unwrap().clone();
        assert_eq!((file(&steps), spec["before"]["files"][0]["version"].clone()), (json!(1), json!(1)));
        assert_eq!(file(&over_what_was_shown(steps.clone(), &json!({"files": [{"relPath": "docs/SETUP.md", "version": 3}]}))), 3);
        assert_eq!(file(&over_what_was_shown(steps, &json!({}))), 1);
    }

    #[test]
    fn apply_stops_on_the_first_failure_and_names_what_went_through() {
        let spec = check_proposal(&json!({
            "brief": "Go.",
            "channels": {"add": [{"name": "design"}]},
            "files": [{"relPath": "docs/SETUP.md", "content": "x\n"}]
        }), &detail()).unwrap();
        let steps = spec["steps"].as_array().unwrap();
        let mut n = 0;
        let report = apply_in_order(steps, |step| {
            n += 1;
            if step["op"] == "desktop.spaceCreateChannel" {
                Err("Relay said no.".into())
            } else {
                Ok(())
            }
        });
        assert_eq!(report["ok"], false);
        assert_eq!(report["failed"]["label"], "Add #design");
        assert_eq!(report["failed"]["error"], "Relay said no.");
        assert_eq!(report["done"].as_array().unwrap().len(), 1);
        assert_eq!(report["done"][0]["label"], "Save pinned brief");
        assert_eq!(n, 2, "stopped before the file save");
        let ok = apply_in_order(steps, |_| Ok(()));
        assert_eq!(ok["ok"], true);
        assert_eq!(ok["done"].as_array().unwrap().len(), 3);
    }
}
