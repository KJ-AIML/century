use super::*;

const PREVIEW_CHARS: usize = 4_000;

// Open text columns through SQLite's incremental blob API. Reading only this
// prefix avoids copying a multi-megabyte transcript or command into a snapshot.
// The handle and metadata belong to the same read transaction.
fn preview(db: &Connection, table: &str, column: &str, rowid: i64) -> Result<(Value, Value)> {
    let blob = db.blob_open(rusqlite::MAIN_DB, table, column, rowid, true)?;
    let mut prefix = vec![0; blob.len().min(PREVIEW_CHARS * 4)];
    blob.read_at_exact(&mut prefix, 0)?;
    let prefix = match std::str::from_utf8(&prefix) {
        Ok(text) => text,
        Err(error) if error.error_len().is_none() && prefix.len() < blob.len() => {
            std::str::from_utf8(&prefix[..error.valid_up_to()])?
        }
        Err(error) => return Err(error.into()),
    };
    let end = prefix
        .char_indices()
        .nth(PREVIEW_CHARS)
        .map_or(prefix.len(), |(offset, _)| offset);
    Ok((
        Value::String(prefix[..end].to_owned()),
        Value::Bool(end < blob.len()),
    ))
}

pub(super) fn logs(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, id)?;
    let compact = match p.get("preview") {
        Some(value) if !value.is_null() => {
            value.as_bool().ok_or("preview must be true or false.")?
        }
        _ => false,
    };
    let clause = "WHERE session_id=?1 ORDER BY seq";
    if !compact {
        return Ok(Value::Array(query(
            db,
            "SELECT role,body,created_at AS createdAt FROM logs",
            clause,
            [id],
        )?));
    }
    let mut rows = query(
        db,
        "SELECT seq,role,created_at AS createdAt FROM logs",
        clause,
        [id],
    )?;
    for row in &mut rows {
        let seq = row["seq"].as_i64().expect("integer log sequence");
        let (body, more) = preview(db, "logs", "body", seq)?;
        row["body"] = body;
        row["hasMore"] = more;
    }
    Ok(Value::Array(rows))
}

pub(super) fn log(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    let seq = p["seq"]
        .as_i64()
        .filter(|s| *s > 0)
        .ok_or("seq must be a positive integer log sequence.")?;
    let mut row = query(
        db,
        "SELECT seq,role,body,created_at AS createdAt FROM logs",
        "WHERE session_id=?1 AND seq=?2",
        params![id, seq],
    )?
    .pop()
    .ok_or("This transcript entry is no longer available in this session.")?;
    row["hasMore"] = Value::Bool(false);
    Ok(row)
}

pub(super) fn requests(db: &Connection) -> Result<Vec<Value>> {
    let mut rows = query(
        db,
        REQUEST_HEADERS,
        "WHERE status IN ('pending','sending') OR rowid IN
        (SELECT rowid FROM requests ORDER BY created_at DESC,rowid DESC LIMIT 100)
        ORDER BY created_at DESC,rowid DESC",
        [],
    )?;
    for row in &mut rows {
        let rowid = row
            .as_object_mut()
            .and_then(|o| o.remove("storageRow"))
            .and_then(|v| v.as_i64())
            .expect("integer request rowid");
        let (detail, more) = preview(db, "requests", "detail", rowid)?;
        row["detail"] = detail;
        row["detailTruncated"] = more;
    }
    Ok(rows)
}
