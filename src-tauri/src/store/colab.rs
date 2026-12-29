//! Colab computers this device started, and which of its agents run on one (controller/colab.rs).
//! No key is stored here: only the name of the device secret its agents sign in with.
use super::*;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS colab_computers(
            name TEXT PRIMARY KEY, use_for TEXT NOT NULL, machine TEXT NOT NULL, idle_minutes INTEGER NOT NULL,
            key_name TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', port INTEGER NOT NULL DEFAULT 0,
            space_id TEXT NOT NULL DEFAULT '', key_for TEXT NOT NULL DEFAULT '',
            started_at INTEGER NOT NULL, active_at INTEGER NOT NULL, saved_at INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS colab_agents(session_id TEXT PRIMARY KEY REFERENCES sessions(id), computer TEXT NOT NULL);",
    )?;
    // When its time is up, 0 for no limit.
    super::night::add_column(db, "colab_computers", "ends_at", "INTEGER NOT NULL DEFAULT 0")?;
    // Who used its screen last, and when: one agent at a time has the mouse.
    super::night::add_column(db, "colab_computers", "screen_by", "TEXT NOT NULL DEFAULT ''")?;
    super::night::add_column(db, "colab_computers", "screen_at", "INTEGER NOT NULL DEFAULT 0")
}

/// An agent keeps the screen this long after it last touched it.
const SCREEN_HELD_MS: i64 = 2 * 60_000;

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("colab.")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "colab.rows" => {
            let mut rows = query(
                db,
                "SELECT name,use_for AS \"use\",machine,idle_minutes AS idleMinutes,key_name AS keyName,space_id AS spaceId,model,port,
                    started_at AS startedAt,active_at AS activeAt,saved_at AS savedAt,ends_at AS endsAt FROM colab_computers",
                "ORDER BY started_at,name",
                [],
            )?;
            for row in &mut rows {
                row["agents"] = json!(query(
                    db,
                    "SELECT s.id,s.name FROM colab_agents c JOIN sessions s ON s.id=c.session_id",
                    "WHERE c.computer=?1 AND s.id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY s.name",
                    [text(row, "name")],
                )?);
            }
            Ok(json!(rows))
        }
        // The computers this agent, which runs on this device, may use: those started for that, in
        // its own Space (or in none).
        "colab.mine" => {
            let rows = query(
                db,
                "SELECT name,machine,started_at AS startedAt,ends_at AS endsAt FROM colab_computers",
                "WHERE use_for='desk' AND (space_id='' OR EXISTS(SELECT 1 FROM local_spaces l JOIN sessions s ON s.workspace_id=l.workspace_id
                    WHERE l.space_id=colab_computers.space_id AND s.id=?1)) ORDER BY started_at,name",
                [required(p, "sessionId", 160)?],
            )?;
            Ok(json!(rows))
        }
        // Takes the screen for this agent, unless another one is using it.
        "colab.screen" => {
            let (name, id, at) = (required(p, "name", 60)?, required(p, "sessionId", 160)?, p["at"].as_i64().unwrap_or_else(now));
            let taken = db.execute(
                "UPDATE colab_computers SET screen_by=?2,screen_at=?3 WHERE name=?1 AND (screen_by IN ('',?2) OR screen_at<=?3-?4)",
                params![name, id, at, SCREEN_HELD_MS],
            )?;
            if taken == 0 {
                let who: Option<String> = db.query_row("SELECT s.name FROM colab_computers c JOIN sessions s ON s.id=c.screen_by WHERE c.name=?1", [&name], |r| r.get(0)).optional()?;
                return Err(format!("{} is using the screen of {name}. Try again in two minutes; commands with run still work.", who.unwrap_or_else(|| "Another agent".into())).into());
            }
            Ok(json!(true))
        }
        "colab.add" => {
            // A used port is kept with the name, so an agent's saved server address works next time.
            let (at, limit) = (now(), p["limitMinutes"].as_i64().unwrap_or(0));
            db.execute(
                "INSERT INTO colab_computers(name,use_for,machine,idle_minutes,key_name,model,port,started_at,active_at,space_id,ends_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?8,?9,?10)",
                params![required(p, "name", 60)?, required(p, "use", 10)?, required(p, "machine", 10)?, p["idleMinutes"].as_i64().unwrap_or(30),
                    text(p, "keyName"), text(p, "model"), p["port"].as_i64().unwrap_or(0), at, text(p, "spaceId"),
                    if limit > 0 { at + limit * 60_000 } else { 0 }],
            )?;
            Ok(json!(true))
        }
        // The provider its key is for: the first agent's, when the key's name does not say.
        "colab.key-for" => {
            let name = required(p, "name", 60)?;
            db.execute("UPDATE colab_computers SET key_for=?2 WHERE name=?1 AND key_for=''", params![name, required(p, "provider", 40)?])?;
            Ok(json!(db.query_row("SELECT key_for FROM colab_computers WHERE name=?1", [name], |r| r.get::<_, String>(0))?))
        }
        "colab.touch" => {
            let column = if p["what"] == "saved" { "saved_at" } else { "active_at" };
            db.execute(&format!("UPDATE colab_computers SET {column}=max({column},?2) WHERE name=?1"), params![required(p, "name", 60)?, p["at"].as_i64().unwrap_or_else(now)])?;
            Ok(json!(true))
        }
        "colab.remove" => {
            // Its agents stay where the owner put them: they start again when that computer does.
            db.execute("DELETE FROM colab_computers WHERE name=?1", [required(p, "name", 60)?])?;
            Ok(json!(true))
        }
        "colab.place" => {
            let id = required(p, "sessionId", 160)?;
            let computer = text(p, "computer");
            if computer.is_empty() {
                db.execute("DELETE FROM colab_agents WHERE session_id=?1", [id])?;
            } else {
                let known: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM colab_computers WHERE name=?1 AND use_for='agents')", [computer], |r| r.get(0))?;
                if !known {
                    return Err("Start that Colab computer first.".into());
                }
                db.execute("INSERT INTO colab_agents(session_id,computer) VALUES(?1,?2) ON CONFLICT(session_id) DO UPDATE SET computer=excluded.computer", [id, computer])?;
            }
            Ok(json!({"computer": computer}))
        }
        _ => Err("Unknown Colab action.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_agent_is_placed_only_on_a_known_computer_and_stays_placed() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&tmp.path().join("t.db")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "W", "path": tmp.path()})).unwrap()["id"].clone();
        let rex = store.apply("session.create", json!({"workspaceId": ws, "name": "Rex", "provider": "Claude", "mode": "linked", "locator": "t"})).unwrap()["id"].clone();
        let place = |c: &str| store.apply("colab.place", json!({"sessionId": rex, "computer": c}));
        assert!(place("colab-agents").is_err());
        store.apply("colab.add", json!({"name": "colab-agents", "use": "agents", "machine": "cpu", "idleMinutes": 30, "limitMinutes": 60, "keyName": "K"})).unwrap();
        store.apply("colab.add", json!({"name": "colab-model", "use": "model", "machine": "t4", "model": "m", "port": 4000})).unwrap();
        assert!(place("colab-model").is_err(), "a model computer runs no agents");
        place("colab-agents").unwrap();
        let get = || store.apply("session.get", json!({"sessionId": rex})).unwrap()["computer"].clone();
        assert_eq!(get(), "colab-agents");
        assert_eq!(store.apply("colab.rows", json!({})).unwrap()[0]["agents"][0]["name"], "Rex");
        let rows = store.apply("colab.rows", json!({})).unwrap();
        assert_eq!(rows[0]["endsAt"].as_i64().unwrap() - rows[0]["startedAt"].as_i64().unwrap(), 60 * 60_000);
        assert_eq!(rows[1]["endsAt"], 0, "no limit was chosen");
        for asked in ["Claude", "Codex"] {
            assert_eq!(store.apply("colab.key-for", json!({"name": "colab-agents", "provider": asked})).unwrap(), "Claude");
        }
        // Agents on this device use the ones started for that, in their own Space; one has the mouse.
        let max = store.apply("session.create", json!({"workspaceId": ws, "name": "Max", "provider": "Codex", "mode": "linked", "locator": "u"})).unwrap()["id"].clone();
        for (name, space) in [("colab-desktop", ""), ("colab-desktop-2", "another-space")] {
            store.apply("colab.add", json!({"name": name, "use": "desk", "machine": "cpu", "spaceId": space})).unwrap();
        }
        assert!(place("colab-desktop").is_err(), "an agent's keys never go where the desktop is");
        let mine = store.apply("colab.mine", json!({"sessionId": rex})).unwrap();
        assert_eq!((mine.as_array().unwrap().len(), &mine[0]["name"]), (1, &json!("colab-desktop")));
        let screen = |who: &Value, at: i64| store.apply("colab.screen", json!({"name": "colab-desktop", "sessionId": who, "at": at}));
        screen(&rex, 1_000).unwrap();
        assert!(screen(&max, 2_000).unwrap_err().starts_with("Rex is using the screen"));
        screen(&rex, 50_000).unwrap();
        assert!(screen(&max, 50_000 + SCREEN_HELD_MS - 1).is_err());
        screen(&max, 50_000 + SCREEN_HELD_MS).unwrap();
        store.apply("colab.remove", json!({"name": "colab-agents"})).unwrap();
        assert_eq!(get(), "colab-agents", "it does not start on this Mac by surprise");
        place("").unwrap();
        assert!(get().is_null());
    }
}
