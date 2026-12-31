//! Turn-taking in group channels (store/turns.rs). KJ's real use: an unaddressed post woke
//! every agent in #general; two agents both worked and both sent him a choice card.
use super::*;
use crate::store::turns::{pick, score, thread_states, Card, Pick, Post, LEASE_MS};

#[test]
fn quoted_comments_keep_asks_open_and_follow_the_owner() {
    let r = room();
    let root = r.say("@Loki review");
    let spec = json!({"questions":[{"question":"Choose","header":"Language","options":["Thai","English"]}]});
    let ask = r.store.apply("prompt.open", json!({"sessionId":r.loki,"source":"ask","spec":spec,
        "taskId":r.task,"replyTo":root["id"]})).unwrap();
    let post = json!({"taskId":r.task,"quoteOf":ask["messageId"],"body":"@Wings please wait"});
    assert!(r.store.apply("message.post", post.clone()).is_err());
    r.store.test_execute("INSERT INTO quote_support SELECT task_id,session_id FROM team_links", &[]);
    let saved = r.store.apply("message.post", post.clone()).unwrap();
    let loc = json!({"version":1,"kind":"diff","path":"ui/views.js","side":"old",
        "startLine":737,"endLine":739,"commit":"a".repeat(40),"contentHash":"b".repeat(64)});
    let mut anchored = post.clone();
    anchored["anchor"] = loc.clone();
    assert!(r.store.apply("message.post", anchored.clone()).is_err());
    r.store.test_execute("INSERT INTO anchor_support SELECT task_id,session_id FROM team_links", &[]);
    for (k,v) in [("path",json!("../secret")), ("path",json!("D:/secret")), ("startLine",json!(0)),
                  ("endLine",json!(900)), ("side",json!("both")), ("commit",Value::Null), ("kind",json!("other"))] {
        let mut bad = anchored.clone();
        bad["anchor"][k] = v;
        assert!(r.store.apply("message.post", bad).is_err(),"{k}");
    }
    let region = json!({"version":1,"kind":"image","path":"img.png","x":0.1,"y":0,"w":0.9,"h":1,"contentHash":"c".repeat(64)});
    for (k,v) in [("x",json!(-1)), ("y",json!(1)), ("w",json!(0)), ("h",json!(2)), ("attachmentId",json!(new_id()))] {
        let mut bad = anchored.clone();
        bad["anchor"] = region.clone();
        bad["anchor"][k] = v;
        assert!(r.store.apply("message.post", bad).is_err(),"{k}");
    }
    let marked = r.store.apply("message.post", anchored.clone()).unwrap();
    assert_eq!(marked["anchor"],loc);
    let file = new_id();
    let excerpt_post = new_id();
    r.store.team("attachment-save", &json!({"taskId":r.task,"id":file,"name":"lines.txt","mime":"text/plain","size":10,"excerpt":true,"excerptPost":excerpt_post})).unwrap();
    let mut private = json!({"taskId":r.task,"kind":"note","quoteOf":new_id(),"excerptId":file,"anchor":loc,"body":"A comment"});
    assert!(r.store.apply("message.post",private.clone()).is_err(), "receipt belongs to a different parent");
    private["quoteOf"] = json!(excerpt_post);
    let before = r.thread().len();
    private["anchor"]["path"] = json!("../bad");
    assert!(r.store.apply("message.post",private.clone()).is_err());
    assert_eq!(before,r.thread().len());
    private["anchor"] = loc.clone();
    let posted = r.store.apply("message.post",private.clone()).unwrap();
    private["body"] = json!("Edited after a lost response");
    assert_eq!(posted["id"],r.store.apply("message.post",private.clone()).unwrap()["id"]);
    private["quoteOf"] = json!(new_id());
    assert!(r.store.apply("message.post",private).is_err(),"a posted excerpt cannot be reused");
    assert_eq!(before+2,r.thread().len());
    assert!(marked["replyTo"].is_null());
    assert!(r.thread().iter().any(|m| m["id"] == marked["id"] && m["anchor"] == loc));
    anchored["quoteOf"] = Value::Null;
    assert!(r.store.apply("message.post",anchored).is_err());
    assert_eq!(saved["recipientId"], r.loki);
    assert_eq!(saved["kind"], "note");
    assert!(saved["replyTo"].is_null());
    assert!(!inbox_ids(&r.store, &r.wings).contains(&field(&saved,"id").to_owned()));
    let nested = r.store.apply("message.post", json!({"taskId":r.task,"quoteOf":saved["id"],"body":"More"})).unwrap();
    assert_eq!(nested["recipientId"], r.loki);
    assert!(r.thread().iter().any(|m| m["id"] == nested["id"] && m["quoteOf"] == saved["id"]));
    for (key, value) in [("replyTo",root["id"].clone()), ("taskId",json!("wrong")), ("kind",json!("reply")),
                         ("recipientId", json!(r.wings)), ("quoteOf",json!("missing"))] {
        let mut bad = post.clone();
        bad[key] = value;
        assert!(r.store.apply("message.post",bad).is_err(), "{key}");
    }
    // A later agent post must not retroactively count an earlier comment as an answer.
    r.agent(&r.loki, json!({"body":"Waiting for your choice","kind":"note"}));
    let state = r.store.apply("prompt.poll", json!({"id":ask["id"]})).unwrap();
    assert_eq!(state["status"],"pending");
}

#[test]
fn paged_excerpt_does_not_answer_an_ask_or_input_before_its_quote_arrives() {
    let r = room();
    let root = r.say("@Loki review");
    let spec = json!({"questions":[{"question":"Choose","header":"Language","options":["Thai","English"]}]});
    let ask = r.store.apply("prompt.open", json!({"sessionId":r.loki,"source":"ask","spec":spec,
        "taskId":r.task,"replyTo":root["id"]})).unwrap();
    let input = r.store.apply("input.create",json!({"taskId":r.task,"sessionId":r.loki,
        "target":"you","label":"Which logo?"})).unwrap();
    let part = new_id();
    let sync = |messages: Value, more: bool| {
        r.store.team("team-import",&json!({"taskId":r.task,"sessionId":r.loki,"page":{
            "taskId":"room-g","more":more,"acked":[],"quoteOf":1,"anchorVersion":1,
            "members":[{"id":r.loki,"name":"Loki","provider":"Codex","device":"PC","status":"ready","platform":"win32","online":1},
                {"id":r.wings,"name":"Wings","provider":"Codex","device":"PC","status":"ready","platform":"win32","online":1},
                {"id":"22222222-2222-4222-8222-222222222222","name":"Remote","provider":"Codex","device":"Mac","status":"ready","platform":"darwin","online":1}],
            "messages":messages}})).unwrap();
    };
    let check = || {
        assert_eq!(r.store.apply("prompt.poll",json!({"id":ask["id"]})).unwrap()["status"],"pending");
        assert_eq!(r.store.test_execute("UPDATE project_inputs SET answer_id=answer_id WHERE id=?1 AND answer_id IS NULL",
            &[field(&input,"id")]),1);
    };
    let mut page: Vec<Value> = (1..12).map(|seq| json!({"seq":seq,"id":new_id(),"taskId":"room-g",
        "sessionId":"22222222-2222-4222-8222-222222222222","author":"Remote","kind":"note","body":"Progress"})).collect();
    page.push(json!({"seq":12,"id":part,"taskId":"room-g","author":"You · Mac","kind":"note","body":"",
        "quotePart":true,"attachments":[{"id":new_id(),"kind":"file","name":"lines.txt","size":8,"mime":"text/plain"}]}));
    sync(json!(page),true);
    assert_eq!(r.thread().last().unwrap()["quotePart"], true);
    r.agent(&r.loki,json!({"kind":"note","body":"Still waiting"}));
    check();
    sync(json!([{"seq":13,"id":new_id(),"taskId":"room-g","author":"You · Mac","quoteOf":part,"kind":"note",
        "body":"Check the line","anchor":{"version":1,"kind":"code","path":"a.rs","startLine":1,"endLine":1,"contentHash":"b".repeat(64)}}]),false);
    check();
}

fn inbox_ids(store: &Store, session: &str) -> Vec<String> {
    store
        .apply("session.inbox", json!({"sessionId": session, "after": 0}))
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .map(|m| field(m, "id").to_owned())
        .collect()
}

struct Room {
    _dir: TempDir,
    store: Store,
    task: String,
    loki: String,
    wings: String,
}

/// #general of Space MIB on this device with Loki and Wings, both on call.
fn room() -> Room {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "MIB");
    let loki = managed(&store, &ws, "Loki")["id"].as_str().unwrap().to_owned();
    let wings = managed(&store, &ws, "Wings")["id"].as_str().unwrap().to_owned();
    let task = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "#general · MIB", "participantIds": [loki, wings]}))
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    store.test_execute("INSERT INTO local_space_channels VALUES('mib','general',?1,'room-g','chat')", &[&task]);
    store.test_execute("UPDATE sessions SET status='ready'", &[]);
    for agent in [&loki, &wings] {
        store.test_execute("INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
            VALUES(?1,?2,'room-g','/tmp/invite.json',0,0)", &[&task, agent]);
    }
    Room { _dir: dir, store, task, loki, wings }
}

impl Room {
    fn say(&self, body: &str) -> Value {
        self.store.apply("message.post", json!({"taskId": self.task, "kind": "note", "body": body})).unwrap()
    }
    fn follow_up(&self, root: &Value, body: &str) -> Value {
        self.store.apply("message.post", json!({"replyTo": root["id"], "body": body})).unwrap()
    }
    fn agent(&self, who: &str, p: Value) -> Value {
        let mut p = p;
        p["sessionId"] = json!(who);
        if p["replyTo"].is_null() {
            p["taskId"] = json!(self.task);
        }
        self.store.apply("message.post", p).unwrap()
    }
    fn mode(&self, mode: &str, extra: Value) {
        let mut p = json!({"taskId": self.task, "mode": mode});
        for (k, v) in extra.as_object().unwrap() {
            p[k] = v.clone();
        }
        self.store.apply("turn.settings.set", p).unwrap();
    }
    fn gets(&self, who: &str, post: &Value) -> bool {
        inbox_ids(&self.store, who).contains(&field(post, "id").to_owned())
    }
    fn thread(&self) -> Vec<Value> {
        self.store.apply("task.thread", json!({"taskId": self.task})).unwrap().as_array().unwrap().clone()
    }
    fn row(&self, post: &Value) -> Value {
        self.thread().into_iter().find(|m| m["id"] == post["id"]).unwrap()
    }
    fn profile(&self, who: &str, role: &str) {
        self.store.apply("agent.profile.set", json!({"sessionId": who, "role": role})).unwrap();
    }
}

#[test]
fn a_space_channel_is_routed_by_default_and_a_plain_card_keeps_the_old_rules() {
    let r = room();
    assert_eq!(r.store.apply("turn.settings.get", json!({"taskId": r.task})).unwrap()["mode"], "routed");
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Plain");
    let a = managed(&store, &ws, "A");
    let b = managed(&store, &ws, "B");
    let card = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Card", "participantIds": [a["id"], b["id"]]})).unwrap();
    assert_eq!(store.apply("turn.settings.get", json!({"taskId": card["id"]})).unwrap()["mode"], "legacy");
    let post = store.apply("message.post", json!({"taskId": card["id"], "kind": "question", "body": "Status?"})).unwrap();
    assert!(post["route"].is_null(), "no routing line on a plain card");
    assert!(inbox_ids(&store, field(&a, "id")).contains(&field(&post, "id").to_owned()));
    assert!(inbox_ids(&store, field(&b, "id")).contains(&field(&post, "id").to_owned()));
}

#[test]
fn an_unaddressed_post_with_two_agents_and_no_fit_wakes_nobody_and_asks_who() {
    let r = room();
    let post = r.say("Can someone take a look at this?");
    assert_eq!(post["route"]["by"], "ask");
    assert_eq!(post["kind"], "question", "a turn an agent can answer in the thread");
    assert!(!post["body"].as_str().unwrap().contains("century-route"), "people never see the line");
    assert!(!r.gets(&r.loki, &post) && !r.gets(&r.wings, &post), "never two, not even one");
    // The chip: Wings takes it.
    let choice = r.store.apply("turn.assign", json!({"taskId": r.task, "messageId": post["id"], "to": [r.wings]})).unwrap();
    assert_eq!(choice["turnMarker"]["id"], post["id"]);
    assert!(r.gets(&r.wings, &post));
    assert!(!r.gets(&r.loki, &post));
    assert!(!r.gets(&r.loki, &choice) && !r.gets(&r.wings, &choice), "the choice itself wakes no one");
    let turn = &r.row(&post)["turn"];
    assert_eq!(turn["owner"], r.wings.as_str());
    assert_eq!(turn["picked"], json!([r.wings]));
    assert_eq!(turn["handling"], true, "Wings is handling this");
    // "Everyone" on another post: both.
    let other = r.say("Anyone around?");
    r.store.apply("turn.assign", json!({"taskId": r.task, "messageId": other["id"], "everyone": true})).unwrap();
    assert!(r.gets(&r.loki, &other) && r.gets(&r.wings, &other));
    assert!(r.store.apply("turn.assign", json!({"taskId": r.task, "messageId": other["id"], "to": ["stranger"]})).is_err());
}

#[test]
fn the_only_agent_on_call_takes_it() {
    let r = room();
    r.store.test_execute("UPDATE sessions SET status='offline' WHERE id=?1", &[&r.loki]);
    let post = r.say("Can someone take a look at this?");
    assert_eq!(post["route"], json!({"v": 1, "to": [r.wings], "by": "single"}));
    assert!(r.gets(&r.wings, &post) && !r.gets(&r.loki, &post));
}

#[test]
fn a_post_that_clearly_fits_a_role_goes_to_that_agent_only() {
    let r = room();
    r.profile(&r.loki, "Docs writer");
    r.profile(&r.wings, "Backend tests");
    let docs = r.say("Please write the README docs for the release");
    assert_eq!(docs["route"]["to"], json!([r.loki]));
    assert_eq!(docs["route"]["by"], "rule");
    assert!(r.gets(&r.loki, &docs) && !r.gets(&r.wings, &docs));
    let tests = r.say("the backend tests fail on main");
    assert_eq!(tests["route"]["to"], json!([r.wings]));
    // A remote agent's card comes from the Space detail the UI passes along.
    let cards = json!([{"id": r.wings, "role": "Designer", "persona": "Figma, icons and layout"}]);
    r.profile(&r.wings, "");
    let icons = r.store.apply("message.post", json!({"taskId": r.task, "body": "new icons for the layout, a designer job", "agentCards": cards})).unwrap();
    assert_eq!(icons["route"]["to"], json!([r.wings]));
}

#[test]
fn a_mention_still_wins() {
    let r = room();
    let post = r.say("@Loki please check");
    assert!(post["route"].is_null());
    assert!(r.gets(&r.loki, &post) && !r.gets(&r.wings, &post));
    let all = r.say("@everyone standup");
    assert!(r.gets(&r.loki, &all) && r.gets(&r.wings, &all));
}

#[test]
fn the_thread_owner_gets_the_follow_ups_and_can_be_changed() {
    let r = room();
    r.profile(&r.loki, "Docs writer");
    let root = r.say("write the docs please");
    r.agent(&r.loki, json!({"replyTo": root["id"], "body": "On it."}));
    let more = r.follow_up(&root, "Also add a Thai section.");
    assert_eq!(more["route"], json!({"v": 1, "to": [r.loki], "by": "owner"}));
    assert!(r.gets(&r.loki, &more) && !r.gets(&r.wings, &more));
    // An @mention in the thread still wins.
    let ask = r.follow_up(&root, "@Wings can you review it?");
    assert!(r.gets(&r.wings, &ask) && !r.gets(&r.loki, &ask));
    // Owner: Loki ▾ → Wings.
    r.store.apply("turn.owner", json!({"taskId": r.task, "messageId": root["id"], "sessionId": r.wings})).unwrap();
    assert!(r.gets(&r.wings, &root), "the new owner gets the thread's question");
    assert_eq!(r.row(&root)["turn"]["owner"], r.wings.as_str());
    let next = r.follow_up(&root, "Ship it.");
    assert!(r.gets(&r.wings, &next) && !r.gets(&r.loki, &next));
}

#[test]
fn a_thread_of_an_agent_on_hold_goes_to_the_one_that_took_over() {
    let r = room();
    r.profile(&r.loki, "Docs writer");
    let root = r.say("write the docs please");
    r.agent(&r.loki, json!({"replyTo": root["id"], "body": "On it."}));
    r.store.test_execute("INSERT INTO agent_swaps(id,from_id,to_id,cards,created_at) VALUES('s',?1,?2,'[]',0)", &[&r.loki, &r.wings]);
    let more = r.follow_up(&root, "Also add a Thai section.");
    assert_eq!(more["route"]["to"], json!([r.wings]));
    assert!(r.gets(&r.wings, &more) && !r.gets(&r.loki, &more));
    let all = r.say("@everyone standup");
    assert!(r.gets(&r.wings, &all) && !r.gets(&r.loki, &all));
    // Named by the owner, it still reaches its inbox.
    let named = r.say("@Loki read this when you are back");
    assert!(r.gets(&r.loki, &named));
    r.store.test_execute("UPDATE agent_swaps SET returned_at=1 WHERE id=?1", &["s"]);
    let back = r.follow_up(&root, "Ship it.");
    assert_eq!(back["route"]["to"], json!([r.loki]));
}

#[test]
fn open_floor_reaches_everyone_the_first_reply_owns_and_others_are_held() {
    let r = room();
    r.mode("open", json!({}));
    let root = r.say("Who can fix the build?");
    assert!(r.gets(&r.loki, &root) && r.gets(&r.wings, &root));
    let first = r.agent(&r.wings, json!({"replyTo": root["id"], "body": "Taking it."}));
    let late = r.agent(&r.loki, json!({"replyTo": root["id"], "body": "I can too."}));
    let rows = r.thread();
    let turn = &rows.iter().find(|m| m["id"] == root["id"]).unwrap()["turn"];
    assert_eq!(turn["owner"], r.wings.as_str());
    assert_eq!(turn["held"], json!([late["id"]]));
    assert!(rows.iter().find(|m| m["id"] == late["id"]).unwrap()["held"] == true);
    assert!(rows.iter().find(|m| m["id"] == first["id"]).unwrap()["held"].is_null());
    // During the lease the follow-up goes to the holder; after it, to everyone again.
    let during = r.follow_up(&root, "Use the release branch.");
    assert!(r.gets(&r.wings, &during) && !r.gets(&r.loki, &during));
    r.store.test_execute("UPDATE messages SET created_at=created_at-?1 WHERE task_id=?2", &[&(LEASE_MS + 1000).to_string(), &r.task]);
    let after = r.follow_up(&root, "Anyone still on this?");
    assert!(r.gets(&r.wings, &after) && r.gets(&r.loki, &after));
}

#[test]
fn mentions_only_wakes_nobody_for_an_unaddressed_post() {
    let r = room();
    r.mode("mentions", json!({}));
    let post = r.say("Thoughts on the plan?");
    assert_eq!(post["route"]["by"], "mentions");
    assert!(!r.gets(&r.loki, &post) && !r.gets(&r.wings, &post));
    let named = r.say("@Wings thoughts?");
    assert!(r.gets(&r.wings, &named) && !r.gets(&r.loki, &named));
}

#[test]
fn a_pipeline_hands_each_result_to_the_next_agent() {
    let r = room();
    assert!(r.store.apply("turn.settings.set", json!({"taskId": r.task, "mode": "pipeline"})).is_err(), "needs a first step");
    r.mode("pipeline", json!({"pipeline": [r.loki, r.wings]}));
    let post = r.say("Plan and build the export button");
    assert_eq!(post["route"], json!({"v": 1, "to": [r.loki], "by": "pipeline", "hop": 0}));
    assert!(r.gets(&r.loki, &post) && !r.gets(&r.wings, &post));
    let plan = r.agent(&r.loki, json!({"kind": "result", "body": "Plan: one button, one test."}));
    assert_eq!(plan["route"]["to"], json!([r.wings]));
    assert!(r.gets(&r.wings, &plan));
    let built = r.agent(&r.wings, json!({"kind": "result", "body": "Built."}));
    assert!(built["route"].is_null(), "the last step hands to no one");
    assert!(!r.gets(&r.loki, &built));
    let note = r.agent(&r.loki, json!({"kind": "note", "body": "fyi"}));
    assert!(!r.gets(&r.wings, &note), "only a result moves the pipeline");
}

#[test]
fn agent_handoffs_stop_after_the_hop_limit() {
    let r = room();
    r.mode("routed", json!({"hops": 2}));
    let start = r.say("@Loki ask Wings, then go back and forth");
    assert!(r.gets(&r.loki, &start));
    let one = r.agent(&r.loki, json!({"kind": "question", "body": "@Wings over to you"}));
    assert_eq!(one["route"]["hop"], 1);
    assert!(r.gets(&r.wings, &one));
    let two = r.agent(&r.wings, json!({"kind": "question", "body": "@Loki back to you"}));
    assert_eq!(two["route"]["hop"], 2);
    assert!(r.gets(&r.loki, &two));
    let three = r.agent(&r.loki, json!({"kind": "question", "body": "@Wings again"}));
    assert_eq!(three["route"]["by"], "hops");
    assert_eq!(three["route"]["wanted"], json!([r.wings]));
    assert!(!r.gets(&r.wings, &three), "stopped with a notice");
    // A person's post starts a fresh chain.
    let again = r.say("@Loki one more round");
    assert!(r.gets(&r.loki, &again));
    let four = r.agent(&r.loki, json!({"kind": "question", "body": "@Wings last one"}));
    assert_eq!(four["route"]["hop"], 1);
}

/// The PC side: Wings runs here, Loki on the Mac. The Mac decided each post's route; the PC
/// obeys it, and applies the Mac's chip pick.
#[test]
fn a_synced_post_follows_the_route_its_device_wrote() {
    const LOKI: &str = "22222222-2222-4222-8222-222222222222";
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "MIB");
    let wings = managed(&store, &ws, "Wings");
    let card = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#general · MIB", "participantIds": [wings["id"]]})).unwrap();
    store.test_execute("INSERT INTO local_space_channels VALUES('mib','general',?1,'room-1','chat')", &[field(&card, "id")]);
    store.db.lock().unwrap().execute(
        "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after) VALUES(?1,?2,'room-1','/tmp/invite.json',0,0)",
        params![field(&card, "id"), field(&wings, "id")],
    ).unwrap();
    let ids = ["31111111-1111-4111-8111-111111111111", "32222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333", "34444444-4444-4444-8444-444444444444", "35555555-5555-4555-8555-555555555555"];
    let post = |seq: i64, id: &str, body: String| json!({"id": id, "seq": seq, "taskId": "room-1", "author": "You · Mac",
        "sessionId": null, "recipientId": null, "replyTo": null, "kind": "question", "body": body, "createdAt": seq});
    let route = |to: Value, by: &str| format!("\ncentury-route: {}", json!({"v": 1, "to": to, "by": by}));
    let page = json!({"taskId": "room-1", "more": false, "acked": [],
        "members": [
            {"id": wings["id"], "name": "Wings", "provider": "Codex", "status": "ready", "device": "PC", "platform": "win32", "online": 1},
            {"id": LOKI, "name": "Loki", "provider": "Claude", "status": "ready", "device": "Mac", "platform": "darwin", "online": 1}],
        "messages": [
            post(1, ids[0], format!("write the docs{}", route(json!([LOKI]), "rule"))),
            post(2, ids[1], format!("Anyone?{}", route(json!([]), "ask"))),
            post(3, ids[2], format!("Asked Wings to take this.\ncentury-turn: {}", json!({"v": 1, "id": ids[1], "to": [wings["id"]], "everyone": false}))),
            post(4, ids[3], format!("tests fail{}", route(json!([wings["id"]]), "rule"))),
            // The phone app's reply to an agent's post (android/core/.../Turns.kt).
            post(5, ids[4], format!("> Loki: Done, ask Wings\n\nand the title{}", route(json!([wings["id"]]), "mention"))),
        ]});
    store.team("team-import", &json!({"taskId": card["id"], "sessionId": wings["id"], "page": page})).unwrap();
    assert_eq!(inbox_ids(&store, field(&wings, "id")), vec![ids[1].to_owned(), ids[3].to_owned(), ids[4].to_owned()]);
    let thread = store.apply("task.thread", json!({"taskId": card["id"]})).unwrap();
    let rows = thread.as_array().unwrap();
    assert_eq!(rows[0]["body"], "write the docs");
    assert_eq!(rows[0]["turn"]["owner"], LOKI);
    assert_eq!(rows[1]["turn"]["picked"], json!([wings["id"]]));
    assert_eq!(rows[2]["turnMarker"]["id"], ids[1]);
}

#[test]
fn a_second_agents_question_joins_the_open_card_and_the_same_agent_cannot_ask_twice() {
    let r = room();
    r.mode("open", json!({}));
    let root = r.say("Make the guide; ask me what you need");
    let spec = json!({"questions": [{"question": "Which language?", "header": "Language", "options": ["English", "Thai"]}]});
    let ask = |who: &str| r.store.apply("prompt.open", json!({"sessionId": who, "source": "ask", "spec": spec, "taskId": r.task, "replyTo": root["id"]}));
    let first = ask(&r.loki).unwrap();
    assert!(first["spec"]["joins"].is_null());
    let second = ask(&r.wings).unwrap();
    assert_eq!(second["spec"]["joins"], first["messageId"], "one card: Wings's question is a section of Loki's");
    let again = ask(&r.loki).unwrap_err();
    assert!(again.starts_with("Already asked: card"), "{again}");
    // Both answers still route to each asker.
    r.store.apply("prompt.answer", json!({"id": first["id"], "selected": {"Which language?": ["Thai"]}})).unwrap();
    r.store.apply("prompt.answer", json!({"id": second["id"], "selected": {"Which language?": ["English"]}})).unwrap();
    for (row, who) in [(&first, &r.loki), (&second, &r.wings)] {
        let answered = r.store.apply("prompt.poll", json!({"id": row["id"]})).unwrap();
        assert_eq!(answered["status"], "answered", "{who}");
    }
    // Answered: a new question may open a card again.
    assert!(ask(&r.loki).unwrap()["spec"]["joins"].is_null());
}

#[test]
fn channel_settings_check_their_values_and_take_the_relays_copy() {
    let r = room();
    for bad in [json!({"mode": "chaos"}), json!({"mode": "routed", "hops": 0}), json!({"mode": "pipeline", "pipeline": ["a/b"]})] {
        let mut p = bad.clone();
        p["taskId"] = json!(r.task);
        assert!(r.store.apply("turn.settings.set", p).is_err(), "{bad}");
    }
    let n = r.store.apply("turn.import", json!({"spaceId": "mib", "channels": [
        {"id": "general", "turns": {"mode": "mentions", "pipeline": [], "hops": 4}},
        {"id": "unknown", "turns": {"mode": "open"}},
        {"id": "general-old-relay"}]})).unwrap();
    assert_eq!(n["updated"], 1);
    let s = r.store.apply("turn.settings.get", json!({"taskId": r.task})).unwrap();
    assert_eq!((s["mode"].as_str(), s["hops"].as_i64(), s["shared"].as_bool()), (Some("mentions"), Some(4), Some(true)));
    assert_eq!(r.store.apply("turn.import", json!({"spaceId": "mib", "channels": [{"id": "general", "turns": {"mode": "mentions", "hops": 4}}]})).unwrap()["updated"], 0);
}

#[test]
fn the_router_scores_names_roles_and_words_and_never_guesses_a_tie() {
    let card = |id: &str, name: &str, role: &str, persona: &str| Card {
        id: id.into(), name: name.into(), role: role.into(), persona: persona.into(), on_call: true, ..Default::default()
    };
    let docs = card("d", "Loki", "Docs writer", "Writes guides and READMEs");
    let infra = card("i", "Wings", "Infrastructure", "Deploys, CI pipelines and servers");
    assert!(score("write the README docs", &docs) >= 3);
    assert_eq!(score("hello there", &docs), 0);
    assert!(score("Loki, can you look?", &docs) >= 4, "a plain name counts");
    assert_eq!(pick("write the README docs", &[docs.clone(), infra.clone()]), Pick::One("d".into(), "rule"));
    assert_eq!(pick("the CI deploy pipeline is red on the servers", &[docs.clone(), infra.clone()]), Pick::One("i".into(), "rule"));
    assert_eq!(pick("docs about the deploy pipelines on servers", &[docs.clone(), infra.clone()]), Pick::Ask, "a tie asks");
    assert_eq!(pick("anything", &[docs.clone()]), Pick::One("d".into(), "single"));
    let mut away = infra.clone();
    away.on_call = false;
    assert_eq!(pick("anything", &[docs, away]), Pick::One("d".into(), "single"));
}

#[test]
fn the_lease_holds_other_agents_replies_for_ten_minutes_after_the_owners_last_activity() {
    let p = |id: &str, session: Option<&str>, reply: Option<&str>, at: i64| Post {
        id: id.into(), session: session.map(Into::into), reply_to: reply.map(Into::into), at, route: None, turn: None,
        addressed: vec![], request: false,
    };
    let posts = vec![
        p("root", None, None, 0),
        p("a1", Some("loki"), Some("root"), 1_000),
        p("w1", Some("wings"), Some("root"), 2_000),
        p("w2", Some("wings"), Some("root"), 1_000 + LEASE_MS + 1),
        p("q", None, Some("root"), 1_000 + LEASE_MS + 2),
    ];
    let t = &thread_states(&posts)["root"];
    assert_eq!(t.owner.as_deref(), Some("loki"));
    assert_eq!(t.held, vec!["w1".to_owned()], "w2 came after the lease ran out");
    assert_eq!(t.lease_until, 1_000 + LEASE_MS);
    assert!(t.waiting_on_owner);
    assert!(!t.handling(1_000 + LEASE_MS + 3), "an expired lease is not handling");
}

/// KJ's real thread after #54 (Space Emblem, #general): "@Loki ช่วยเขียน README…" was
/// addressed to Loki, but Wings (woken by the pre-#53 bug) replied first. The owner is Loki;
/// Wings's reply is the one folded, never Loki's answer or Loki's ask card. Derived from the
/// post itself, so the old thread (no routing line) shows it too.
#[test]
fn an_addressed_thread_is_owned_by_its_addressee_even_when_another_agent_replied_first() {
    let r = room();
    let root = r.store.apply("message.post", json!({"taskId": r.task, "kind": "question",
        "body": "@Loki ช่วยเขียน README ก่อนเริ่มขอตัวเลือก"})).unwrap();
    assert!(root["route"].is_null(), "a mentioned post carries no routing line, like the old ones");
    let noise = r.agent(&r.wings, json!({"replyTo": root["id"], "body": "I'll write the README now."}));
    let answer = r.agent(&r.loki, json!({"replyTo": root["id"], "body": "ก่อนเริ่ม ขอเลือกตัวเลือกก่อนครับ"}));
    let spec = json!({"questions": [{"question": "Which language?", "header": "Language", "options": ["English", "Thai", "Both"]}]});
    let card = r.store.apply("prompt.open", json!({"sessionId": r.loki, "source": "ask", "spec": spec, "taskId": r.task, "replyTo": root["id"]})).unwrap();
    // Much later, Wings again: still folded in a thread that named Loki.
    r.store.test_execute("UPDATE messages SET created_at=created_at-?1 WHERE id<>?2", &[&(LEASE_MS * 3).to_string(), field(&noise, "id")]);
    let rows = r.thread();
    let row = |id: &Value| rows.iter().find(|m| m["id"] == *id).unwrap().clone();
    let turn = &row(&root["id"])["turn"];
    assert_eq!(turn["owner"], r.loki.as_str(), "Owner: Loki, not the first replier");
    assert_eq!(turn["held"], json!([noise["id"]]));
    assert_eq!(row(&noise["id"])["held"], true, "Wings also replied");
    assert!(row(&answer["id"])["held"].is_null(), "Loki's answer shows in full");
    assert!(row(&card["messageId"])["held"].is_null(), "the ask card is never folded");
    // An unaddressed thread still belongs to the first agent that replies.
    r.mode("open", json!({}));
    let open = r.say("Who can fix the build?");
    r.agent(&r.wings, json!({"replyTo": open["id"], "body": "Me."}));
    assert_eq!(r.row(&open)["turn"]["owner"], r.wings.as_str());
}

#[test]
fn a_request_card_replying_in_a_held_thread_is_not_folded() {
    let p = |id: &str, session: Option<&str>, reply: Option<&str>, request: bool, addressed: &[&str]| Post {
        id: id.into(), session: session.map(Into::into), reply_to: reply.map(Into::into), at: 0, route: None, turn: None,
        addressed: addressed.iter().map(|x| x.to_string()).collect(), request,
    };
    let posts = vec![
        p("root", None, None, false, &["loki"]),
        p("w", Some("wings"), Some("root"), false, &[]),
        p("wq", Some("wings"), Some("root"), true, &[]),
        p("l", Some("loki"), Some("root"), false, &[]),
    ];
    let t = &thread_states(&posts)["root"];
    assert_eq!(t.owner.as_deref(), Some("loki"));
    assert_eq!(t.held, vec!["w".to_owned()]);
}

/// Two agents of this computer share a channel and the owner answers one of them on the phone. The first
/// import saves who asked; the second must still know the post. An older phone app sent no name.
#[test]
fn an_answer_from_the_phone_reaches_a_channel_with_two_agents_here() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "MIB");
    let (wings, loki) = (managed(&store, &ws, "Wings"), managed(&store, &ws, "Loki"));
    let card = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#general · MIB", "participantIds": [wings["id"], loki["id"]]})).unwrap();
    for a in [&wings, &loki] {
        store.db.lock().unwrap().execute(
            "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after) VALUES(?1,?2,'room-1','/tmp/invite.json',0,0)",
            params![field(&card, "id"), field(a, "id")],
        ).unwrap();
    }
    let ask = |body: &str| store.apply("message.post", json!({"taskId": card["id"], "sessionId": wings["id"], "kind": "question", "body": body})).unwrap();
    let (first, second) = (ask("Which one?"), ask("And the colour?"));
    let answer = |seq: i64, id: &str, to: Value, q: &Value| json!({"id": id, "seq": seq, "taskId": "room-1", "author": "You · Phone", "sessionId": null,
        "recipientId": to, "replyTo": q["id"], "quoteOf": null, "kind": "reply", "body": "The second", "createdAt": seq});
    let ids = ["41111111-1111-4111-8111-111111111111", "42222222-2222-4222-8222-222222222222"];
    let members: Vec<Value> = [&wings, &loki].iter().map(|a| json!({"id": a["id"], "name": a["name"], "provider": "Codex", "status": "ready", "device": "Mac", "platform": "darwin", "online": 1})).collect();
    let page = json!({"taskId": "room-1", "more": false, "acked": [],
        "members": members,
        "messages": [answer(1, ids[0], json!(null), &first), answer(2, ids[1], wings["id"].clone(), &second)]});
    for a in [&wings, &loki] {
        store.team("team-import", &json!({"taskId": card["id"], "sessionId": a["id"], "page": page})).unwrap();
    }
    let got = inbox_ids(&store, field(&wings, "id"));
    assert!(ids.iter().all(|id| got.iter().any(|g| g == id)), "{got:?}");
    assert!(!inbox_ids(&store, field(&loki, "id")).iter().any(|g| ids.contains(&g.as_str())));
}
