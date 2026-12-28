//! Optional AI router for unaddressed channel posts (store/turns.rs has the rules).
//!
//! Off by default. When a Space turns it on (Space settings: a saved API key, a model and a
//! confidence), a person's unaddressed post that the rule-based router cannot place is shown to
//! a small model with the channel's agent cards; it answers `{"agent": id|"none",
//! "confidence": 0..1}`. The answer only becomes the post's route when the agent is on the card
//! and the confidence reaches the threshold (checked again in the store); anything else shows
//! the "Who should take this?" chip. One request per post, on the posting device only.
use crate::store::Store;
use serde_json::{json, Value};

/// The model call (the bridge in the app, a fake in tests).
pub(crate) trait RouteModel {
    fn ask(&self, key: &str, model: &str, system: &str, user: &str) -> Result<String, String>;
}

pub(crate) const DEFAULT_MODEL: &str = "claude-haiku-5-5";

const SYSTEM: &str = "You route one message in a team chat to the AI agent best suited to handle it. \
You get the agents (id, name, role, persona, instructions) and the message. Pick one agent only when the \
message clearly fits its role; otherwise answer none. Reply with JSON only, no prose: \
{\"agent\": \"<agent id or none>\", \"confidence\": <0 to 1>}";

/// The payload of a person's `message.post` with `routeHint` added when the AI router picked
/// an agent. Any failure (no key, network, odd answer) leaves the payload unchanged.
pub(crate) fn with_hint(store: &Store, model: &dyn RouteModel, mut payload: Value) -> Value {
    if let Some(hint) = hint(store, model, &payload) {
        payload["routeHint"] = hint;
    }
    payload
}

fn hint(store: &Store, model: &dyn RouteModel, p: &Value) -> Option<Value> {
    if !p["recipientId"].is_null() || !p["replyTo"].is_null() || !p["quoteOf"].is_null() || !p["routeHint"].is_null() {
        return None;
    }
    let body = p["body"].as_str().filter(|b| !b.trim().is_empty())?;
    let plan = store
        .apply("turn.plan", json!({"taskId": p["taskId"], "body": body, "agentCards": p["agentCards"]}))
        .ok()?;
    if plan["ask"] != true || plan["ai"]["enabled"] != true {
        return None;
    }
    let space = plan["ai"]["spaceId"].as_str()?;
    store.key_fits_provider(space, plan["ai"]["secretKey"].as_str()?).ok()?;
    let key = store
        .team("space-secret-get", &json!({"spaceId": space, "keyName": plan["ai"]["secretKey"]}))
        .ok()?;
    let key = key["value"].as_str()?;
    let name = plan["ai"]["model"].as_str().filter(|m| !m.is_empty()).unwrap_or(DEFAULT_MODEL);
    let user = json!({"agents": plan["cards"], "message": body.chars().take(4000).collect::<String>()}).to_string();
    let text = model.ask(key, name, SYSTEM, &user).ok()?;
    parse(&text, &plan["cards"])
}

/// `{"agent", "confidence"}` from the model's text (a JSON object somewhere in it).
pub(crate) fn parse(text: &str, cards: &Value) -> Option<Value> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    let answer: Value = serde_json::from_str(text.get(start..=end)?).ok()?;
    let agent = answer["agent"].as_str()?;
    let confidence = answer["confidence"].as_f64().filter(|c| (0.0..=1.0).contains(c))?;
    let known = cards.as_array()?.iter().any(|c| c["id"] == agent);
    known.then(|| json!({"to": agent, "confidence": confidence}))
}

/// The app's model call: the Node bridge posts to the Anthropic Messages API with the key.
pub(crate) struct BridgeModel<'a>(pub &'a crate::team::Team);

impl RouteModel for BridgeModel<'_> {
    fn ask(&self, key: &str, model: &str, system: &str, user: &str) -> Result<String, String> {
        let out = self.0.bridge_public("ai-route", &json!({"key": key, "model": model, "system": system, "user": user}))?;
        out["text"].as_str().map(str::to_owned).ok_or_else(|| "The routing assistant gave no answer.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct Fake {
        answer: Result<String, String>,
        asked: RefCell<Vec<(String, String, String)>>,
    }
    impl RouteModel for Fake {
        fn ask(&self, key: &str, model: &str, _system: &str, user: &str) -> Result<String, String> {
            self.asked.borrow_mut().push((key.into(), model.into(), user.into()));
            self.answer.clone()
        }
    }
    fn fake(answer: Result<&str, &str>) -> Fake {
        Fake { answer: answer.map(str::to_owned).map_err(str::to_owned), asked: RefCell::default() }
    }

    /// A Space channel with Loki and Wings (no roles: the rules cannot pick), and a saved key.
    fn channel(router_on: bool) -> (tempfile::TempDir, Store, String, String, String) {
        let dir = tempfile::TempDir::new().unwrap();
        let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "MIB", "path": dir.path()})).unwrap();
        let agent = |name: &str| store.apply("session.create", json!({"workspaceId": ws["id"], "name": name, "provider": "Codex", "mode": "managed"})).unwrap()["id"].as_str().unwrap().to_owned();
        let (loki, wings) = (agent("Loki"), agent("Wings"));
        let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#general · MIB", "participantIds": [loki, wings]})).unwrap()["id"].as_str().unwrap().to_owned();
        store.test_execute("INSERT INTO local_space_channels VALUES('mib','general',?1,'room-g','chat')", &[&task]);
        for agent in [&loki, &wings] {
            store.test_execute("INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
                VALUES(?1,?2,'room-g','/tmp/invite.json',0,0)", &[&task, agent]);
        }
        store.team("space-secret-set", &json!({"spaceId": "mib", "keyName": "ANTHROPIC_API_KEY", "value": "sk-test"})).unwrap();
        store.apply("turn.router.set", json!({"spaceId": "mib", "enabled": router_on, "secretKey": "ANTHROPIC_API_KEY", "threshold": 0.8})).unwrap();
        (dir, store, task, loki, wings)
    }

    #[test]
    fn a_confident_answer_routes_the_post_to_that_agent() {
        let (_dir, store, task, _loki, wings) = channel(true);
        let model = fake(Ok(&format!("{{\"agent\": \"{wings}\", \"confidence\": 0.91}}")));
        let p = with_hint(&store, &model, json!({"taskId": task, "body": "Can someone look at the flaky upload test?"}));
        assert_eq!(p["routeHint"]["to"], wings.as_str());
        let asked = model.asked.borrow();
        assert_eq!((asked[0].0.as_str(), asked[0].1.as_str()), ("sk-test", DEFAULT_MODEL));
        assert!(asked[0].2.contains("flaky upload test") && asked[0].2.contains("Wings"));
        let post = store.apply("message.post", p).unwrap();
        assert_eq!(post["route"]["by"], "ai");
        assert_eq!(post["route"]["to"], json!([wings]));
    }

    #[test]
    fn low_confidence_none_errors_and_strangers_leave_the_chip() {
        let (_dir, store, task, _loki, wings) = channel(true);
        for answer in [
            Ok(format!("{{\"agent\": \"{wings}\", \"confidence\": 0.5}}")),
            Ok("{\"agent\": \"none\", \"confidence\": 0.9}".to_owned()),
            Ok("{\"agent\": \"someone-else\", \"confidence\": 0.99}".to_owned()),
            Ok("I think Wings".to_owned()),
            Err("network down".to_owned()),
        ] {
            let model = Fake { answer, asked: RefCell::default() };
            let p = with_hint(&store, &model, json!({"taskId": task, "body": "Anyone free?"}));
            let post = store.apply("message.post", p).unwrap();
            assert_eq!(post["route"]["by"], "ask", "{:?}", model.answer);
        }
    }

    #[test]
    fn off_by_default_and_never_asked_when_the_rules_decide() {
        let (_dir, store, task, loki, _wings) = channel(false);
        let model = fake(Ok("{}"));
        with_hint(&store, &model, json!({"taskId": task, "body": "Anyone free?"}));
        assert!(model.asked.borrow().is_empty(), "off by default");
        store.apply("turn.router.set", json!({"spaceId": "mib", "enabled": true, "secretKey": "ANTHROPIC_API_KEY"})).unwrap();
        with_hint(&store, &model, json!({"taskId": task, "body": "@Loki ship it"}));
        with_hint(&store, &model, json!({"taskId": task, "body": "x", "recipientId": loki}));
        assert!(model.asked.borrow().is_empty(), "addressed posts never reach the model");
    }
}
