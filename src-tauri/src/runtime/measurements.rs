use super::{RunEvent, Sink};
use serde_json::{json, Value};
use std::collections::VecDeque;

struct OwnedTurn {
    id: String,
    number: u64,
    model: Option<String>,
    task_id: Option<String>,
    latest_usage: Option<Value>,
}

#[derive(Default)]
pub(super) struct Measurements {
    turns: VecDeque<OwnedTurn>,
    account: Option<String>,
}

fn string(v: &Value, limit: usize) -> Option<&str> {
    v.as_str()
        .filter(|s| !s.is_empty() && s.len() <= limit && !s.contains('\0'))
}

impl Measurements {
    pub fn confirm(&mut self, id: &str, model: Option<&str>, task_id: Option<&str>) {
        if id.is_empty() || id.len() > 240 || self.turns.iter().any(|turn| turn.id == id) {
            return;
        }
        // A rejected turn/start request did not consume a turn. Sequence only the
        // confirmed starts so its successor still has a valid cumulative baseline.
        let number = self.turns.back().map_or(1, |prior| prior.number + 1);
        self.turns.push_back(OwnedTurn {
            id: id.into(),
            number,
            model: model.map(Into::into),
            task_id: task_id.map(Into::into),
            latest_usage: None,
        });
        if self.turns.len() > 64 {
            self.turns.pop_front();
        }
    }

    pub fn turn_event(&mut self, method: &str, params: &Value, sink: &Sink) -> bool {
        let Some(turn) = self
            .turns
            .iter_mut()
            .find(|t| Some(t.id.as_str()) == params["turnId"].as_str())
        else {
            return false;
        };
        if method == "thread/tokenUsage/updated" {
            let usage = &params["tokenUsage"];
            let counters = [
                "inputTokens",
                "cachedInputTokens",
                "outputTokens",
                "reasoningOutputTokens",
            ];
            let counts: Option<Vec<_>> = counters
                .iter()
                .map(|k| usage["total"][*k].as_i64().filter(|v| *v >= 0))
                .collect();
            if let Some(counts) = counts {
                if counts[1] <= counts[0] && counts[3] <= counts[2] {
                    let report = json!({"turn":turn.id,"number":turn.number,"model":turn.model,
                        "counts":counts,"contextUsed":usage["last"]["totalTokens"].as_i64().filter(|n|*n>=0),
                        "contextWindow":usage["modelContextWindow"].as_i64().filter(|n|*n>0)});
                    if turn.latest_usage.as_ref().is_none_or(|prior| {
                        counts
                            .iter()
                            .enumerate()
                            .all(|(i, n)| prior["counts"][i].as_i64().is_none_or(|v| *n >= v))
                    }) {
                        turn.latest_usage = Some(report.clone());
                        sink(RunEvent::Usage(report));
                    }
                }
            }
        } else if method == "model/rerouted" {
            // The provider does not split a rerouted turn's usage across models.
            // Keep the observed consumption and clear the unprovable model label.
            turn.model = None;
            if let Some(report) = &mut turn.latest_usage {
                report["model"] = Value::Null;
                sink(RunEvent::Usage(report.clone()));
            }
        } else if method == "turn/plan/updated" {
            if let (Some(task), Some(rows)) = (&turn.task_id, params["plan"].as_array()) {
                if rows.len() <= 256 {
                    let steps: Option<Vec<_>> = rows
                        .iter()
                        .map(|row| {
                            let title = string(&row["step"], 8192)?;
                            let status = row["status"]
                                .as_str()
                                .filter(|s| matches!(*s, "pending" | "inProgress" | "completed"))?;
                            Some(json!({"title":title,"status":status}))
                        })
                        .collect();
                    if let Some(steps) = steps {
                        sink(RunEvent::Plan(
                            json!({"turn":turn.id,"number":turn.number,"taskId":task,"steps":steps}),
                        ));
                    }
                }
            }
        }
        true
    }

    pub fn clear_account(&mut self, sink: &Sink) {
        self.account = None;
        sink(RunEvent::Quota(json!({"replace":true,"windows":[]})));
    }

    pub fn quotas(&mut self, data: &Value, full: bool, sink: &Sink) {
        if full {
            self.account = string(&data["accountId"], 240).map(Into::into);
        }
        let mut windows = Vec::new();
        let by_limit = data["rateLimitsByLimitId"]
            .as_object()
            .filter(|m| !m.is_empty());
        if let Some(map) = by_limit {
            for (scope, v) in map.iter().take(64) {
                collect_windows(&mut windows, scope, v);
            }
        } else if data["rateLimits"].is_object() {
            collect_windows(&mut windows, "codex", &data["rateLimits"]);
        } else {
            return;
        }
        if full || !windows.is_empty() {
            sink(RunEvent::Quota(
                json!({"account":self.account,"replace":full,"windows":windows}),
            ));
        }
    }
}

fn collect_windows(rows: &mut Vec<Value>, fallback: &str, snapshot: &Value) {
    let scope = string(&snapshot["limitId"], 160).unwrap_or(fallback);
    if scope.is_empty() || scope.len() > 160 {
        return;
    }
    let name = string(&snapshot["limitName"], 160).unwrap_or(scope);
    for (slot, fallback_label) in [
        ("primary", "Primary limit"),
        ("secondary", "Secondary limit"),
    ] {
        let window = &snapshot[slot];
        let Some(used) = window["usedPercent"]
            .as_i64()
            .filter(|n| (0..=100).contains(n))
        else {
            continue;
        };
        let minutes = window["windowDurationMins"].as_i64().filter(|n| *n > 0);
        let period = match minutes {
            Some(m) if m % 1440 == 0 => format!("{}d", m / 1440),
            Some(m) if m % 60 == 0 => format!("{}h", m / 60),
            Some(m) => format!("{m}m"),
            None => fallback_label.into(),
        };
        let label = if scope == "codex" {
            period
        } else {
            format!("{name} · {period}")
        };
        rows.push(json!({"scope":scope,"slot":slot,"label":label,"usedPercent":used,"windowMinutes":minutes,
            "resetsAt":window["resetsAt"].as_i64().filter(|seconds|*seconds>0).and_then(|seconds|seconds.checked_mul(1000))}));
    }
}
