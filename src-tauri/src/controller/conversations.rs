//! Which conversation of its CLI a terminal agent starts in (store/conversations.rs). After Century
//! was closed and opened again the agent continues its own, so work it had promised is not lost;
//! when that is not possible, a new one starts with the summary "Restart with summary" also uses.
use super::Controller;
use crate::agent_launch::Prepared;
use serde_json::json;
use std::path::Path;

/// Claude Code asks "Resume from summary?" for a long, old conversation. Nobody is there to answer.
const NO_QUESTION: [(&str, &str); 2] =
    [("CLAUDE_CODE_RESUME_THRESHOLD_MINUTES", "100000000"), ("CLAUDE_CODE_RESUME_TOKEN_THRESHOLD", "1000000000")];

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Start {
    /// An empty conversation.
    New,
    /// Century was closed and opened again. `resume`: continue its conversation if possible.
    Again { resume: bool },
}

impl Controller {
    /// How an agent starts when the owner opens it. One that ran when Century closed, and has not
    /// been up since, continues: the owner may click before its turn in the automatic start, or
    /// after that gave up. Ended by the owner, it starts empty.
    pub(super) fn start_for(&self, id: &str) -> Start {
        let seen = self.started.lock().unwrap_or_else(|e| e.into_inner()).contains(id);
        let was_on = |a: serde_json::Value| a["running"] == true || a["reason"].as_str().is_some_and(|r| !r.is_empty());
        if !seen && self.store.apply("agent.autostart.get", json!({"sessionId": id})).is_ok_and(was_on) {
            Start::Again { resume: true }
        } else {
            Start::New
        }
    }

    pub(super) fn conversation(&self, id: &str) -> String {
        let had = self.store.apply("conversation.get", json!({"sessionId": id})).unwrap_or_default();
        had["id"].as_str().unwrap_or("").to_owned()
    }

    /// A start failed: the conversation it had stays the one to continue, and no summary waits.
    pub(super) fn keep_conversation(&self, id: &str, had: &str) {
        if self.terminals.is_live(&format!("session:{id}")) {
            return;
        }
        if !had.is_empty() {
            let _ = self.store.apply("conversation.start", json!({"sessionId": id, "id": had}));
        }
        let _ = self.store.apply("context.handoff.read", json!({"sessionId": id}));
    }

    pub(super) fn with_conversation(&self, id: &str, exe: &Path, start: Start, profile: Option<Prepared>) -> Result<Option<Prepared>, String> {
        if self.terminals.is_live(&format!("session:{id}")) {
            return Ok(profile); // It is running: nothing is started twice.
        }
        let mut p = profile.unwrap_or_default();
        if let Start::Again { resume } = start {
            let session = self.store.apply("session.get", json!({"sessionId": id}))?;
            // A full conversation would only stop again.
            let full = self.store.apply("context.get", json!({"sessionId": id})).is_ok_and(|c| c["state"] == "full");
            let had = self.conversation(id);
            if resume && !full && !had.is_empty() {
                p.resume = Some(had);
                if session["provider"] == "Claude" {
                    p.env.extend(NO_QUESTION.map(|(k, v)| (k.to_owned(), v.to_owned())));
                }
            } else {
                p.reopened = true;
                // Without a summary it still starts, and reads its inbox and cards.
                let saved = self
                    .store
                    .apply("context.summary", json!({"sessionId": id}))
                    .and_then(|s| self.store.apply("context.handoff.set", json!({"sessionId": id, "body": s["body"]})));
                if let Err(error) = saved {
                    eprintln!("Summary for a reopened agent: {error}");
                }
                if full {
                    // The new conversation is not full: its chip, reading and next start say so.
                    let _ = self.store.apply("context.state", json!({"sessionId": id, "state": "restarted"}));
                }
            }
        }
        // Back on an agy CLI account: its conversation goes on, whatever happened on the other one.
        // Not when the owner asked for a new one with a summary.
        if start == Start::New && !p.handoff {
            let had = self.store.apply("conversation.get", json!({"sessionId": id}))?;
            if had["moved"] == true && had["id"].as_str().is_some_and(|c| !c.is_empty()) {
                p.resume = had["id"].as_str().map(str::to_owned);
                p.returned = true;
            }
        }
        // A .cmd shim gets no arguments (native_console.rs), so no ID either.
        let pi = exe.file_stem().is_some_and(|n| n.eq_ignore_ascii_case("pi")) && crate::native_console::supports_kickoff(exe);
        if pi && p.resume.is_none() && crate::native_console::lists_flag(exe, "--session-id") {
            p.conversation = Some(uuid::Uuid::new_v4().to_string());
        }
        self.store.apply("conversation.start", json!({"sessionId": id, "id": p.resume.as_ref().or(p.conversation.as_ref())}))?;
        Ok(Some(p))
    }
}
