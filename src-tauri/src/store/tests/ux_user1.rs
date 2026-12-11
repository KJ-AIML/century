//! Blind first-time-user test 1 (Mac + Windows PC, 2026-12-11): what the store must do so an
//! @mention of an agent on the other machine gets an answer.
use super::*;

fn status(store: &Store, session: &Value, status: &str) {
    store
        .apply("session.status", json!({"sessionId":session["id"],"runId":session["runId"],"status":status}))
        .unwrap();
}

/// #4: "@PcCodex hi" reached the PC while its Codex run was not running. Restart run must give
/// it that question as a turn; it used to stay in the inbox (or "1 queued") for ever.
#[test]
fn restart_run_delivers_the_questions_that_arrived_while_the_codex_run_was_down() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Home");
    let codex = managed(&store, &ws, "PcCodex");
    status(&store, &codex, "offline");
    let task = store
        .apply("task.create", json!({"workspaceId":ws["id"],"title":"#general","participantIds":[codex["id"]]}))
        .unwrap();
    let asked = store
        .apply("message.post", json!({"taskId":task["id"],"recipientId":codex["id"],"kind":"question","body":"@PcCodex hi"}))
        .unwrap();
    let note = store
        .apply("message.post", json!({"taskId":task["id"],"kind":"note","body":"Just a note for everyone"}))
        .unwrap();
    assert!(store.apply("board.claim", json!({})).unwrap().is_null(), "nothing runs yet");

    let restarted = store.apply("session.restart", json!({"sessionId":codex["id"]})).unwrap();
    assert_eq!(restarted["status"], "starting");
    status(&store, &restarted, "ready");
    let claim = store.apply("board.claim", json!({})).unwrap();
    assert_eq!(claim["messageId"], asked["id"], "the waiting question becomes the first turn");
    assert_eq!(claim["runId"], restarted["runId"]);
    store
        .apply("board.finish", json!({"claimId":claim["claimId"],"messageId":claim["messageId"],
            "sessionId":claim["sessionId"],"runId":claim["runId"],"outcome":"delivered"}))
        .unwrap();
    assert!(store.apply("board.claim", json!({})).unwrap().is_null(), "a note stays in the inbox: {note}");

    // An answered question is not asked again on the next restart.
    store
        .apply("message.post", json!({"taskId":task["id"],"sessionId":codex["id"],"replyTo":asked["id"],"kind":"reply","body":"On it"}))
        .unwrap();
    status(&store, &restarted, "offline");
    let again = store.apply("session.restart", json!({"sessionId":codex["id"]})).unwrap();
    status(&store, &again, "ready");
    assert!(store.apply("board.claim", json!({})).unwrap().is_null());
}

/// #4, the root cause of "1 queued" for ever: a managed session created without starting its
/// run (a Space onboarding) stayed "starting" in the board, so a question to it was queued for a
/// run that never existed. Restart run must take those over too.
#[test]
fn restart_run_takes_over_questions_queued_for_a_run_that_never_started() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Home");
    let codex = managed(&store, &ws, "PcCodex");
    assert_eq!(codex["status"], "starting");
    let task = store
        .apply("task.create", json!({"workspaceId":ws["id"],"title":"#general","participantIds":[codex["id"]]}))
        .unwrap();
    let asked = store
        .apply("message.post", json!({"taskId":task["id"],"recipientId":codex["id"],"kind":"question","body":"@PcCodex hi"}))
        .unwrap();
    let restarted = store.apply("session.restart", json!({"sessionId":codex["id"]})).unwrap();
    status(&store, &restarted, "ready");
    assert_eq!(store.apply("board.claim", json!({})).unwrap()["messageId"], asked["id"]);
}

/// #4: a failed or offline managed run says why on its card (the reason used to be hidden in
/// the Stop dialog or the transcript).
#[test]
fn a_failed_run_carries_its_reason_in_the_snapshot() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Home");
    let codex = managed(&store, &ws, "PcCodex");
    store
        .apply("log.add", json!({"sessionId":codex["id"],"runId":codex["runId"],"role":"system",
            "body":"Codex did not finish opening the thread within 45 seconds."}))
        .unwrap();
    status(&store, &codex, "failed");
    let row = store.apply("session.get", json!({"sessionId":codex["id"]})).unwrap();
    assert_eq!(row["statusReason"], "Codex did not finish opening the thread within 45 seconds.");
    let ready = managed(&store, &ws, "Other");
    status(&store, &ready, "ready");
    assert!(store.apply("session.get", json!({"sessionId":ready["id"]})).unwrap()["statusReason"].is_null());
}
