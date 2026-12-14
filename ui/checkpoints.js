// Auto-checkpoint cards in a thread ("Saved to git") + Continue here / View diff (Round 2, Part C).
// Every string from a post body is untrusted and escaped via esc(). EN + TH via chatTh().
import { esc, icon, time } from "./visuals.js";
import { chatTh } from "./chat-th.js";
import { deviceWords } from "./requests.js";

const TAG = "century-checkpoint:";
const T = (en, th) => (chatTh() ? th : en);

/** Parses the trailing `century-checkpoint: {...}` line from a message body, or returns null. */
export function parseCheckpoint(body) {
  const text = String(body || "").trimEnd();
  const line = text.slice(text.lastIndexOf("\n") + 1).trim();
  if (!line.startsWith(TAG)) return null;
  try {
    const v = JSON.parse(line.slice(TAG.length).trim());
    if (v && v.v === 1 && typeof v.branch === "string" && v.branch) return v;
  } catch { /* not a valid checkpoint card */ }
  return null;
}

/** A post's text without its trailing checkpoint line (for previews such as the evidence panel). */
export function stripCheckpoint(body) {
  const text = String(body || "").trimEnd();
  return parseCheckpoint(text) ? text.slice(0, Math.max(0, text.lastIndexOf("\n"))) : text;
}

function isSameDevice(s, card) {
  const bare = (name) => String(name || "").trim().replace(/\.local\.?$/i, "").toLowerCase();
  const spaceDev = (s?.spaceDetail?.devices || []).find((d) => d?.isThisDevice);
  const myIds = [s?.data?.thisDeviceId, spaceDev?.deviceId].filter(Boolean);
  if (card.deviceId && myIds.includes(card.deviceId)) return true;
  const myNames = [s?.data?.thisDevice, spaceDev?.deviceName].filter(Boolean).map(bare);
  if (card.device && myNames.includes(bare(card.device))) return true;
  return false;
}

/** Extracts a renderable checkpoint card from a thread post, or null. */
export function checkpointFromPost(s, message) {
  const v = parseCheckpoint(message?.body);
  if (!v) return null;
  const mine = isSameDevice(s, v);
  return {
    repo: String(v.repo || "").slice(0, 120),
    remote: String(v.remote || "").slice(0, 500),
    branch: String(v.branch || "").slice(0, 160),
    commit: String(v.commit || "").slice(0, 40),
    files: Number(v.files) || 0,
    changed: Array.isArray(v.changed) ? v.changed.slice(0, 20).map((f) => String(f).slice(0, 200)) : [],
    skippedLarge: Array.isArray(v.skippedLarge) ? v.skippedLarge.slice(0, 20).map((f) => String(f).slice(0, 200)) : [],
    pushed: v.pushed === true,
    pushError: String(v.pushError || "").slice(0, 500),
    device: String(v.device || "").slice(0, 120),
    deviceLabel: deviceWords(s, v.device) || String(v.device || ""),
    deviceId: String(v.deviceId || ""),
    agent: String(v.agent || "Agent").slice(0, 120),
    provider: String(v.provider || "Claude").slice(0, 40),
    role: String(v.role || "").slice(0, 120),
    at: Number(v.at) || Number(message.createdAt) || 0,
    taskId: message.taskId || "",
    messageId: message.id || "",
    isThisDevice: mine,
  };
}

/** Renders the "Saved to git" checkpoint card inside a thread. */
export function checkpointCard(s, cp) {
  const title = cp.pushed
    ? T("Saved to git", "บันทึกขึ้น git แล้ว")
    : T("Saved locally (not pushed)", "บันทึกในเครื่องแล้ว (ยังไม่ได้ push)");
  const fileWord = cp.files === 1 ? T("1 file", "1 ไฟล์") : T(`${cp.files} files`, `${cp.files} ไฟล์`);
  const meta = [
    cp.repo ? `<code class="cp-repo">${esc(cp.repo)}</code>` : "",
    `<code class="cp-branch">${esc(cp.branch)}</code>`,
    cp.commit ? `<code class="cp-sha">${esc(cp.commit)}</code>` : "",
    `<span>${esc(fileWord)}</span>`,
    cp.at ? `<time>${esc(time(cp.at))}</time>` : "",
    cp.deviceLabel ? `<span>${esc(cp.deviceLabel)}</span>` : "",
  ].filter(Boolean).join('<span class="cp-dot" aria-hidden="true">·</span>');

  const large = cp.skippedLarge.length
    ? `<div class="cp-warn" role="status">${icon("alert", 13)}<span>${esc(T("Not saved (too large):", "ไม่ได้บันทึก (ไฟล์ใหญ่เกินไป):"))} ${cp.skippedLarge.map((f) => `<code>${esc(f)}</code>`).join(", ")}</span></div>`
    : "";
  const err = cp.pushError
    ? `<p class="cp-error" role="alert">${icon("alert", 13)}<span>${esc(cp.pushError)}</span></p>`
    : "";
  const payload = esc(JSON.stringify({
    repo: cp.repo, remote: cp.remote, branch: cp.branch, commit: cp.commit,
    files: cp.files, changed: cp.changed, device: cp.device, agent: cp.agent,
    provider: cp.provider, role: cp.role,
  }));
  const contBtn = !cp.isThisDevice
    ? `<button type="button" class="rq-send is-primary" data-act="checkpoint-continue" data-task="${esc(cp.taskId)}" data-card="${payload}">${icon("branch", 13)}${esc(T("Continue here", "ทำต่อที่นี่"))}</button>`
    : "";
  const diffBtn = `<button type="button" class="rq-send" data-act="checkpoint-diff" data-task="${esc(cp.taskId)}" data-card="${payload}">${icon("open", 13)}${esc(T("View diff", "ดู diff"))}</button>`;

  return `<section class="rq cp-card${cp.pushed ? "" : " is-local-only"}" data-checkpoint="${esc(cp.commit || cp.branch)}" aria-label="${esc(title)}">
    <header class="rq-head">${icon(cp.pushed ? "check" : "alert", 14)}<strong>${esc(title)}</strong><span class="rq-kind">${esc(cp.agent)}</span></header>
    <div class="cp-meta">${meta}</div>
    ${large}${err}
    <div class="rq-actions">${contBtn}${diffBtn}</div>
  </section>`;
}
