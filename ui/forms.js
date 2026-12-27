import { T } from "./chat-th.js";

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
  if (!name) throw new Error(T("Give this project a name.", "ตั้งชื่อโปรเจกต์ก่อน"));
  const stages = rawStages ? rawStages.split(",").map(label => label.trim()) : [];
  if (stages.some(label => !label || [...label].length > 80) || stages.length > 32)
    throw new Error(T("Use up to 32 stage names, each between 1 and 80 characters.", "ใส่ได้ไม่เกิน 32 ขั้น แต่ละชื่อยาว 1 ถึง 80 ตัวอักษร"));
  if (new Set(stages.map(label => label.toLowerCase())).size !== stages.length)
    throw new Error(T("Give each stage a different name.", "ชื่อแต่ละขั้นต้องไม่ซ้ำกัน"));
  return {name, ...(path ? {path} : {}), ...(stages.length ? {stages} : {})};
}

// `attachments` (chat-images.js): a post may be files only, so the text is optional with files.
export function messageSubmission(fields, taskId, replyTo, attachments = [], quoteOf = "") {
  const body = String(fields.get("body") || "");
  const files = Array.isArray(attachments) ? attachments.filter((a) => a && a.id) : [];
  if (!body.trim() && !files.length) throw new Error(T("Write a message before posting.", "พิมพ์ข้อความก่อนส่ง"));
  const extra = files.length ? { attachments: files } : {};
  if (quoteOf && replyTo) throw new Error(T("Choose a comment or an answer.", "เลือกแสดงความคิดเห็นหรือตอบคำถาม อย่างใดอย่างหนึ่ง"));
  if (quoteOf) return { taskId, body, kind: "note", quoteOf, ...extra };
  if (replyTo) return { taskId, body, replyTo, ...extra };
  const kind = String(fields.get("kind") || "note");
  const recipientId = fields.get("recipientId");
  return { taskId, kind, body, ...(recipientId ? { recipientId: String(recipientId) } : {}), ...extra };
}
