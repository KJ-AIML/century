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
    /// The owner started it, or a restart that wants an empty conversation.
    New,
    /// Century was closed and opened again. `resume`: continue its conversation if possible.
    Again { resume: bool },
}

impl Controller {
    pub(super) fn with_conversation(&self, id: &str, exe: &Path, start: Start, profile: Option<Prepared>) -> Result<Option<Prepared>, String> {
        if self.terminals.is_live(&format!("session:{id}")) {
            return Ok(profile); // It is running: nothing is started twice.
        }
        let mut p = profile.unwrap_or_default();
        if let Start::Again { resume } = start {
            let session = self.store.apply("session.get", json!({"sessionId": id}))?;
            // A full conversation would only stop again.
            let full = self.store.apply("context.get", json!({"sessionId": id})).is_ok_and(|c| c["state"] == "full");
            let had = self.store.apply("conversation.get", json!({"sessionId": id}))?;
            let had = had["id"].as_str().filter(|c| resume && !full && !c.is_empty());
            if let Some(conversation) = had {
                p.resume = Some(conversation.to_owned());
                if session["provider"] == "Claude" {
                    p.env.extend(NO_QUESTION.map(|(k, v)| (k.to_owned(), v.to_owned())));
                }
            } else {
                let body = self.store.apply("context.summary", json!({"sessionId": id}))?;
                self.store.apply("context.handoff.set", json!({"sessionId": id, "body": body["body"]}))?;
                p.reopened = true;
            }
        }
        let pi = exe.file_stem().is_some_and(|n| n.eq_ignore_ascii_case("pi"));
        if pi && p.resume.is_none() && crate::native_console::lists_flag(exe, "--session-id") {
            p.conversation = Some(uuid::Uuid::new_v4().to_string());
        }
        self.store.apply("conversation.start", json!({"sessionId": id, "id": p.resume.as_ref().or(p.conversation.as_ref())}))?;
        Ok(Some(p))
    }
}
