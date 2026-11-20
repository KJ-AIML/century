export function newTaskSubmission(fields, workspaceId) {
  const participantIds = fields.getAll("participantIds").map(String);
  return {
    workspaceId,
    title: String(fields.get("title") || "").trim(),
    goal: String(fields.get("goal") || "").trim(),
    stage: String(fields.get("stage") || "open"),
    ...(participantIds.length ? { participantIds } : {}),
  };
}

export function messageSubmission(fields, taskId, replyTo) {
  const body = String(fields.get("body") || "").trim();
  if (!body) throw new Error("Write a message before posting.");
  if (replyTo) return { taskId, body, replyTo };
  const kind = String(fields.get("kind") || "note");
  const recipientId = fields.get("recipientId");
  return { taskId, kind, body, ...(recipientId ? { recipientId: String(recipientId) } : {}) };
}
