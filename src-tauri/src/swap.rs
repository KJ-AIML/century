//! "Swap this agent" from the owner's window: saves the first agent's work to git, moves its open
//! project cards (store/swaps.rs) and its Space board cards (space_work.rs) to the replacement, and
//! puts it on hold. `desktop.swapBack` turns that around.
//!
//! - `desktop.swapPlan {sessionId}`: what would move, read only.
//! - `desktop.swapStart {sessionId, toId}`
//! - `desktop.swapBack {id, anyway?}`: with `anyway`, Space cards that can't move stay where they are.
use crate::controller::{Controller, Hold};
use crate::space_work::{self, Ctx};
use crate::team::Team;
use serde_json::{json, Value};
use std::sync::Mutex;

/// One hand-over at a time: Space cards move on the relay before the swap is written down here.
static SWAPPING: Mutex<()> = Mutex::new(());

pub(crate) fn dispatch(team: &Team, core: &Controller, op: &str, p: &Value) -> Result<Value, String> {
    let _one = (op != "desktop.swapPlan").then(|| SWAPPING.lock().unwrap_or_else(std::sync::PoisonError::into_inner));
    match op {
        "desktop.swapPlan" => plan(team, p),
        "desktop.swapStart" => start(team, core, p),
        "desktop.swapBack" => back(team, core, p),
        _ => Err("Unknown swap action.".into()),
    }
}

fn arg<'a>(p: &'a Value, key: &str) -> Result<&'a str, String> {
    p[key].as_str().filter(|s| !s.trim().is_empty()).ok_or_else(|| format!("Missing {key}."))
}

/// Unfinished Space board cards assigned to this agent, and whether a Space could not be read.
fn space_cards(cx: &Ctx, session: &Value) -> Result<(Vec<Value>, bool), String> {
    let (id, name) = (session["id"].as_str().unwrap_or(""), session["name"].as_str().unwrap_or(""));
    let mut cards = Vec::new();
    let mut unread = false;
    for space in cx.store.team("space-local-ids", &json!({}))?.as_array().into_iter().flatten().filter_map(Value::as_str) {
        let local = cx.store.team("space-local-get", &json!({"spaceId": space}))?;
        if local["local"]["workspaceId"] != session["workspaceId"] {
            continue;
        }
        let Ok(detail) = space_work::space_detail(cx, space) else {
            unread = true;
            continue;
        };
        for c in detail["boardCards"].as_array().into_iter().flatten() {
            if c["stage"] != "done" && c["archived"] != true && space_work::assigned_to(c, id, name) {
                cards.push(json!({"kind": "space", "spaceId": space, "id": c["id"], "title": c["title"], "stage": c["stage"]}));
            }
        }
    }
    Ok((cards, unread))
}

fn plan(team: &Team, p: &Value) -> Result<Value, String> {
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    plan_with(&Ctx { store: team.store(), relay: &relay }, arg(p, "sessionId")?)
}

fn plan_with(cx: &Ctx, id: &str) -> Result<Value, String> {
    let mut out = cx.store.apply("swap.plan", json!({"sessionId": id}))?;
    let session = cx.store.apply("session.get", json!({"sessionId": id}))?;
    let (cards, unread) = space_cards(cx, &session)?;
    out["spaceCards"] = json!(cards);
    out["spaceUnread"] = json!(unread);
    Ok(out)
}

/// Gives each Space card to `to`. Returns the ones that moved and the sentences for the ones that did not.
fn assign(cx: &Ctx, cards: &[Value], to: &Value, note: &str) -> (Vec<Value>, Vec<String>) {
    let (mut moved, mut failed) = (Vec::new(), Vec::new());
    for c in cards {
        let done = space_work::assign_card(
            cx,
            &json!({"spaceId": c["spaceId"], "cardId": c["id"], "assignee": to["name"], "agentId": to["id"], "note": note}),
        );
        match done {
            Ok(_) => moved.push(c.clone()),
            Err(error) => failed.push(format!("{}: {error}", c["title"].as_str().unwrap_or("Card"))),
        }
    }
    (moved, failed)
}

fn name(session: &Value) -> &str {
    session["name"].as_str().unwrap_or("the agent")
}

fn note(lead: String, from: &Value) -> String {
    match from["branch"].as_str().filter(|b| !b.is_empty()) {
        Some(branch) => format!("{lead} Its work is on the branch `{branch}`."),
        None => lead,
    }
}

fn start(team: &Team, core: &Controller, p: &Value) -> Result<Value, String> {
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = Ctx { store: team.store(), relay: &relay };
    let (from_id, to_id) = (arg(p, "sessionId")?, arg(p, "toId")?);
    let save = || crate::checkpoint::run_for_session(team.store(), Some(team), from_id, true, None);
    let mut out = start_with(&cx, from_id, to_id, &save)?;
    // Stopped only once the work is handed over, then saved again: it may have written a file meanwhile.
    // `held` in the record: Century stopped it, so giving the work back starts it again.
    let hold = core.hold_agent(from_id).unwrap_or(Hold::Outside);
    team.store().apply("swap.held", json!({"id": out["id"], "held": hold == Hold::Stopped}))?;
    if let Err(error) = save() {
        out["saveError"] = json!(error);
    }
    out["held"] = json!(hold != Hold::Outside);
    core.board_changed();
    Ok(out)
}

fn start_with(cx: &Ctx, from_id: &str, to_id: &str, save: &dyn Fn() -> Result<Value, String>) -> Result<Value, String> {
    let ids = json!({"sessionId": from_id, "toId": to_id});
    cx.store.apply("swap.check", ids.clone())?;
    let from = cx.store.apply("session.get", json!({"sessionId": from_id}))?;
    let to = cx.store.apply("session.get", json!({"sessionId": to_id}))?;
    let (cards, unread) = space_cards(cx, &from)?;
    let saved = save();
    let (moved, failed) = assign(cx, &cards, &to, &note(format!("You take over from {}, who is on hold.", name(&from)), &from));
    let mut start = ids;
    start["spaceCards"] = json!(moved);
    let mut out = match cx.store.apply("swap.start", start) {
        Ok(out) => out,
        // Nothing moved at all: say why the Space cards could not, when that is the reason.
        Err(error) => {
            assign(cx, &moved, &from, &format!("The hand-over to {} did not happen.", name(&to)));
            return Err(failed.first().cloned().unwrap_or(error));
        }
    };
    out["failed"] = json!(failed);
    out["spaceUnread"] = json!(unread);
    if let Err(error) = saved {
        out["saveError"] = json!(error);
    }
    Ok(out)
}

fn back(team: &Team, core: &Controller, p: &Value) -> Result<Value, String> {
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = Ctx { store: team.store(), relay: &relay };
    let save = |id: &str| crate::checkpoint::run_for_session(team.store(), Some(team), id, true, None);
    let mut out = back_with(&cx, arg(p, "id")?, p["anyway"] == true, &save)?;
    if out["open"] == true {
        return Ok(out);
    }
    if out["held"] == true {
        if let Err(error) = core.resume_agent(out["fromId"].as_str().unwrap_or("")) {
            out["startError"] = json!(error);
        }
    }
    core.board_changed();
    Ok(out)
}

/// `open: true` with the reasons in `failed` when a Space card could not move: the swap stays open, so
/// the owner can try again.
fn back_with(cx: &Ctx, id: &str, anyway: bool, save: &dyn Fn(&str) -> Result<Value, String>) -> Result<Value, String> {
    let swaps = cx.store.apply("swap.list", json!({}))?;
    let swap = swaps.as_array().into_iter().flatten().find(|s| s["id"] == id).cloned().ok_or("This work was already given back.")?;
    let from = cx.store.apply("session.get", json!({"sessionId": swap["fromId"]}))?;
    cx.store.apply("swap.returnable", json!({"id": id}))?;
    // A replacement that was deleted still has the cards under its name.
    let to = if swap["toGone"] == true {
        json!({"id": swap["toId"], "name": swap["toName"], "workspaceId": from["workspaceId"]})
    } else {
        let _ = save(swap["toId"].as_str().unwrap_or(""));
        cx.store.apply("session.get", json!({"sessionId": swap["toId"]}))?
    };
    // Only Space cards the replacement still has: one somebody else took since stays theirs.
    let (theirs, unread) = space_cards(cx, &to)?;
    let cards: Vec<Value> = theirs
        .into_iter()
        .filter(|c| swap["cards"].as_array().into_iter().flatten().any(|s| s["kind"] == "space" && s["id"] == c["id"]))
        .collect();
    let had_space = swap["cards"].as_array().into_iter().flatten().any(|s| s["kind"] == "space");
    if had_space && unread && !anyway {
        // Still open, so pressing again can give the rest back when the Space never comes back.
        return Ok(json!({"id": id, "open": true, "returned": 0, "failed": ["The Space board could not be read."]}));
    }
    let (moved, failed) = assign(cx, &cards, &from, &note(format!("You have this back from {}.", name(&to)), &to));
    if !failed.is_empty() && !anyway {
        return Ok(json!({"id": id, "open": true, "returned": moved.len(), "failed": failed}));
    }
    let mut out = cx.store.apply("swap.back", json!({"id": id}))?;
    out["returned"] = json!(out["returned"].as_u64().unwrap_or(0) + moved.len() as u64);
    out["failed"] = json!(failed);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;
    use std::cell::RefCell;

    struct Fix {
        _dir: tempfile::TempDir,
        store: Store,
        ws: Value,
        molt: Value,
        jackal: Value,
    }

    fn fix() -> Fix {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let folder = dir.path().join("ws");
        std::fs::create_dir_all(&folder).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "W", "path": folder})).unwrap();
        let agent = |name: &str, provider: &str| {
            store
                .apply("session.create", json!({"workspaceId": ws["id"], "name": name, "provider": provider, "mode": "linked", "locator": "x · in Century · /x"}))
                .unwrap()
        };
        let (molt, jackal) = (agent("Molt", "Claude"), agent("Jackal", "Codex"));
        Fix { _dir: dir, store, ws, molt, jackal }
    }

    impl Fix {
        fn card(&self, title: &str, on: &[&Value]) -> Value {
            let ids: Vec<&Value> = on.iter().map(|s| &s["id"]).collect();
            self.store.apply("task.create", json!({"workspaceId": self.ws["id"], "title": title, "goal": "Make it work", "participantIds": ids})).unwrap()
        }
        fn inbox(&self, who: &Value) -> Vec<Value> {
            self.store.apply("session.inbox", json!({"sessionId": who["id"]})).unwrap().as_array().unwrap().clone()
        }
    }

    fn no_relay(_: &str, _: &str, _: Option<&Value>) -> Result<Value, String> {
        Err("offline".into())
    }
    fn saved() -> Result<Value, String> {
        Ok(json!({"ok": true}))
    }

    #[test]
    fn every_open_card_moves_with_its_steps_and_comes_back() {
        let f = fix();
        let cx = Ctx { store: &f.store, relay: &no_relay };
        let a = f.card("Hibernation", &[&f.molt]);
        let done = f.card("Old", &[&f.molt]);
        f.store.apply("task.move", json!({"taskId": done["id"], "stage": "done"})).unwrap();
        let step = f.store.apply("step.add", json!({"taskId": a["id"], "title": "Read the docs"})).unwrap();
        f.store.apply("step.add", json!({"taskId": a["id"], "title": "Write the test"})).unwrap();
        f.store.apply("step.toggle", json!({"taskId": a["id"], "id": step["id"], "done": true})).unwrap();
        f.store.apply("message.post", json!({"taskId": a["id"], "sessionId": f.molt["id"], "kind": "note", "body": "The socket closes after 10 s"})).unwrap();

        let plan = plan_with(&cx, f.molt["id"].as_str().unwrap()).unwrap();
        assert_eq!(plan["cards"].as_array().unwrap().len(), 1, "a finished card stays");
        assert_eq!((plan["cards"][0]["steps"].as_i64(), plan["cards"][0]["stepsDone"].as_i64()), (Some(2), Some(1)));

        let ids = (f.molt["id"].as_str().unwrap(), f.jackal["id"].as_str().unwrap());
        let out = start_with(&cx, ids.0, ids.1, &saved).unwrap();
        let got = f.inbox(&f.jackal);
        assert_eq!(got.len(), 1);
        let body = got[0]["body"].as_str().unwrap();
        for part in ["take over this card from Molt", "Make it work", "1 of 2 done", "- Write the test", "The socket closes after 10 s"] {
            assert!(body.contains(part), "{part} missing in {body}");
        }
        assert!(!body.contains("- Read the docs"));
        let snap = f.store.apply("snapshot", json!({})).unwrap();
        assert_eq!(snap["swaps"][0]["fromId"], f.molt["id"]);
        assert!(start_with(&cx, ids.0, ids.1, &saved).unwrap_err().contains("already handed"), "not twice");
        assert!(start_with(&cx, ids.1, ids.0, &saved).unwrap_err().contains("on hold itself"));

        let back = back_with(&cx, out["id"].as_str().unwrap(), false, &|_| saved()).unwrap();
        assert_eq!(back["returned"], 1);
        assert!(f.inbox(&f.molt).iter().any(|m| m["body"].as_str().unwrap().contains("you have this card back")));
        assert!(f.inbox(&f.jackal).iter().any(|m| m["body"].as_str().unwrap().contains("Stop working on it")));
        assert_eq!(f.store.apply("snapshot", json!({})).unwrap()["swaps"], json!([]));
        assert!(back_with(&cx, out["id"].as_str().unwrap(), false, &|_| saved()).is_err());
    }

    #[test]
    fn a_waiting_question_goes_along_and_an_agent_with_nothing_is_refused() {
        let f = fix();
        let cx = Ctx { store: &f.store, relay: &no_relay };
        let ids = (f.molt["id"].as_str().unwrap(), f.jackal["id"].as_str().unwrap());
        let room = f.card("#general", &[&f.molt, &f.jackal]);
        assert!(start_with(&cx, ids.0, ids.1, &saved).unwrap_err().contains("no open work"));
        f.store.apply("message.post", json!({"taskId": room["id"], "author": "You", "kind": "question", "recipientId": ids.0, "body": "Is the build green?"})).unwrap();
        start_with(&cx, ids.0, ids.1, &saved).unwrap();
        assert!(f.inbox(&f.jackal)[0]["body"].as_str().unwrap().contains("Is the build green?"));
    }

    #[test]
    fn a_failed_save_is_reported_and_does_not_stop_the_swap() {
        let f = fix();
        let cx = Ctx { store: &f.store, relay: &no_relay };
        f.card("A", &[&f.molt]);
        let out = start_with(&cx, f.molt["id"].as_str().unwrap(), f.jackal["id"].as_str().unwrap(), &|| Err("git is locked".into())).unwrap();
        assert_eq!(out["saveError"], "git is locked");
    }

    #[test]
    fn work_comes_back_when_the_replacement_left_or_was_deleted() {
        for gone in [false, true] {
            let f = fix();
            let cx = Ctx { store: &f.store, relay: &no_relay };
            let (molt, jackal) = (f.molt["id"].as_str().unwrap(), f.jackal["id"].as_str().unwrap());
            let card = f.card("Hibernation", &[&f.molt]);
            let out = start_with(&cx, molt, jackal, &saved).unwrap();
            if gone {
                f.store.apply("session.delete", json!({"sessionId": jackal})).unwrap();
            } else {
                f.store.apply("task.participate", json!({"taskId": card["id"], "sessionId": jackal, "joined": false})).unwrap();
            }
            let swap = f.store.apply("snapshot", json!({})).unwrap()["swaps"][0].clone();
            assert_eq!((swap["toName"].as_str(), swap["toGone"].as_bool()), (Some("Jackal"), Some(gone)), "still offered");
            let back = back_with(&cx, out["id"].as_str().unwrap(), false, &|_| saved()).unwrap();
            assert_eq!(back["returned"], 1, "gone: {gone}");
            assert!(f.inbox(&f.molt).iter().any(|m| m["body"].as_str().unwrap().contains("you have this card back")));
            assert!(gone || !f.inbox(&f.jackal).iter().any(|m| m["body"].as_str().unwrap().contains("Stop working")));
        }
    }

    #[test]
    fn work_handed_on_again_comes_back_in_order() {
        let f = fix();
        let cx = Ctx { store: &f.store, relay: &no_relay };
        let (molt, jackal) = (f.molt["id"].as_str().unwrap(), f.jackal["id"].as_str().unwrap());
        let kite = f.store.apply("session.create", json!({"workspaceId": f.ws["id"], "name": "Kite", "provider": "Grok", "mode": "linked", "locator": "x · in Century · /x"})).unwrap();
        f.card("Hibernation", &[&f.molt]);
        let first = start_with(&cx, molt, jackal, &saved).unwrap();
        let second = start_with(&cx, jackal, kite["id"].as_str().unwrap(), &saved).unwrap();
        let err = back_with(&cx, first["id"].as_str().unwrap(), false, &|_| saved()).unwrap_err();
        assert!(err.contains("Jackal handed this work on to Kite"), "{err}");
        back_with(&cx, second["id"].as_str().unwrap(), false, &|_| saved()).unwrap();
        assert_eq!(back_with(&cx, first["id"].as_str().unwrap(), false, &|_| saved()).unwrap()["returned"], 1);
    }

    #[test]
    fn an_agent_on_hold_is_not_reached_until_it_has_its_work_back() {
        let f = fix();
        let cx = Ctx { store: &f.store, relay: &no_relay };
        let (molt, jackal) = (f.molt["id"].as_str().unwrap(), f.jackal["id"].as_str().unwrap());
        f.store.apply("agent.autostart.mark", json!({"sessionId": molt, "running": true})).unwrap();
        f.store.apply("agent.autostart.set", json!({"sessionId": molt, "enabled": true})).unwrap();
        let card = f.card("Hibernation", &[&f.molt]);
        let pending = || f.store.apply("agent.autostart.pending", json!({})).unwrap().as_array().unwrap().len();
        let say = |body: &str| f.store.apply("message.post", json!({"taskId": card["id"], "author": "You", "kind": "question", "body": body})).unwrap();
        assert_eq!(pending(), 1);
        let out = start_with(&cx, molt, jackal, &saved).unwrap();
        assert_eq!(pending(), 0, "Century does not start it by itself");
        say("How far is it?");
        let has = |who: &Value, text: &str| f.inbox(who).iter().any(|m| m["body"].as_str().unwrap().contains(text));
        assert!(has(&f.jackal, "How far is it?") && !has(&f.molt, "How far is it?"));
        back_with(&cx, out["id"].as_str().unwrap(), false, &|_| saved()).unwrap();
        say("And now?");
        assert!(has(&f.molt, "And now?"));
        assert_eq!(pending(), 1);
    }

    #[test]
    fn a_space_card_that_cannot_come_back_keeps_the_swap_open_until_the_owner_says_so() {
        let f = fix();
        let (molt, jackal) = (f.molt["id"].as_str().unwrap(), f.jackal["id"].as_str().unwrap());
        f.store.team("space-bind-save", &json!({"spaceId": "s1", "slug": "s", "name": "S", "workspaceId": f.ws["id"], "localWsPath": f.ws["path"]})).unwrap();
        f.card("Hibernation", &[&f.molt]);
        let relay = |_: &str, _: &str, _: Option<&Value>| Ok(json!({"space": {"name": "S"}, "channels": [], "issues": [], "boardCards": [
            {"id": "c1", "title": "Relay card", "stage": "open", "assignee": "Jackal", "assigneeId": f.jackal["id"]}]}));
        let cx = Ctx { store: &f.store, relay: &relay };
        let out = f.store.apply("swap.start", json!({"sessionId": molt, "toId": jackal, "spaceCards": [{"kind": "space", "spaceId": "s1", "id": "c1", "title": "Relay card"}]})).unwrap();
        let id = out["id"].as_str().unwrap();
        let offline = back_with(&Ctx { store: &f.store, relay: &no_relay }, id, false, &|_| saved()).unwrap();
        assert_eq!((offline["open"].as_bool(), offline["failed"].as_array().map(Vec::len)), (Some(true), Some(1)), "an unreachable Space can be left behind too");
        let back = back_with(&cx, id, false, &|_| saved()).unwrap();
        assert_eq!(back["open"], true);
        assert!(back["failed"][0].as_str().unwrap().starts_with("Relay card:"), "{back}");
        assert_eq!(f.store.apply("snapshot", json!({})).unwrap()["swaps"].as_array().unwrap().len(), 1, "still open");
        let back = back_with(&cx, id, true, &|_| saved()).unwrap();
        assert_eq!((back["returned"].as_i64(), back["open"].is_null()), (Some(1), true));
        assert_eq!(f.store.apply("snapshot", json!({})).unwrap()["swaps"], json!([]));
    }

    #[test]
    fn space_cards_that_cannot_reach_the_agent_stay_and_are_named() {
        let f = fix();
        let calls = RefCell::new(Vec::new());
        let relay = |method: &str, path: &str, _: Option<&Value>| {
            calls.borrow_mut().push(format!("{method} {path}"));
            Ok(json!({"space": {"name": "S"}, "channels": [], "issues": [], "boardCards": [
                {"id": "c1", "title": "Relay card", "stage": "open", "assignee": "Molt", "assigneeId": f.molt["id"]}]}))
        };
        let cx = Ctx { store: &f.store, relay: &relay };
        let (moved, failed) = assign(&cx, &[json!({"spaceId": "s1", "id": "c1", "title": "Relay card"})], &f.jackal, "n");
        assert!(moved.is_empty());
        assert!(failed[0].starts_with("Relay card: Jackal is not in a channel"), "{failed:?}");
        assert!(calls.borrow().iter().all(|c| c.starts_with("GET")), "nothing was written: {:?}", calls.borrow());
    }
}
