//! An agent asks for a computer (`century-board computer request`): a card in its conversation, and
//! what the owner allowed (colab/computer.rs, controller/colab.rs).
//!
//! - `colab.ask {sessionId, runId?, taskId?, machine, minutes, why, units, most}`: the card. While an
//!   earlier yes still counts, the same or a cheaper machine starts without asking again.
//! - `colab.wanted {again?}`: what is allowed and not started yet, each row once. `again` also gives
//!   those that were on their way when Century was closed.
//! - `colab.ready {name | id, error?}`: tells the agent that its computer is there, or why not.
//! - `colab.stop-ask {sessionId, name}`: the agent is done with a computer it asked for.
use super::agent_prompts::{current_run, current_task, expand, post, PROMPTS};
use super::*;
use crate::prompts;

/// Cheapest first. An allowed machine covers the ones before it.
const MACHINES: [&str; 4] = ["cpu", "t4", "l4", "a100"];
const WHY_MAX: usize = 200;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS colab_allowed(
            id TEXT PRIMARY KEY, session_id TEXT NOT NULL, task_id TEXT NOT NULL, machine TEXT NOT NULL,
            started TEXT NOT NULL, ends_at INTEGER NOT NULL, state TEXT NOT NULL, computer TEXT NOT NULL DEFAULT '');",
    )?;
    super::night::add_column(db, "colab_computers", "stop_asked", "INTEGER NOT NULL DEFAULT 0")
}

fn rank(machine: &str) -> Option<usize> {
    MACHINES.iter().position(|m| *m == machine)
}

/// The Space this agent's project belongs to, or "".
fn space_of(db: &Connection, session: &str) -> Result<String> {
    Ok(db.query_row(
        "SELECT l.space_id FROM local_spaces l JOIN sessions s ON s.workspace_id=l.workspace_id WHERE s.id=?1 ORDER BY l.rowid DESC LIMIT 1",
        [session], |r| r.get(0)).optional()?.unwrap_or_default())
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "colab.ask" => ask(db, p),
        "colab.wanted" => {
            if p["again"] == true {
                db.execute("UPDATE colab_allowed SET state='wanted' WHERE state='starting' AND computer=''", [])?;
            }
            let rows = query(db, "SELECT id,session_id AS sessionId,started AS machine,ends_at AS endsAt FROM colab_allowed", "WHERE state='wanted'", [])?;
            let mut out = Vec::new();
            for mut r in rows {
                let id = text(&r, "id").to_owned();
                db.execute("UPDATE colab_allowed SET state='starting',computer='' WHERE id=?1", [&id])?;
                let minutes = (r["endsAt"].as_i64().unwrap_or(0) - now() + 59_999) / 60_000;
                if minutes < 1 {
                    tell(db, &id, Err("The time it was allowed for is over."))?;
                    continue;
                }
                r["minutes"] = json!(minutes);
                r["spaceId"] = json!(space_of(db, text(&r, "sessionId"))?);
                out.push(r);
            }
            Ok(json!(out))
        }
        "colab.ready" => {
            let id = match p["id"].as_str() {
                Some(id) => Some(id.to_owned()),
                None => db.query_row("SELECT id FROM colab_allowed WHERE computer=?1 AND state='starting'", [required(p, "name", 60)?], |r| r.get(0)).optional()?,
            };
            if let Some(id) = id {
                tell(db, &id, match p["error"].as_str() { Some(e) => Err(e), None => Ok(()) })?;
            }
            Ok(json!(true))
        }
        "colab.stop-ask" => {
            let (name, id) = (required(p, "name", 60)?, required(p, "sessionId", 160)?);
            let n = db.execute(
                "UPDATE colab_computers SET stop_asked=1 WHERE name=?1 AND EXISTS(SELECT 1 FROM colab_allowed a WHERE a.computer=?1 AND a.session_id=?2)",
                params![name, id],
            )?;
            if n == 0 { Err(format!("You can stop only a computer you asked for. The owner stops {name}.").into()) } else { Ok(json!(true)) }
        }
        _ => Err("Unknown Colab action.".into()),
    }
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}

fn hours(minutes: i64) -> String {
    if minutes == 60 { "1 hour".into() } else { format!("{} hours", minutes / 60) }
}

fn ask(db: &Connection, p: &Value) -> Result<Value> {
    let session = by_id(db, SESSIONS, required(p, "sessionId", 160)?)?;
    let id_s = text(&session, "id");
    let machine = required(p, "machine", 10)?;
    let wanted = rank(machine).ok_or("Choose the machine: cpu, t4, l4 or a100.")?;
    let minutes = p["minutes"].as_i64().filter(|m| (60..=720).contains(m) && m % 60 == 0).ok_or("Ask for 1 to 12 hours.")?;
    let why = required(p, "why", 2_000)?.split_whitespace().collect::<Vec<_>>().join(" ");
    if why.is_empty() || why.chars().count() > WHY_MAX {
        return Err(format!("Say what it is for in at most {WHY_MAX} characters.").into());
    }
    let run = current_run(&session, optional(p, "runId", 160)?)?;
    // One at a time: a computer it asked for that is on, or on its way.
    let on: Option<(String, String)> = db.query_row(
        "SELECT a.state,a.computer FROM colab_allowed a LEFT JOIN colab_computers c ON c.name=a.computer
         WHERE a.session_id=?1 AND (a.state IN ('wanted','starting') OR (a.state='ready' AND c.name IS NOT NULL)) LIMIT 1",
        [id_s], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    match on {
        Some((state, name)) if state == "ready" => return Err(format!("You already have {name}. Stop it first with: century-board computer stop --on {name}").into()),
        Some(_) => return Ok(json!({"status": "starting"})),
        None => {}
    }
    let earlier = query(db, "SELECT id,machine FROM colab_allowed", "WHERE session_id=?1 AND ends_at>?2 ORDER BY ends_at DESC", params![id_s, now() + 60_000])?;
    if let Some(yes) = earlier.iter().find(|r| rank(text(r, "machine")).is_some_and(|had| wanted <= had)) {
        db.execute("UPDATE colab_allowed SET state='wanted',started=?2,computer='' WHERE id=?1", [text(yes, "id"), machine])?;
        return Ok(json!({"status": "starting"}));
    }
    if let Some(mut open) = query(db, PROMPTS, "WHERE p.source='computer' AND p.status='pending' AND p.session_id=?1", [id_s])?.into_iter().next() {
        expand(&mut open);
        return Ok(json!({"status": "asked", "id": open["id"]}));
    }
    let task = match optional(p, "taskId", 160)? {
        Some(t) => {
            let task = by_id(db, TASKS, t).map_err(|_| "That card is not on this board.")?;
            if task["workspaceId"] != session["workspaceId"] {
                return Err("That card belongs to another project.".into());
            }
            Some(t.to_owned())
        }
        None => current_task(db, id_s)?,
    }
    .ok_or("Join a card first, or name one with --task.")?;
    let mut options = vec![json!({"id": "allow", "label": format!("Allow for {}", hours(minutes))})];
    // One that is on already does it without more units.
    let ready = super::colab::op(db, "colab.mine", &json!({"sessionId": id_s}))?;
    let instead = ready.as_array().into_iter().flatten().filter(|r| rank(text(r, "machine")) >= Some(wanted)).find_map(|r| r["name"].as_str());
    if let Some(name) = instead {
        options.push(json!({"id": "use", "label": format!("Use {name} instead")}));
    }
    options.push(json!({"id": "deny", "label": "Don't allow"}));
    let (most, units) = (p["most"].as_f64().unwrap_or(0.0), p["units"].as_f64().unwrap_or(0.0));
    let spec = prompts::checked_spec(&json!({
        "kind": "choice", "title": why,
        // For a Century from before this card.
        "detail": format!("A computer from Google Colab ({}), with a screen, for {}. It costs at most {most:.1} units of the {units:.0} left.", machine.to_uppercase(), hours(minutes)),
        "options": options,
        "computer": {"machine": machine, "minutes": minutes, "most": most, "units": units, "instead": instead},
    })).map_err(|e| e.to_string())?;
    let (id, at) = (new_id(), now());
    let body = prompts::request_body(session["name"].as_str().unwrap_or("Agent"), &id, &spec);
    let message = text(&post(db, &task, Some(id_s), "", &body)?, "id").to_owned();
    db.execute(
        "INSERT INTO agent_prompts(id,session_id,run_id,task_id,message_id,source,ref,spec,created_at,seen_at)
         VALUES(?1,?2,?3,?4,?5,'computer','',?6,?7,?7)",
        params![id, id_s, run, task, message, spec.to_string(), at],
    )?;
    Ok(json!({"status": "asked", "id": id}))
}

/// The owner answered. Only a yes leaves something for the desktop to start.
pub(super) fn answered(db: &Connection, r: &Value, answer: &Value) -> Result<()> {
    let (id, agent, task) = (text(r, "id"), text(r, "sessionId"), text(r, "taskId"));
    let asked = &r["spec"]["computer"];
    match answer["choice"].as_str() {
        Some("allow") => {
            let ends = now() + asked["minutes"].as_i64().unwrap_or(60) * 60_000;
            db.execute(
                "INSERT INTO colab_allowed(id,session_id,task_id,machine,started,ends_at,state) VALUES(?1,?2,?3,?4,?4,?5,'wanted')",
                params![id, agent, task, text(asked, "machine"), ends],
            )?;
        }
        Some("use") => {
            let name = text(asked, "instead");
            say(db, task, agent, &format!("The owner wants you to use {name} for this instead of a new computer: century-board computer run COMMAND --on {name}"))?;
        }
        _ => say(db, task, agent, "The owner did not allow a computer for this. Go on without one, and do not ask again for the same thing.")?,
    }
    db.execute("UPDATE agent_prompts SET delivered=1 WHERE id=?1", [id])?;
    Ok(())
}

fn say(db: &Connection, task: &str, agent: &str, body: &str) -> Result<()> {
    let saved = save_message_with_id(db, &json!({"taskId": task, "kind": "note", "body": body, "author": "Century", "recipientId": agent}), &new_id())?;
    super::collaboration::route(db, &saved, None)
}

/// Its computer is ready, or did not start. Said once.
fn tell(db: &Connection, id: &str, how: std::result::Result<(), &str>) -> Result<()> {
    let r: (String, String, String, i64) = db.query_row("SELECT task_id,session_id,computer,ends_at FROM colab_allowed WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
    let state = if how.is_ok() { "ready" } else { "failed" };
    if db.execute("UPDATE colab_allowed SET state=?2 WHERE id=?1 AND state='starting'", [id, state])? == 0 {
        return Ok(());
    }
    let (task, agent, name, ends) = r;
    say(db, &task, &agent, &match how {
        Ok(()) => format!("{name} is ready for {} minutes. Start with: century-board computer screenshot --on {name}\nStop it when you are done: century-board computer stop --on {name}", ((ends - now()) / 60_000).max(1)),
        Err(e) => format!("Your computer did not start. {e}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_computer_starts_only_after_a_yes_and_then_again_until_the_time_is_up() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&tmp.path().join("t.db")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "W", "path": tmp.path()})).unwrap()["id"].clone();
        let agent = |name: &str| store.apply("session.create", json!({"workspaceId": ws, "name": name, "provider": "Codex", "mode": "linked", "locator": name})).unwrap()["id"].clone();
        let (rex, max) = (agent("Rex"), agent("Max"));
        let task = store.apply("task.create", json!({"workspaceId": ws, "title": "Build"})).unwrap()["id"].clone();
        for who in [&rex, &max] {
            store.apply("task.participate", json!({"taskId": task, "sessionId": who, "joined": true})).unwrap();
        }
        let ask = |who: &Value, machine: &str| store.apply("colab.ask", json!({"sessionId": who, "machine": machine, "minutes": 60, "why": "Test the Linux build", "units": 520.0, "most": 1.4}));
        let wanted = || store.apply("colab.wanted", json!({})).unwrap();
        let inbox = |who: &Value| store.apply("session.inbox", json!({"sessionId": who})).unwrap().as_array().unwrap().iter().map(|m| m["body"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        for bad in [json!({"machine": "tpu"}), json!({"minutes": 61}), json!({"minutes": 6000}), json!({"why": " "}), json!({"why": "x".repeat(201)})] {
            let mut p = json!({"sessionId": rex, "machine": "cpu", "minutes": 60, "why": "x"});
            p.as_object_mut().unwrap().extend(bad.as_object().unwrap().clone());
            assert!(store.apply("colab.ask", p).is_err(), "{bad}");
        }
        let first = ask(&rex, "t4").unwrap();
        assert_eq!(first["status"], "asked");
        assert_eq!(ask(&rex, "t4").unwrap()["id"], first["id"], "one card for one wish");
        assert_eq!(wanted(), json!([]), "nothing starts before the owner says so");
        let spec = store.apply("prompt.pending", json!({})).unwrap()[0]["spec"].clone();
        assert_eq!((spec["options"].as_array().unwrap().len(), &spec["options"][0]["label"], &spec["computer"]["machine"]), (2, &json!("Allow for 1 hour"), &json!("t4")));

        store.apply("prompt.answer", json!({"id": first["id"], "choice": "allow"})).unwrap();
        assert_eq!(ask(&rex, "cpu").unwrap()["status"], "starting", "one at a time");
        let row = wanted();
        assert_eq!((row.as_array().unwrap().len(), &row[0]["machine"], &row[0]["minutes"]), (1, &json!("t4"), &json!(60)));
        assert_eq!(wanted(), json!([]), "started once");
        assert_eq!(store.apply("colab.wanted", json!({"again": true})).unwrap().as_array().unwrap().len(), 1, "Century was closed on the way");
        let add = |name: &str, more: Value| {
            let mut p = json!({"name": name, "use": "desk", "machine": "cpu"});
            p.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            store.apply("colab.add", p).unwrap();
        };
        add("colab-desktop", json!({"allowed": row[0]["id"]}));
        store.apply("colab.ready", json!({"name": "colab-desktop"})).unwrap();
        store.apply("colab.ready", json!({"name": "colab-desktop"})).unwrap();
        let said = inbox(&rex);
        assert_eq!((said.len(), said[0].starts_with("colab-desktop is ready for")), (1, true), "{said:?}");
        assert!(ask(&rex, "cpu").unwrap_err().contains("already have colab-desktop"));

        // Only the agent that asked for it stops it.
        let stop = |who: &Value| store.apply("colab.stop-ask", json!({"sessionId": who, "name": "colab-desktop"}));
        assert!(stop(&max).is_err());
        stop(&rex).unwrap();
        assert_eq!(store.apply("colab.rows", json!({})).unwrap()[0]["stopAsked"], 1);
        store.apply("colab.remove", json!({"name": "colab-desktop"})).unwrap();
        // Another computer that gets the name is not Rex's: not to stop, and not one Rex "already has".
        add("colab-desktop", json!({}));
        assert!(stop(&rex).unwrap_err().contains("only a computer you asked for"));
        assert_eq!(store.apply("colab.rows", json!({})).unwrap()[0]["stopAsked"], 0);
        store.apply("colab.remove", json!({"name": "colab-desktop"})).unwrap();
        // Until its time is up: the same or a cheaper one without a question, a dearer one with one.
        assert_eq!(ask(&rex, "cpu").unwrap()["status"], "starting");
        let again = wanted();
        assert_eq!(again[0]["machine"], "cpu");
        store.apply("colab.ready", json!({"id": again[0]["id"], "error": "No units."})).unwrap();
        assert_eq!(inbox(&rex).last().unwrap(), "Your computer did not start. No units.");
        assert_eq!(ask(&rex, "a100").unwrap()["status"], "asked");

        // Another agent has its own question, and can be sent to a computer that is on.
        add("colab-desktop-2", json!({}));
        let second = ask(&max, "cpu").unwrap();
        store.apply("prompt.answer", json!({"id": second["id"], "choice": "use"})).unwrap();
        assert!(inbox(&max)[0].contains("--on colab-desktop-2"));
        let third = ask(&max, "l4").unwrap();
        store.apply("prompt.answer", json!({"id": third["id"], "choice": "deny"})).unwrap();
        assert!(inbox(&max)[1].starts_with("The owner did not allow"));
        assert_eq!(wanted(), json!([]));
    }
}
