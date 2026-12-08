use century_app::store::Store;
use serde_json::{json, Value};
use std::{fs, path::PathBuf};
use tempfile::TempDir;
use uuid::Uuid;

struct Board {
    db: Store,
    project: Value,
    dir: TempDir,
}

impl Board {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let db = Store::open(&dir.path().join("guest.sqlite3")).unwrap();
        let project = db
            .apply(
                "workspace.create",
                json!({"path":dir.path(),"name":"Studio"}),
            )
            .unwrap()["id"]
            .clone();
        Self { db, project, dir }
    }

    fn card(&self, title: &str) -> Value {
        self.db
            .apply(
                "task.create",
                json!({"workspaceId":self.project,"title":title}),
            )
            .unwrap()["id"]
            .clone()
    }

    fn agent(&self, name: &str) -> Value {
        self.db
            .apply(
                "session.create",
                json!({"workspaceId":self.project,"name":name,
            "mode":"linked","provider":"Claude","locator":"Fixture terminal"}),
            )
            .unwrap()["id"]
            .clone()
    }

    fn bind(&self, task: &Value, member: &Value, host: &str, live_after: i64) -> PathBuf {
        let path = self.dir.path().join(format!("{}.json", Uuid::new_v4()));
        let invite = json!({"taskId":host,"title":"Team chat","url":"https://team.example.test:8443",
            "ca":"-----BEGIN CERTIFICATE-----\nVEVTVA==\n-----END CERTIFICATE-----",
            "token":format!("{}{}",Uuid::new_v4().simple(),Uuid::new_v4().simple())});
        fs::write(&path, serde_json::to_vec(&invite).unwrap()).unwrap();
        self.db.team("team-bind",&json!({"taskId":task,"sessionId":member,"hostTask":host,"liveAfter":live_after,"path":path})).unwrap();
        path
    }

    fn import(
        &self,
        task: &Value,
        member: &Value,
        host: &str,
        peers: Vec<Value>,
        messages: Vec<Value>,
    ) {
        self.db
            .team(
                "team-import",
                &json!({"taskId":task,"sessionId":member,"page":{
            "taskId":host,"members":peers,"messages":messages,"acked":[],"more":false}}),
            )
            .unwrap();
    }

    fn outbox(&self, task: &Value, member: &Value) -> Vec<Value> {
        self.db
            .team("team-outbox", &json!({"taskId":task,"sessionId":member}))
            .unwrap()
            .as_array()
            .unwrap()
            .clone()
    }
}

fn roster_member(id: &Value, name: &str) -> Value {
    json!({"id":id,"name":name,"device":"Test Mac","platform":"darwin","provider":"Claude","status":"ready","online":true})
}

#[test]
fn an_existing_pairing_checks_the_room_and_host_before_network_access() {
    let board = Board::new();
    let task = board.card("Book festival");
    let other = board.card("Other project card");
    let local = board.agent("Reviewer");
    let host = Uuid::new_v4().to_string();
    let path = board.bind(&task, &local, &host, 0);
    let invite: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    let check = |card: &Value, remote: &str, invite: &Value| {
        board.db.team(
            "team-check-invite",
            &json!({"taskId":card,"hostTask":remote,"invite":invite}),
        )
    };
    assert!(check(&task, &host, &invite).is_ok());
    assert!(check(&other, &host, &invite).is_err());
    assert!(check(&task, &Uuid::new_v4().to_string(), &invite).is_err());
    let mut replaced = invite.clone();
    replaced["url"] = json!("https://other.example.test:8443");
    assert!(check(&task, &host, &replaced).is_err());
    assert!(check(&task, &host, &invite).is_ok());
}

#[test]
fn first_pairing_pins_the_invitation_used_for_enrollment() {
    let board = Board::new();
    let task = board.card("Book festival");
    let local = board.agent("Designer");
    let host = Uuid::new_v4().to_string();
    let expected =
        json!({"taskId":host,"url":"https://studio.example.test:8443","ca":"initial trust root"});
    let mut replacement = expected.clone();
    replacement["ca"] = json!("replacement trust root");
    let path = board.dir.path().join("invitation.json");
    fs::write(&path, replacement.to_string()).unwrap();
    let args = json!({"taskId":task,"sessionId":local,"hostTask":host,"liveAfter":0,"path":path,"expectedInvite":expected});
    assert!(board.db.team("team-bind", &args).is_err());
    assert_eq!(
        board.db.team("team-bindings", &json!({})).unwrap(),
        json!([])
    );
    fs::write(path, expected.to_string()).unwrap();
    assert!(board.db.team("team-bind", &args).is_ok());
}

#[test]
fn rejoin_shares_missed_questions_as_history_and_delivers_fresh_ones() {
    let board = Board::new();
    let task = board.card("Team Group Chat");
    let actor = board.agent("Designer");
    let remote = json!(Uuid::new_v4().to_string());
    let host = Uuid::new_v4().to_string();
    let invitation = board.bind(&task, &actor, &host, 0);
    board
        .db
        .team(
            "team-revoked",
            &json!({"taskId":task,"sessionId":actor,"path":invitation}),
        )
        .unwrap();
    board.bind(&task, &actor, &host, 50);
    let question = |seq| {
        json!({"id":Uuid::new_v4().to_string(),"seq":seq,"sessionId":remote,
        "recipientId":actor,"kind":"question","author":"Peer","replyTo":null,"body":"Check the card.","createdAt":1000})
    };
    let old = question(49);
    let current = question(51);
    board.import(
        &task,
        &actor,
        &host,
        vec![
            roster_member(&actor, "Designer"),
            roster_member(&remote, "Peer"),
        ],
        vec![old.clone(), current.clone()],
    );
    let thread = board
        .db
        .apply("task.thread", json!({"taskId":task}))
        .unwrap();
    assert!(thread
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["id"] == old["id"]));
    let inbox = board
        .db
        .apply("session.inbox", json!({"sessionId":actor,"after":0}))
        .unwrap();
    assert_eq!(inbox.as_array().unwrap().len(), 1);
    assert_eq!(inbox[0]["id"], current["id"]);
}

#[test]
fn remaining_link_picks_up_an_unacknowledged_owner_post_after_revocation() {
    let board = Board::new();
    let task = board.card("Group");
    let a = board.agent("Designer");
    let b = board.agent("Reviewer");
    let host = Uuid::new_v4().to_string();
    let a_invite = board.bind(&task, &a, &host, 0);
    let b_invite = board.bind(&task, &b, &host, 0);
    let post = board
        .db
        .apply(
            "message.post",
            json!({"taskId":task,"kind":"note","body":"Review the draft."}),
        )
        .unwrap();
    let a_rows = board.outbox(&task, &a);
    let b_rows = board.outbox(&task, &b);
    assert_eq!(a_rows.len() + b_rows.len(), 1);
    let (revoked, active, path) = if a_rows.is_empty() {
        (&b, &a, b_invite)
    } else {
        (&a, &b, a_invite)
    };
    board
        .db
        .team(
            "team-revoked",
            &json!({"taskId":task,"sessionId":revoked,"path":path}),
        )
        .unwrap();
    let pending = board.outbox(&task, active);
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0]["id"], post["id"]);
    let bindings = board.db.team("team-bindings", &json!({})).unwrap();
    assert_eq!(bindings.as_array().unwrap().len(), 1);
    assert_eq!(bindings[0]["sessionId"], *active);
}

#[test]
fn a_peer_on_two_cards_from_one_host_can_leave_one_and_stay_on_the_other() {
    let board = Board::new();
    let one = board.card("Planning");
    let two = board.card("Review");
    let actor = board.agent("Reviewer");
    let peer = json!(Uuid::new_v4().to_string());
    let host_one = Uuid::new_v4().to_string();
    let host_two = Uuid::new_v4().to_string();
    let roster = || {
        vec![
            roster_member(&actor, "Reviewer"),
            roster_member(&peer, "Designer"),
        ]
    };
    for (local, host) in [(&one, &host_one), (&two, &host_two)] {
        board.bind(local, &actor, host, 0);
        board.import(local, &actor, host, roster(), vec![]);
    }
    let contains_peer = |task| {
        board
            .db
            .apply("task.members", json!({"taskId":task}))
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["id"] == peer)
    };
    assert!(contains_peer(&one) && contains_peer(&two));
    board.import(
        &two,
        &actor,
        &host_two,
        vec![roster_member(&actor, "Reviewer")],
        vec![],
    );
    assert!(contains_peer(&one));
    assert!(!contains_peer(&two));
}
