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

// `attachments` (chat-images.js): a post may be files only, so the text is optional with files.
export function messageSubmission(fields, taskId, replyTo, attachments = [], quoteOf = "") {
  const body = String(fields.get("body") || "");
  const files = Array.isArray(attachments) ? attachments.filter((a) => a && a.id) : [];
  if (!body.trim() && !files.length) throw new Error("Write a message before posting.");
  const extra = files.length ? { attachments: files } : {};
  if (quoteOf && replyTo) throw new Error("Choose a comment or an answer.");
  if (quoteOf) return { taskId, body, kind: "note", quoteOf, ...extra };
  if (replyTo) return { taskId, body, replyTo, ...extra };
  const kind = String(fields.get("kind") || "note");
  const recipientId = fields.get("recipientId");
  return { taskId, kind, body, ...(recipientId ? { recipientId: String(recipientId) } : {}), ...extra };
}
