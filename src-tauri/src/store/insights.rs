use super::*;
use std::collections::BTreeMap;

pub(super) fn write(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    let session = bound_session(db, p)?;
    if session["mode"] != "managed" || session["provider"] != "Codex" {
        return Err("Expected a managed Codex run.".into());
    }
    let id = field(&session, "id");
    let run = field(&session, "runId");
    let data = &p["report"];
    let at = now();
    match op {
        "provider.usage" => {
            let counts = data["counts"]
                .as_array()
                .filter(|a| a.len() == 4)
                .ok_or("Invalid token counts.")?;
            let numbers: Option<Vec<_>> = counts
                .iter()
                .map(|v| v.as_i64().filter(|v| *v >= 0))
                .collect();
            let n = numbers.ok_or("Invalid token count.")?;
            let turn = required(data, "turn", 240)?;
            let number = data["number"]
                .as_i64()
                .filter(|v| *v > 0)
                .ok_or("Invalid turn sequence.")?;
            // The provider emits thread *cumulative* counters repeatedly during a turn.
            // Keep the greatest confirmed observation, even if an earlier frame is replayed.
            db.execute("INSERT INTO provider_turn_usage(session_id,run_id,turn_id,ordinal,model,at,input,cached,output,reasoning,context_used,context_window)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(session_id,run_id,turn_id) DO UPDATE SET
                input=excluded.input,cached=excluded.cached,output=excluded.output,reasoning=excluded.reasoning,
                model=excluded.model,
                context_used=coalesce(excluded.context_used,provider_turn_usage.context_used),
                context_window=coalesce(excluded.context_window,provider_turn_usage.context_window)
                WHERE excluded.ordinal=provider_turn_usage.ordinal AND excluded.input>=provider_turn_usage.input AND
                excluded.output>=provider_turn_usage.output AND excluded.cached>=provider_turn_usage.cached AND
                excluded.reasoning>=provider_turn_usage.reasoning",
                params![id,run,turn,number,optional(data,"model",240)?,at,n[0],n[1],n[2],n[3],data["contextUsed"].as_i64(),data["contextWindow"].as_i64()])?;
            // Context care: the run's context meter (crate::context_care).
            if data["contextUsed"].is_i64() && data["contextWindow"].is_i64() {
                super::context_care::op(db, "context.report", &json!({"sessionId": id, "used": data["contextUsed"],
                    "window": data["contextWindow"], "source": "codex"}))?;
            }
        }
        "provider.quota" => {
            let rows = data["windows"].as_array().ok_or("Invalid quota windows.")?;
            if data["replace"] == true {
                db.execute(
                    "DELETE FROM provider_quota_windows WHERE session_id=?1",
                    [id],
                )?;
            }
            for w in rows {
                db.execute("INSERT INTO provider_quota_windows(session_id,account,scope,slot,label,used,minutes,resets_at,at) VALUES(?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(session_id,scope,slot) DO UPDATE SET account=coalesce(excluded.account,provider_quota_windows.account),
                    label=CASE WHEN excluded.minutes IS NULL THEN provider_quota_windows.label ELSE excluded.label END,
                    used=excluded.used,minutes=coalesce(excluded.minutes,provider_quota_windows.minutes),
                    resets_at=coalesce(excluded.resets_at,provider_quota_windows.resets_at),at=excluded.at",
                    params![id,optional(data,"account",240)?,required(w,"scope",160)?,required(w,"slot",32)?,required(w,"label",260)?,
                        w["usedPercent"].as_i64().filter(|n|(0..=100).contains(n)).ok_or("Invalid quota percentage.")?,
                        w["windowMinutes"].as_i64(),w["resetsAt"].as_i64(),at])?;
            }
        }
        "provider.plan" => {
            let task = required(data, "taskId", 160)?;
            if by_id(db, TASKS, task)?["workspaceId"] != session["workspaceId"] {
                return Err("The plan belongs to another project.".into());
            }
            let steps = data["steps"].as_array().ok_or("Invalid plan.")?;
            db.execute("INSERT INTO provider_task_plans(session_id,task_id,run_id,turn_id,ordinal,steps,at) VALUES(?,?,?,?,?,?,?)
                ON CONFLICT(session_id,task_id) DO UPDATE SET run_id=excluded.run_id,turn_id=excluded.turn_id,ordinal=excluded.ordinal,
                steps=excluded.steps,at=excluded.at WHERE excluded.run_id!=provider_task_plans.run_id OR excluded.ordinal>=provider_task_plans.ordinal",
                params![id,task,run,required(data,"turn",240)?,data["number"].as_i64().ok_or("Invalid turn sequence.")?,serde_json::to_string(steps)?,at])?;
        }
        _ => return Err("Unknown measurement.".into()),
    }
    Ok(json!(true))
}

pub(super) fn read(db: &Connection, p: &Value) -> Result<Value> {
    let project = required(p, "workspaceId", 160)?;
    by_id(db, WORKSPACES, project)?;
    let rows = query(
        db,
        "SELECT w.account,w.scope,w.slot,w.label,w.used AS usedPercent,w.minutes AS windowMinutes,
        w.resets_at AS resetsAt,w.at,s.id AS sessionId,s.name AS sessionName,s.provider
        FROM provider_quota_windows w JOIN sessions s ON s.id=w.session_id",
        "WHERE s.workspace_id=?1 ORDER BY w.at DESC,w.rowid DESC",
        [project],
    )?;
    // Two sessions can use the same account. Select its most recent observation per
    // bucket. Never send an account identifier back to the rendering process.
    let mut accounts: BTreeMap<
        (bool, String),
        (Value, std::collections::BTreeSet<(String, String)>),
    > = BTreeMap::new();
    for row in rows {
        let key = match row["account"].as_str() {
            Some(account) => (true, account.to_owned()),
            None => (false, field(&row, "sessionId").to_owned()),
        };
        let (account, seen) = accounts.entry(key).or_insert_with(|| {
            (
                json!({"sessionId":row["sessionId"],"provider":row["provider"],
            "label":row["sessionName"],"observedAt":row["at"],"windows":[]}),
                Default::default(),
            )
        });
        if seen.insert((
            field(&row, "scope").to_owned(),
            field(&row, "slot").to_owned(),
        )) {
            account["windows"].as_array_mut().unwrap().push(json!({"label":row["label"],"usedPercent":row["usedPercent"],
                "resetsAt":row["resetsAt"],"windowMinutes":row["windowMinutes"],"observedAt":row["at"]}));
        }
    }
    // Adjacent confirmed turns yield their own consumption. A missing predecessor
    // leaves the interval unmeasured rather than attributing its tokens to this turn.
    let by_card = p["byCard"] == true;
    let since = now() - if by_card { 32 } else { 8 } * 86_400_000;
    let mut usage=query(db,"SELECT u.session_id AS sessionId,s.provider,u.model,u.at,
        CASE WHEN u.ordinal=1 THEN u.input WHEN u.input>=prior.input THEN u.input-prior.input END AS input,
        CASE WHEN u.ordinal=1 THEN u.cached WHEN u.cached>=prior.cached THEN u.cached-prior.cached END AS cachedInput,
        CASE WHEN u.ordinal=1 THEN u.output WHEN u.output>=prior.output THEN u.output-prior.output END AS output,
        CASE WHEN u.ordinal=1 THEN u.reasoning WHEN u.reasoning>=prior.reasoning THEN u.reasoning-prior.reasoning END AS reasoningOutput,
        u.context_used AS contextUsed,u.context_window AS contextWindow,NULL AS costUsd,
        NULL AS cacheWriteInput,'provider' AS source
        FROM provider_turn_usage u JOIN sessions s ON s.id=u.session_id
        LEFT JOIN provider_turn_usage prior ON prior.session_id=u.session_id AND prior.run_id=u.run_id AND prior.ordinal=u.ordinal-1",
        "WHERE s.workspace_id=?1 AND u.at>=?2 ORDER BY u.at,u.ordinal",params![project,since])?;
    usage.extend(query(db,"SELECT i.session_id AS sessionId,s.provider,i.model,i.at,i.input,
        i.cached AS cachedInput,i.cache_write AS cacheWriteInput,i.output,i.reasoning AS reasoningOutput,
        i.cost_usd AS costUsd,NULL AS contextUsed,NULL AS contextWindow,
        CASE s.provider WHEN 'Claude' THEN 'claude-import' WHEN 'Grok' THEN 'grok-import' END AS source
        FROM provider_import_usage i JOIN sessions s ON s.id=i.session_id",
        "WHERE s.workspace_id=?1 AND i.at>=?2 ORDER BY i.at,i.rowid",params![project,since])?);
    usage.sort_by_key(|row| row["at"].as_i64());
    let mut holds = Vec::new();
    let mut card_usage = Vec::new();
    if by_card {
        holds = query(db, "SELECT h.task_id AS taskId,t.title,h.session_id AS sessionId,
            a.name,a.provider,h.started,h.ended,p.done
            FROM card_holds h JOIN tasks t ON t.id=h.task_id JOIN sessions a ON a.id=h.session_id
            JOIN project_stages p ON p.workspace_id=t.workspace_id AND p.stage=t.stage",
            "WHERE t.workspace_id=?1 AND a.workspace_id=?1 AND (h.ended IS NULL OR h.ended>=?2)
            AND NOT EXISTS (SELECT 1 FROM local_space_channels c WHERE c.local_task_id=t.id)",
            params![project,since])?;
        card_usage = usage.clone();
        for row in &mut card_usage {
            if let (Some(input), Some(output)) = (row["input"].as_i64(), row["output"].as_i64()) {
                if row["costUsd"].is_null() {
                    if let Some((cost, estimated)) = local_usage::estimate_row_cost_usd(
                        row["model"].as_str(), input, row["cachedInput"].as_i64(),
                        row["cacheWriteInput"].as_i64(), output,
                    ) {
                        row["costUsd"] = json!(cost);
                        row["costEstimated"] = json!(estimated);
                    }
                }
            }
        }
        let cutoff = now() - 8 * 86_400_000;
        usage.retain(|row| row["at"].as_i64().is_some_and(|at| at >= cutoff));
    }
    let mut plans=query(db,"SELECT p.session_id AS sessionId,p.task_id AS taskId,p.turn_id AS turnId,p.at AS observedAt,p.steps
        FROM provider_task_plans p JOIN sessions s ON s.id=p.session_id","WHERE s.workspace_id=?1 ORDER BY p.at DESC",[project])?;
    for plan in &mut plans {
        plan["steps"] = serde_json::from_str(field(plan, "steps"))?;
    }
    let source = if usage.is_empty() && accounts.is_empty() && plans.is_empty() {
        "unavailable"
    } else {
        "provider"
    };
    Ok(
        json!({"workspaceId":project,"holds":holds,"cardUsage":card_usage,"accounts":accounts.into_values().map(|(v,_)|v).collect::<Vec<_>>(),"usage":usage,"plans":plans,"source":source}),
    )
}
