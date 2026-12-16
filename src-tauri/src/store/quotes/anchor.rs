//! Wire format mirrored in relay/src/anchor.ts. Paths are labels, never read authority.
use super::*;

fn hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn valid_path(path: &str) -> bool {
    path.len() <= 1024
        && !path
            .chars()
            .any(|c| c.is_control() || "\\:*?\"<>|".contains(c))
        && path
            .split('/')
            .all(|p| !p.is_empty() && !p.ends_with(['.', ' ']) && p.trim() == p)
}

fn shape(a: &Value) -> bool {
    let text = |k: &str| a[k].as_str().unwrap_or_default();
    let Some(obj) = a.as_object() else {
        return false;
    };
    if a["version"] != 1 || !valid_path(text("path")) || !hex(text("contentHash"), 64) {
        return false;
    }
    let extra: &[&str] = match text("kind") {
        "image" => {
            let [Some(x), Some(y), Some(w), Some(h)] = ["x", "y", "w", "h"].map(|k| a[k].as_f64())
            else {
                return false;
            };
            if !(x >= 0.
                && y >= 0.
                && x < 1.
                && y < 1.
                && w > 0.
                && h > 0.
                && x + w <= 1.
                && y + h <= 1.)
            {
                return false;
            }
            &["x", "y", "w", "h"]
        }
        "code" | "diff" => {
            let (Some(start), Some(end)) = (a["startLine"].as_u64(), a["endLine"].as_u64()) else {
                return false;
            };
            if start == 0 || end < start || end > 10_000_000 || end - start >= 100 {
                return false;
            }
            if a["kind"] == "diff" {
                let oid = text("commit");
                if !matches!(text("side"), "old" | "new") || !(hex(oid, 40) || hex(oid, 64)) {
                    return false;
                }
                &["startLine", "endLine", "commit", "side"]
            } else {
                &["startLine", "endLine"]
            }
        }
        _ => return false,
    };
    obj.keys().all(|k| {
        matches!(
            k.as_str(),
            "version" | "kind" | "path" | "contentHash" | "attachmentId"
        ) || extra.contains(&k.as_str())
    })
}

pub(super) fn validate(db: &Connection, original: &Value, a: &Value) -> Result<()> {
    if a.is_null() {
        return Ok(());
    }
    if !shape(a) {
        return Err("Invalid comment anchor.".into());
    }
    if a.get("attachmentId").is_some() {
        let id = required(a, "attachmentId", 64)?;
        if !attachments::valid_id(id) || a["attachmentId"] != id {
            return Err("Invalid comment attachment.".into());
        }
        if !original["attachments"].as_array().is_some_and(|files| files.iter().any(|f|
            f["id"] == id && (a["kind"] != "image" || f["kind"] == "image"))) ||
            !db.prepare("SELECT 1 FROM chat_attachments WHERE task_id=?1 AND id=?2 AND (sha256 IS NULL OR sha256=?3)")?
            .exists(params![field(original,"taskId"),id,field(a,"contentHash")])? {
            return Err("Comment attachment unavailable.".into());
        }
    }
    Ok(())
}
