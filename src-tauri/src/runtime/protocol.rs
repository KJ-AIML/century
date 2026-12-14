use super::{approval_details, measurements::Measurements, models::Models, RunEvent, Sink};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::Path;

const INIT: &str = "century/initialize";
const THREAD: &str = "century/thread";

pub(super) fn bounded(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_owned();
    }
    let mut boundary = max;
    while !s.is_char_boundary(boundary) {
        boundary -= 1;
    }
    format!("{}…", &s[..boundary])
}

#[derive(Debug)]
pub(super) enum Failure {
    Invalid(String),
    Connection(String),
}

impl From<rusqlite::Error> for Failure {
    fn from(error: rusqlite::Error) -> Self {
        Self::Connection(format!(
            "Could not retain the full local approval context ({error})."
        ))
    }
}

pub(super) struct Driver<W> {
    writer: W,
    sink: Sink,
    cwd: String,
    initialized: bool,
    last_context: Option<String>,
    pub(super) thread: Option<String>,
    next_turn: u64,
    turn: Option<Turn>,
    approvals: HashMap<String, Approval>,
    items: approval_details::PendingItems,
    status: String,
    pub(super) models: Models,
    catalog_page: u32,
    quota_request: u64,
    measurements: Measurements,
    board_root: Option<String>,
    /// The turn sandbox Century sends: the thread's workspace-write policy plus the board folder.
    sandbox: Option<Value>,
}

struct Turn {
    request: String,
    id: Option<String>,
    // A turn/started notification can arrive before the matching RPC response.
    // Only the latter proves which local submission owns this provider turn.
    confirmed: bool,
    task_id: Option<String>,
    completed_items: HashSet<String>,
    model: Option<String>,
    early_usage: Option<Value>,
    early_plan: Option<Value>,
    early_reroute: Option<Value>,
}

struct Approval {
    id: Value,
    sent: bool,
    /// The decision that says no: `decline`, or `cancel` when Codex offers no `decline`.
    deny: &'static str,
}

impl<W: Write> Driver<W> {
    pub(super) fn new(writer: W, cwd: &Path, sink: Sink) -> Self {
        Self {
            writer,
            sink,
            cwd: cwd.to_string_lossy().into_owned(),
            initialized: false,
            last_context: None,
            thread: None,
            next_turn: 0,
            turn: None,
            approvals: HashMap::new(),
            items: approval_details::PendingItems::default(),
            status: "starting".into(),
            models: Models::default(),
            catalog_page: 0,
            quota_request: 0,
            measurements: Measurements::default(),
            board_root: None,
            sandbox: None,
        }
    }

    /// Century's board folder: added to a workspace-write sandbox so `century-board` can write
    /// its database from a sandboxed command.
    pub(super) fn with_board_root(mut self, root: Option<String>) -> Self {
        self.board_root = root.filter(|r| !r.is_empty());
        self
    }

    /// The thread's workspace-write sandbox with the board folder added, or `None` (read-only,
    /// full access, an external sandbox, or nothing to add) so Codex keeps its own policy.
    fn board_sandbox(&self, sandbox: &Value) -> Option<Value> {
        let root = self.board_root.as_deref()?;
        if sandbox["type"] != "workspaceWrite" {
            return None;
        }
        let mut policy = sandbox.clone();
        let roots = policy["writableRoots"].as_array().cloned().unwrap_or_default();
        if roots.iter().any(|r| r.as_str() == Some(root)) {
            return None;
        }
        let mut roots = roots;
        roots.push(json!(root));
        policy["writableRoots"] = json!(roots);
        Some(policy)
    }

    fn write(&mut self, value: Value) -> Result<(), Failure> {
        let mut frame = serde_json::to_vec(&value).map_err(|e| Failure::Invalid(e.to_string()))?;
        frame.push(b'\n');
        self.writer
            .write_all(&frame)
            .and_then(|_| self.writer.flush())
            .map_err(|e| {
                Failure::Connection(format!(
                    "The Codex connection closed while writing a message ({e})."
                ))
            })
    }

    pub(super) fn initialize(&mut self) -> Result<(), Failure> {
        self.write(json!({
            "id":INIT, "method":"initialize",
            "params":{"clientInfo":{"name":"century","title":"Century","version":env!("CARGO_PKG_VERSION")}}
        }))
    }

    fn text(&self, role: &str, body: &str) {
        let body = if matches!(role, "agent" | "user") {
            if body.is_empty() {
                return;
            }
            body.to_owned()
        } else {
            if body.trim().is_empty() {
                return;
            }
            bounded(body, 16_384)
        };
        (self.sink)(RunEvent::Text {
            role: role.into(),
            body,
        });
    }

    fn set_status(&mut self, status: &str) {
        if self.status != status {
            self.status = status.to_owned();
            (self.sink)(RunEvent::Status(status.to_owned()));
        }
    }

    #[cfg(test)]
    pub(super) fn send(&mut self, text: &str) -> Result<(), Failure> {
        self.send_with_context(text, None, None)
    }

    pub(super) fn send_with_context(
        &mut self,
        text: &str,
        context: Option<&str>,
        task_id: Option<&str>,
    ) -> Result<(), Failure> {
        if text.trim().is_empty() || text.len() > 131_072 {
            return Err(Failure::Invalid(
                "Enter a message between 1 and 131072 bytes.".into(),
            ));
        }
        let Some(thread) = self.thread.as_deref() else {
            return Err(Failure::Invalid(
                "Codex is starting. Send the message when this session shows Ready.".into(),
            ));
        };
        if self.turn.is_some() || !self.approvals.is_empty() {
            return Err(Failure::Invalid("This Codex session is still on its current turn. Its next turn will accept another message.".into()));
        }
        self.next_turn += 1;
        let id = format!("century/turn/{}", self.next_turn);
        let mut input = vec![json!({"type":"text","text":text})];
        if let Some(guide) = context.filter(|guide| Some(*guide) != self.last_context.as_deref()) {
            input.push(json!({"type":"text","text":guide}));
        }
        let mut params = json!({"threadId":thread,"input":input});
        self.models
            .apply_to_turn(params.as_object_mut().expect("turn parameters"));
        if let Some(policy) = &self.sandbox {
            params["sandboxPolicy"] = policy.clone();
        }
        self.write(json!({"id":id, "method":"turn/start", "params":params}))?;
        if let Some(guide) = context {
            self.last_context = Some(guide.to_owned());
        }
        self.turn = Some(Turn {
            request: id,
            id: None,
            confirmed: false,
            task_id: task_id.map(str::to_owned),
            completed_items: HashSet::new(),
            model: self.models.current_model().map(Into::into),
            early_usage: None,
            early_plan: None,
            early_reroute: None,
        });
        self.text("user", text);
        self.set_status("working");
        Ok(())
    }

    pub(super) fn answer(&mut self, key: &str, allow: bool) -> Result<(), Failure> {
        let Some(request) = self.approvals.get(key) else {
            return Err(Failure::Invalid(
                "This request is no longer open in this Codex run.".into(),
            ));
        };
        if request.sent {
            return Err(Failure::Invalid(
                "The answer was already sent. Waiting for Codex to confirm.".into(),
            ));
        }
        self.write(
            json!({"id":request.id, "result":{"decision": if allow {"accept"} else {request.deny}}}),
        )?;
        self.approvals
            .get_mut(key)
            .expect("request owned by this driver")
            .sent = true;
        Ok(())
    }

    pub(super) fn receive(&mut self, frame: Value) -> Result<(), Failure> {
        let Some(method) = frame["method"].as_str() else {
            return self.response(&frame);
        };
        let params = &frame["params"];
        if let Some(id) = frame.get("id") {
            if !id.is_string() && !id.is_i64() && !id.is_u64() {
                return Err(Failure::Connection(
                    "Codex supplied an invalid request identifier.".into(),
                ));
            }
            return self.request(method, id, params);
        }
        if self.thread.is_some() && method == "account/updated" {
            self.measurements.clear_account(&self.sink);
            return self.read_quota();
        }
        if self.thread.is_some() && method == "account/rateLimits/updated" {
            self.measurements.quotas(params, false, &self.sink);
            return Ok(());
        }
        if self.thread.as_deref().is_none() || params["threadId"].as_str() != self.thread.as_deref()
        {
            return Ok(());
        }
        match method {
            "thread/tokenUsage/updated" | "turn/plan/updated" | "model/rerouted" => {
                if !self.measurements.turn_event(method, params, &self.sink) {
                    if let Some(turn) = self.turn.as_mut().filter(|t| {
                        !t.confirmed
                            && t.id.as_deref() == params["turnId"].as_str()
                            && t.id.is_some()
                    }) {
                        match method {
                            "thread/tokenUsage/updated" => turn.early_usage = Some(params.clone()),
                            "turn/plan/updated" => turn.early_plan = Some(params.clone()),
                            _ => turn.early_reroute = Some(params.clone()),
                        }
                    }
                }
            }
            "serverRequest/resolved" => {
                let key = params["requestId"].to_string();
                if self.approvals.remove(&key).is_some() {
                    (self.sink)(RunEvent::Resolved { key });
                    if self.approvals.is_empty() && self.turn.is_some() {
                        self.set_status("working");
                    }
                }
            }
            "turn/started" => {
                if let Some(turn) = &mut self.turn {
                    if turn.id.is_none() {
                        turn.id = params["turn"]["id"].as_str().map(str::to_string);
                    }
                }
            }
            "turn/completed" if self.owns_turn(params["turn"]["id"].as_str()) => {
                let turn = &params["turn"];
                let outcome = turn["status"].as_str().unwrap_or("completed");
                if let Some(items) = turn["items"].as_array() {
                    for item in items {
                        self.completed_item(item)?;
                    }
                }
                self.finish_turn();
                match outcome {
                    "failed" => {
                        self.text(
                            "system",
                            turn["error"]["message"]
                                .as_str()
                                .unwrap_or("Codex reported that this turn failed."),
                        );
                        self.set_status("review");
                    }
                    "interrupted" => {
                        self.text("system", "Codex interrupted this turn.");
                        self.set_status("ready");
                    }
                    _ => self.set_status("review"),
                }
            }
            "item/started" if self.owns_turn(params["turnId"].as_str()) => {
                let item = &params["item"];
                if let Some(id) = item["id"].as_str() {
                    let description = match item["type"].as_str() {
                        Some("fileChange") => item.get("changes").map(approval_details::changes),
                        Some("commandExecution") => item["command"].as_str().map(str::to_owned),
                        _ => None,
                    };
                    if let Some(detail) = description {
                        self.items.remember(id, detail, item["cwd"].as_str())?;
                    }
                }
            }
            "item/completed" if self.owns_turn(params["turnId"].as_str()) => {
                self.completed_item(&params["item"])?
            }
            "error" if self.owns_turn(params["turnId"].as_str()) => {
                if let Some(message) = params["error"]["message"].as_str() {
                    self.text("system", message);
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn response(&mut self, frame: &Value) -> Result<(), Failure> {
        let Some(id) = frame["id"].as_str() else {
            return Ok(());
        };
        let error = frame["error"].as_object().map(|error| {
            bounded(
                error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("Provider reported an error."),
                4096,
            )
        });
        match id {
            INIT if !self.initialized => {
                if let Some(error) = error {
                    return Err(Failure::Connection(format!(
                        "Codex could not initialize: {error}"
                    )));
                }
                if !frame["result"].is_object() {
                    return Err(Failure::Connection(
                        "Codex returned an invalid initialize response.".into(),
                    ));
                }
                self.initialized = true;
                self.write(json!({"method":"initialized","params":{}}))?;
                self.write(json!({"id":THREAD,"method":"thread/start","params":{"cwd":self.cwd}}))?;
            }
            THREAD if self.initialized && self.thread.is_none() => {
                if let Some(error) = error {
                    return Err(Failure::Connection(format!(
                        "Codex could not open the thread: {error}"
                    )));
                }
                let id = frame["result"]["thread"]["id"]
                    .as_str()
                    .filter(|id| !id.is_empty())
                    .ok_or_else(|| {
                        Failure::Connection("Codex returned a thread without an identifier.".into())
                    })?;
                self.thread = Some(id.to_owned());
                self.sandbox = self.board_sandbox(&frame["result"]["sandbox"]);
                self.models.baseline(&frame["result"]);
                self.write(
                    json!({"id":"century/requirements","method":"configRequirements/read"}),
                )?;
                self.catalog_page = 1;
                self.write(
                    json!({"id":"century/models/1","method":"model/list","params":{"limit":100}}),
                )?;
                self.read_quota()?;
                self.set_status("ready");
            }
            "century/requirements" if self.thread.is_some() => {
                self.models.requirements(&frame["result"]);
                (self.sink)(RunEvent::Catalog);
            }
            _ if self.catalog_page > 0 && id == format!("century/models/{}", self.catalog_page) => {
                let result = &frame["result"];
                if let Some(rows) = result["data"].as_array() {
                    let cursor = result["nextCursor"]
                        .as_str()
                        .filter(|s| !s.is_empty() && s.len() <= 4096 && self.catalog_page < 40);
                    self.models.add_page(rows, cursor.is_none());
                    if let Some(cursor) = cursor {
                        self.catalog_page += 1;
                        self.write(json!({"id":format!("century/models/{}",self.catalog_page),"method":"model/list","params":{"limit":100,"cursor":cursor}}))?;
                    } else {
                        self.catalog_page = 0;
                        (self.sink)(RunEvent::Catalog);
                    }
                } else {
                    self.catalog_page = 0;
                }
            }
            _ if self.quota_request > 0
                && id == format!("century/quota/{}", self.quota_request) =>
            {
                self.measurements.quotas(&frame["result"], true, &self.sink);
            }
            _ if self.turn.as_ref().is_some_and(|turn| turn.request == id) => {
                if let Some(error) = error {
                    self.finish_turn();
                    self.text("system", &error);
                    self.set_status("review");
                } else if let Some(turn_id) = frame["result"]["turn"]["id"].as_str() {
                    if let Some(turn) = &mut self.turn {
                        turn.id = Some(turn_id.into());
                        turn.confirmed = true;
                        self.measurements.confirm(
                            turn_id,
                            turn.model.as_deref(),
                            turn.task_id.as_deref(),
                        );
                        for (method, early) in [
                            ("model/rerouted", turn.early_reroute.take()),
                            ("thread/tokenUsage/updated", turn.early_usage.take()),
                            ("turn/plan/updated", turn.early_plan.take()),
                        ] {
                            if let Some(params) = early.filter(|p| p["turnId"] == turn_id) {
                                self.measurements.turn_event(method, &params, &self.sink);
                            }
                        }
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn read_quota(&mut self) -> Result<(), Failure> {
        self.quota_request += 1;
        self.write(json!({"id":format!("century/quota/{}",self.quota_request),"method":"account/rateLimits/read","params":{}}))
    }

    fn request(&mut self, method: &str, id: &Value, params: &Value) -> Result<(), Failure> {
        let key = id.to_string();
        if self.approvals.contains_key(&key) {
            return Ok(());
        }
        let supported = matches!(
            method,
            "item/commandExecution/requestApproval" | "item/fileChange/requestApproval"
        );
        if !supported {
            self.text(
                "system",
                &format!("This version of Century cannot answer the Codex request {method}."),
            );
            return self.write(json!({"id":id,"error":{"code":-32601,"message":"This client does not support this request type."}}));
        }
        if params["threadId"].as_str() != self.thread.as_deref()
            || !self.owns_turn(params["turnId"].as_str())
        {
            return self.write(json!({"id":id,"error":{"code":-32602,"message":"This request belongs to another thread or turn."}}));
        }
        // Codex lists what it accepts. Century shows a one-time yes and a no; the no is
        // `decline`, or `cancel` when that is all Codex offers (an escalation request).
        let offered = |s: &str| {
            params["availableDecisions"]
                .as_array()
                .is_none_or(|d| d.is_empty() || d.iter().any(|d| d.as_str() == Some(s)))
        };
        let deny = if offered("decline") { "decline" } else { "cancel" };
        if params["availableDecisions"].as_array().is_some_and(|d| !d.is_empty()) {
            if !offered("accept") || !offered(deny) {
                self.text(
                    "system",
                    "Codex requested a permission scope that this prototype cannot present.",
                );
                return self.write(json!({"id":id,"error":{"code":-32602,"message":"Only one-time accept or decline is supported."}}));
            }
        }
        let label = match (method, params["kind"].as_str()) {
            ("item/fileChange/requestApproval", _) => "Approve file changes",
            (_, Some("writeStdin")) => "Approve terminal input",
            (_, Some("humanCommand")) => "Approve a Codex checkpoint",
            _ => "Approve a command",
        };
        if self.approvals.len() >= 128 {
            return self.write(json!({"id":id,"error":{"code":-32000,"message":"Too many pending requests on this connection."}}));
        }
        let detail = approval_details::describe(
            params,
            method == "item/fileChange/requestApproval",
            &self.items,
        )?;
        self.approvals.insert(
            key.clone(),
            Approval {
                id: id.clone(),
                sent: false,
                deny,
            },
        );
        (self.sink)(RunEvent::Approval {
            key,
            label: label.into(),
            detail,
            task_id: self
                .turn
                .as_ref()
                .filter(|turn| turn.confirmed)
                .and_then(|turn| turn.task_id.clone()),
        });
        self.set_status("waiting");
        Ok(())
    }

    fn owns_turn(&self, id: Option<&str>) -> bool {
        self.turn
            .as_ref()
            .is_some_and(|turn| id.is_some() && (turn.id.is_none() || turn.id.as_deref() == id))
    }

    fn completed_item(&mut self, item: &Value) -> Result<(), Failure> {
        let Some(id) = item["id"].as_str() else {
            return Ok(());
        };
        self.items.remove(id)?;
        let Some(turn) = &mut self.turn else {
            return Ok(());
        };
        if !turn.completed_items.insert(id.to_owned()) {
            return Ok(());
        }
        match item["type"].as_str() {
            Some("agentMessage" | "plan") => {
                if let Some(text) = item["text"].as_str() {
                    self.text("agent", text);
                }
            }
            Some("commandExecution") => {
                if let Some(command) = item["command"].as_str() {
                    let exit = item["exitCode"]
                        .as_i64()
                        .map(|s| format!(" · exit {s}"))
                        .unwrap_or_default();
                    let output = item["aggregatedOutput"].as_str().unwrap_or("").trim();
                    let mut summary = format!("{command}{exit}");
                    if !output.is_empty() {
                        summary.push('\n');
                        summary.push_str(&bounded(output, 4096));
                    }
                    self.text("system", &summary);
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn finish_turn(&mut self) {
        for (key, _) in self.approvals.drain() {
            (self.sink)(RunEvent::Resolved { key });
        }
        self.items = approval_details::PendingItems::default();
        self.turn = None;
    }
}
