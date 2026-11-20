export function newTaskSubmission(fields, workspaceId, initialStage = "open") {
  const participantIds = fields.getAll("participantIds").map(String);
  return {
    workspaceId,
    title: String(fields.get("title") || "").trim(),
    goal: String(fields.get("goal") || "").trim(),
    stage: String(fields.get("stage") || initialStage),
    ...(participantIds.length ? { participantIds } : {}),
  };
}

export function newProjectSubmission(fields) {
  const name = String(fields.get("name") || "").trim();
  const path = String(fields.get("path") || "").trim();
  const rawStages = String(fields.get("stages") || "").trim();
  if (!name) throw new Error("Give this project a name.");
  const stages = rawStages ? rawStages.split(",").map(label => label.trim()) : [];
  if (stages.some(label => !label || [...label].length > 80) || stages.length > 32)
    throw new Error("Use up to 32 stage names, each between 1 and 80 characters.");
  if (new Set(stages.map(label => label.toLowerCase())).size !== stages.length)
    throw new Error("Give each stage a different name.");
  return {name, ...(path ? {path} : {}), ...(stages.length ? {stages} : {})};
}

export function messageSubmission(fields, taskId, replyTo) {
  const body = String(fields.get("body") || "").trim();
  if (!body) throw new Error("Write a message before posting.");
  if (replyTo) return { taskId, body, replyTo };
  const kind = String(fields.get("kind") || "note");
  const recipientId = fields.get("recipientId");
  return { taskId, kind, body, ...(recipientId ? { recipientId: String(recipientId) } : {}) };
}
