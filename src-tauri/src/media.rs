//! Each URL is an opaque, webview-scoped capability for one already verified handle.
//! Never interpret the URL as a filesystem path. Drop handles on unmount and bound leaks.
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    fs::File,
    io::{Read, Seek, SeekFrom},
    sync::{Arc, Mutex},
};
use tauri::http::{Request, Response};
use uuid::Uuid;

struct Entry {
    label: String,
    token: String,
    file: Mutex<File>,
    mime: &'static str,
    size: u64,
}

static OPEN: Mutex<VecDeque<Arc<Entry>>> = Mutex::new(VecDeque::new());
const CHUNK: u64 = 2 * 1024 * 1024;

pub fn close_window(label: &str) {
    if let Ok(mut open) = OPEN.lock() {
        open.retain(|entry| entry.label != label);
    }
}

pub fn command(
    team: &crate::team::Team,
    label: &str,
    op: &str,
    p: &Value,
) -> Result<Value, String> {
    if op == "file.releaseMedia" {
        let token = p["token"].as_str().ok_or("Missing token.")?;
        OPEN.lock()
            .map_err(|_| "Media unavailable.")?
            .retain(|e| e.label != label || e.token != token);
        return Ok(Value::Null);
    }
    let (file, mime) = crate::attachments::media_source(team, p)?;
    register(label, file, mime)
}

fn register(label: &str, file: File, mime: &'static str) -> Result<Value, String> {
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    if size == 0 || (mime == "application/pdf" && size > 64 * 1024 * 1024) {
        return Err("Empty file or PDF larger than 64 MiB.".into());
    }
    let token = Uuid::new_v4().to_string();
    let mut open = OPEN.lock().map_err(|_| "Media unavailable.")?;
    if open.len() >= 32 {
        open.pop_front();
    }
    open.push_back(Arc::new(Entry {
        label: label.to_owned(),
        token: token.clone(),
        file: Mutex::new(file),
        mime,
        size,
    }));
    Ok(json!({"token":token,"size":size,"mime":mime}))
}

fn range(raw: &str, size: u64) -> Option<(u64, u64)> {
    let (left, right) = raw.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if left.is_empty() {
        (size.saturating_sub(right.parse::<u64>().ok()?), size - 1)
    } else {
        (
            left.parse::<u64>().ok()?,
            if right.is_empty() {
                size - 1
            } else {
                right.parse::<u64>().ok()?.min(size - 1)
            },
        )
    };
    (start <= end).then(|| (start, end.min(start.saturating_add(CHUNK - 1))))
}

pub fn serve(label: &str, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let fail = |status: u16| Response::builder().status(status).body(Vec::new()).unwrap();
    let head = req.method() == "HEAD";
    if !head && req.method() != "GET" {
        return fail(405);
    }
    let token = req.uri().path().strip_prefix('/').unwrap_or("");
    let entry = OPEN.lock().ok().and_then(|open| {
        open.iter()
            .find(|e| e.label == label && e.token == token)
            .cloned()
    });
    let Some(e) = entry else { return fail(404) };
    let size = e.size;
    let header = req.headers().get("range");
    let partial = header.is_some() || (!head && size > CHUNK);
    let (start, end) = match header {
        None => (0, if head { size - 1 } else { size.min(CHUNK) - 1 }),
        Some(h) => match h.to_str().ok().and_then(|s| range(s, size)) {
            Some(bounds) => bounds,
            None => {
                return Response::builder()
                    .status(416)
                    .header("Content-Range", format!("bytes */{size}"))
                    .body(vec![])
                    .unwrap()
            }
        },
    };
    let mut response = Response::builder()
        .header("Content-Type", e.mime)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", end - start + 1);
    if let Some(origin) = req.headers().get("origin") {
        if !matches!(
            origin.to_str(),
            Ok("http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost")
        ) {
            return fail(403);
        }
        response = response.header("Access-Control-Allow-Origin", origin);
    }
    if partial {
        response = response
            .status(206)
            .header("Content-Range", format!("bytes {start}-{end}/{size}"));
    }
    let mut bytes = Vec::new();
    if !head {
        bytes.resize((end - start + 1) as usize, 0);
        let Ok(mut file) = e.file.lock() else {
            return fail(500);
        };
        if file
            .seek(SeekFrom::Start(start))
            .and_then(|_| file.read_exact(&mut bytes))
            .is_err()
        {
            return fail(500);
        }
    }
    response.body(bytes).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    #[test]
    fn media_ranges_are_bounded_and_scoped() {
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(b"0123456789").unwrap();
        let data = register("range-test", file, "video/mp4").unwrap();
        let path = format!("/{}", data["token"].as_str().unwrap());
        let read = |label, method, range: &str| {
            serve(
                label,
                Request::builder()
                    .uri(&path)
                    .method(method)
                    .header("Range", range)
                    .body(vec![])
                    .unwrap(),
            )
        };
        let r = read("range-test", "GET", "bytes=2-4");
        assert_eq!(r.status(), 206);
        assert_eq!(r.headers()["content-range"], "bytes 2-4/10");
        assert_eq!(r.body(), b"234");
        assert_eq!(read("range-test", "GET", "bytes=-3").body(), b"789");
        assert_eq!(read("range-test", "GET", "bytes=8-").body(), b"89");
        assert!(read("range-test", "HEAD", "bytes=0-").body().is_empty());
        for bad in ["bytes=10-", "bytes=0-1,4-6", "bytes=-0", "bytes=3-1"] {
            assert_eq!(read("range-test", "GET", bad).status(), 416);
        }
        assert_eq!(read("other", "GET", "bytes=0-").status(), 404);
        assert_eq!(read("range-test", "POST", "bytes=0-").status(), 405);
        let foreign = Request::builder()
            .uri(&path)
            .header("Origin", "https://example.org")
            .body(vec![])
            .unwrap();
        assert_eq!(serve("range-test", foreign).status(), 403);
        close_window("range-test");
        assert_eq!(read("range-test", "GET", "bytes=0-").status(), 404);
        assert_eq!(range("bytes=0-", u64::MAX), Some((0, CHUNK - 1)));
    }
}
