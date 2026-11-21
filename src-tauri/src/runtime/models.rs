use serde_json::{json, Map, Value};

pub(crate) fn unavailable(reason: &str) -> Value {
    json!({"editable":false,"reason":reason,"models":[],
        "selection":{"model":"","effort":"","permission":""},"permissions":[]})
}

fn short_text(value: &Value) -> Option<&str> {
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 240 && !s.chars().any(char::is_control))
}

#[derive(Default)]
pub(super) struct Models {
    catalog: Vec<Value>,
    complete: bool,
    original: Value,
    policies: Vec<&'static str>,
    selected: [String; 3],
    changed: [bool; 3],
}

impl Models {
    pub fn requirements(&mut self, response: &Value) {
        const KNOWN: [&str; 3] = ["untrusted", "on-request", "never"];
        self.policies.clear();
        let Some(requirements) = response.get("requirements") else {
            return;
        };
        if !requirements.is_null() && !requirements.is_object() {
            return;
        }
        let allowed = &requirements["allowedApprovalPolicies"];
        self.policies.extend(KNOWN.into_iter().filter(|policy| {
            allowed.is_null()
                || allowed.as_array().is_some_and(|options| {
                    options.iter().any(|item| item.as_str() == Some(*policy))
                })
        }));
    }

    pub fn baseline(&mut self, response: &Value) {
        self.original = json!({"model":response["model"],"effort":response["reasoningEffort"],
            "approvalPolicy":response["approvalPolicy"]});
    }

    pub fn add_page(&mut self, rows: &[Value], complete: bool) {
        for row in rows {
            let Some(id) = short_text(&row["model"]).or_else(|| short_text(&row["id"])) else {
                continue;
            };
            if self.catalog.len() >= 4096
                || row["hidden"] == true
                || self.catalog.iter().any(|m| m["id"] == id)
            {
                continue;
            }
            let efforts: Vec<_> = row["supportedReasoningEfforts"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|e| short_text(&e["reasoningEffort"]))
                .take(32)
                .collect();
            self.catalog.push(
                json!({"id":id,"label":short_text(&row["displayName"]).unwrap_or(id),
                "efforts":efforts,"defaultEffort":short_text(&row["defaultReasoningEffort"])}),
            );
        }
        self.complete = complete;
    }

    pub fn options(&self) -> Value {
        if !self.complete || self.catalog.is_empty() || !self.original["model"].is_string() {
            return unavailable("The connected Codex CLI has not supplied a usable model catalog.");
        }
        let [model, effort, permission] = &self.selected;
        let mut permissions = if self.original["approvalPolicy"].is_null() {
            vec![]
        } else {
            vec![
                json!({"id":"untrusted","label":"Ask before untrusted commands"}),
                json!({"id":"on-request","label":"Ask when Codex requests approval"}),
                json!({"id":"never","label":"Never ask · keep current sandbox"}),
            ]
        };
        permissions.retain(|option| {
            option["id"]
                .as_str()
                .is_some_and(|id| self.policies.contains(&id))
        });
        json!({"editable":true,"reason":"","models":self.catalog,
            "selection":{"model":model,"effort":effort,"permission":permission},
            "defaults":{"model":self.original["model"],"effort":self.original["effort"]},
            "permissions":permissions})
    }

    pub fn configure(&mut self, p: &Value) -> Result<Value, String> {
        let options = self.options();
        if options["editable"] != true {
            return Err(options["reason"]
                .as_str()
                .unwrap_or("Options unavailable.")
                .into());
        }
        let get = |key: &str| {
            p[key]
                .as_str()
                .filter(|s| s.len() <= 240)
                .ok_or_else(|| format!("Expected {key} as text."))
        };
        let (model, effort, permission) = (get("model")?, get("effort")?, get("permission")?);
        let effective_model = if model.is_empty() {
            self.original["model"].as_str().unwrap_or("")
        } else {
            model
        };
        let entry = self.catalog.iter().find(|row| row["id"] == effective_model);
        if !model.is_empty() && entry.is_none() {
            return Err("Select a model offered by this Codex CLI.".into());
        }
        if !effort.is_empty()
            && !entry
                .and_then(|m| m["efforts"].as_array())
                .is_some_and(|v| v.iter().any(|e| e == effort))
        {
            return Err("Choose a reasoning level supported by the selected model.".into());
        }
        if !permission.is_empty()
            && !options["permissions"]
                .as_array()
                .is_some_and(|rows| rows.iter().any(|r| r["id"] == permission))
        {
            return Err("Choose a permission policy offered by this session.".into());
        }
        if effort.is_empty() && self.changed[1] && self.default_effort(effective_model).is_none() {
            return Err(
                "This model did not report a default reasoning level. Choose a listed level."
                    .into(),
            );
        }
        for (index, next) in [model, effort, permission].into_iter().enumerate() {
            self.changed[index] |= self.selected[index] != next;
            self.selected[index] = next.into();
        }
        Ok(self.options())
    }

    fn default_effort(&self, model: &str) -> Option<&str> {
        if self.original["model"] == model {
            if let Some(e) = self.original["effort"].as_str() {
                return Some(e);
            }
        }
        self.catalog
            .iter()
            .find(|row| row["id"] == model)?
            .get("defaultEffort")?
            .as_str()
    }

    pub fn current_model(&self) -> Option<&str> {
        if self.selected[0].is_empty() {
            self.original["model"].as_str()
        } else {
            Some(&self.selected[0])
        }
    }

    pub fn apply_to_turn(&self, params: &mut Map<String, Value>) {
        // Codex retains per-turn overrides on the thread. After an explicit reset,
        // restore the value reported at thread/start instead of merely omitting it.
        let [model, effort, permission] = &self.selected;
        if self.changed[0] {
            params.insert(
                "model".into(),
                if model.is_empty() {
                    self.original["model"].clone()
                } else {
                    json!(model)
                },
            );
        }
        if self.changed[1] || self.changed[0] {
            let choice = if effort.is_empty() {
                self.current_model().and_then(|m| self.default_effort(m))
            } else {
                Some(effort.as_str())
            };
            if let Some(value) = choice {
                params.insert("effort".into(), json!(value));
            }
        }
        if self.changed[2] {
            params.insert(
                "approvalPolicy".into(),
                if permission.is_empty() {
                    self.original["approvalPolicy"].clone()
                } else {
                    json!(permission)
                },
            );
        }
    }
}
