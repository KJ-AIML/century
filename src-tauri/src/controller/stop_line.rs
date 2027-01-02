//! The stop line on the desktop (store/stop_line.rs): the background part. Every half minute, and
//! right after the owner decides, holds that no longer apply go away and agents that were kept off
//! are started. With a monthly amount set, the cost of the agents on an API key is counted from the
//! CLIs' own transcripts, at most every quarter of an hour (it reads many files).
use super::{pick, Controller, Reply};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const EVERY: Duration = Duration::from_secs(30);
const COUNT_EVERY: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub(super) struct Desk {
    released: Mutex<Option<Instant>>,
    counted: Mutex<Option<Instant>>,
    counting: AtomicBool,
}

pub(super) fn due(at: &Mutex<Option<Instant>>, every: Duration) -> bool {
    let mut at = at.lock().unwrap_or_else(|e| e.into_inner());
    if at.is_some_and(|t| t.elapsed() < every) {
        return false;
    }
    *at = Some(Instant::now());
    true
}

/// Dollars per agent, this month and since its night shift began, from the usage rows that belong to one
/// agent for certain.
fn spent(usage: &Value, keys: &[Value]) -> Vec<Value> {
    // id → (month from, shift from, month $, shift $)
    let mut sums: BTreeMap<&str, (i64, i64, f64, f64)> = keys
        .iter()
        .filter_map(|k| Some((k["id"].as_str()?, (k["since"].as_i64()?, k["nightSince"].as_i64().unwrap_or(i64::MAX), 0.0, 0.0))))
        .collect();
    for row in usage["cardUsage"].as_array().into_iter().flatten() {
        let at = row["at"].as_i64().unwrap_or(0);
        if let (Some(sum), Some(usd)) = (row["sessionId"].as_str().and_then(|id| sums.get_mut(id)), row["costUsd"].as_f64()) {
            if at >= sum.0 {
                sum.2 += usd;
            }
            if at >= sum.1 {
                sum.3 += usd;
            }
        }
    }
    sums.into_iter()
        .map(|(id, (_, from, usd, night))| json!({"sessionId": id, "usd": usd, "nightUsd": night, "nightSince": if from == i64::MAX { 0 } else { from }}))
        .collect()
}

impl Controller {
    /// `desktop.stopLineSet {percent?, usd?}` and `desktop.stopLinePass {sessionId}` (Continue anyway).
    pub fn stop_line(&self, op: &str, p: &Value) -> Reply {
        let done = if op == "desktop.stopLineSet" {
            let done = self.store.apply("stopline.set", pick(p, &["percent", "usd"]))?;
            *self.stops.counted.lock().unwrap_or_else(|e| e.into_inner()) = None;
            done
        } else {
            self.store.apply("stopline.pass", pick(p, &["sessionId"]))?
        };
        *self.stops.released.lock().unwrap_or_else(|e| e.into_inner()) = None;
        (self.changed)();
        Ok(done)
    }

    /// The Claude plan as its agents report it (store/claude_usage.rs), when the service could not be asked:
    /// on macOS the CLI's sign-in is in the Keychain.
    pub(super) fn add_claude_usage(&self, live: &mut Value, only: &str) {
        let Some(list) = live["accounts"].as_array_mut().filter(|_| matches!(only, "" | "native:Claude")) else { return };
        if list.iter().any(|a| a["id"] == "native:Claude" && a["status"] == "ok") {
            return;
        }
        if let Some(account) = self.store.apply("quotas.claude", json!({})).ok().filter(Value::is_object) {
            list.retain(|a| a["id"] != "native:Claude");
            list.insert(0, account);
        }
    }

    /// Part of the context care loop.
    pub(super) fn stop_line_tick(self: &Arc<Self>) {
        if !due(&self.stops.released, EVERY) {
            return;
        }
        if let Some(account) = self.store.apply("quotas.claude", json!({})).ok().filter(Value::is_object) {
            let _ = self.store.apply("stopline.note", json!({"accounts": [account]}));
        }
        if let Ok(done) = self.store.apply("stopline.release", json!({})) {
            let ids: Vec<String> = done["start"].as_array().into_iter().flatten().filter_map(|v| v.as_str().map(str::to_owned)).collect();
            self.start_held(&ids);
            if done["changed"] == true {
                (self.changed)();
            }
        }
        let Ok(Value::Array(keys)) = self.store.apply("stopline.keys", json!({})) else { return };
        if keys.is_empty() || self.stops.counting.load(Ordering::Acquire) || !due(&self.stops.counted, COUNT_EVERY) {
            return;
        }
        self.stops.counting.store(true, Ordering::Release);
        let core = self.clone();
        let spawned = std::thread::Builder::new().name("century-spend".into()).spawn(move || {
            let usage = crate::store::local_usage::scan_local_usage(&core.store);
            let _ = core.store.apply("stopline.spent", json!({"rows": spent(&usage, &keys)}));
            core.stops.counting.store(false, Ordering::Release);
        });
        if spawned.is_err() {
            self.stops.counting.store(false, Ordering::Release);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_months_rows_of_agents_on_a_key_are_counted() {
        let keys = [json!({"id": "a", "since": 100, "nightSince": 99}), json!({"id": "b", "since": 100})];
        let row = |id: Value, at: i64, usd: Value| json!({"sessionId": id, "at": at, "costUsd": usd});
        let usage = json!({"cardUsage": [row(json!("a"), 99, json!(5.0)), row(json!("a"), 100, json!(1.5)), row(json!("a"), 200, json!(0.5)),
            row(json!("a"), 200, Value::Null), row(Value::Null, 200, json!(9.0)), row(json!("other"), 200, json!(9.0))]});
        assert_eq!(spent(&usage, &keys), vec![json!({"sessionId": "a", "usd": 2.0, "nightUsd": 7.0, "nightSince": 99}), json!({"sessionId": "b", "usd": 0.0, "nightUsd": 0.0, "nightSince": 0})], "a shift that began last month counts from its start");
    }
}
