// Thai for the sentences the desktop backend (src-tauri) sends as finished English text: errors a
// person meets often, why a worktree cannot be merged, quota window names. The match is on the whole
// sentence, so names and text people typed are never touched; anything not listed stays as sent.
import { chatTh } from "./chat-th.js";

const TEXT = {
  "The local board connection is unavailable.": "เชื่อมต่อบอร์ดในเครื่องไม่ได้",
  "Board unavailable.": "เปิดบอร์ดไม่ได้",
  "This terminal is closed.": "เทอร์มินัลนี้ปิดแล้ว",
  "This terminal has exited.": "เทอร์มินัลนี้จบการทำงานแล้ว",
  "The agent's terminal is closed.": "เทอร์มินัลของเอเจนต์ปิดแล้ว",
  "Century is closing.": "Century กำลังปิด",
  "Unsupported tool.": "ยังไม่รองรับเครื่องมือนี้",
  "These cards go on a board on the agent's computer. Add them in Century there.": "การ์ดชุดนี้อยู่บนบอร์ดในเครื่องของเอเจนต์ ไปกดเพิ่มใน Century ที่เครื่องนั้น",
  "Files are 25 MB at most.": "ไฟล์ต้องไม่เกิน 25 MB",
  "The file is empty.": "ไฟล์นี้ว่างเปล่า",
  "The file was not saved.": "บันทึกไฟล์ไม่สำเร็จ",
  "This file type is not supported.": "ไม่รองรับไฟล์ประเภทนี้",
  "The Space board could not be read.": "อ่านบอร์ดของ Space ไม่ได้",
  "This image could not be read.": "อ่านรูปนี้ไม่ได้",
  "This file is no longer on this device.": "ไฟล์นี้ไม่อยู่ในเครื่องนี้แล้ว",
  "This file was deleted to free space.": "ไฟล์นี้ถูกลบเพื่อเพิ่มพื้นที่ว่าง",
  "Choose an existing folder using its full path.": "เลือกโฟลเดอร์ที่มีอยู่จริง โดยใช้ที่อยู่แบบเต็ม",
  "Choose an existing file inside this project's folder.": "เลือกไฟล์ที่มีอยู่ในโฟลเดอร์ของโปรเจกต์นี้",
  "This folder already belongs to another project.": "โฟลเดอร์นี้เป็นของโปรเจกต์อื่นอยู่แล้ว",
  "This project's folder is not available.": "ไม่พบโฟลเดอร์ของโปรเจกต์นี้",
  "This project no longer exists.": "โปรเจกต์นี้ไม่มีแล้ว",
  "This project has no folder yet. Attach a folder first.": "โปรเจกต์นี้ยังไม่มีโฟลเดอร์ แนบโฟลเดอร์ก่อน",
  "This project already has an attached folder.": "โปรเจกต์นี้แนบโฟลเดอร์ไว้แล้ว",
  "The sample project uses its own demonstration data.": "โปรเจกต์ตัวอย่างใช้ข้อมูลสาธิตของตัวเอง",
  "The requested record no longer exists.": "ไม่มีข้อมูลนี้แล้ว",
  "The selected task no longer exists.": "ไม่มีงานที่เลือกแล้ว",
  "The selected project or session has changed.": "โปรเจกต์หรือเซสชันที่เลือกเปลี่ยนไปแล้ว",
  "That card is not on this board.": "การ์ดนั้นไม่ได้อยู่บนบอร์ดนี้",
  "That card belongs to another project.": "การ์ดนั้นเป็นของโปรเจกต์อื่น",
  "This session is not on this card.": "เซสชันนี้ไม่ได้อยู่บนการ์ดนี้",
  "This session no longer shares this card.": "เซสชันนี้ไม่ได้อยู่บนการ์ดนี้แล้ว",
  "This managed session is offline.": "เซสชันนี้ออฟไลน์อยู่",
  "This session runs outside Century. Use Reopen terminal.": "เซสชันนี้รันอยู่นอก Century ใช้ปุ่ม เปิดเทอร์มินัลอีกครั้ง",
  "This session does not have its own git worktree.": "เซสชันนี้ไม่มี git worktree ของตัวเอง",
  "This session's worktree folder no longer exists on disk.": "ไม่พบโฟลเดอร์ worktree ของเซสชันนี้บนดิสก์แล้ว",
  "This session's worktree branch is unavailable.": "ไม่พบ branch ของ worktree ในเซสชันนี้",
  "This request no longer exists.": "คำขอนี้ไม่มีแล้ว",
  "This request has already been answered or expired.": "คำขอนี้ตอบไปแล้วหรือหมดเวลาแล้ว",
  "This request belongs to an earlier run.": "คำขอนี้มาจากรันก่อนหน้า",
  "This request belongs to a run that is no longer active.": "คำขอนี้มาจากรันที่จบไปแล้ว",
  "This approval belongs to an earlier run.": "คำขออนุญาตนี้มาจากรันก่อนหน้า",
  "The question is no longer on screen.": "คำถามนี้ไม่อยู่บนหน้าจอแล้ว",
  "Choose approve or decline.": "เลือกอนุญาตหรือไม่อนุญาต",
  "The prompt is too long.": "ข้อความยาวเกินไป",
  "Write the handoff summary.": "เขียนสรุปการส่งต่องาน",
  "This agent runs on another device. Its owner sets its profile there.": "เอเจนต์นี้รันบนเครื่องอื่น ตั้งโปรไฟล์ได้จากเครื่องนั้น",
  "Relay database unavailable.": "เปิดฐานข้อมูลของรีเลย์ไม่ได้",
  "Relay changed. Refresh before editing.": "รีเลย์เปลี่ยนไปแล้ว รีเฟรชก่อนแก้ไข",
  "Choose a model and effort from the provider's list.": "เลือกโมเดลและระดับการคิดจากรายการของผู้ให้บริการ",
  "Listing models took too long.": "โหลดรายการโมเดลนานเกินไป",
  "Codex returned no models. Check that its CLI is signed in.": "Codex ไม่ส่งรายการโมเดลมา ตรวจว่าลงชื่อเข้าใช้ CLI แล้ว",
  "Claude closed right after it started.": "Claude ปิดไปทันทีหลังเริ่ม",
  "Claude closed right after it started. Gave up after 3 tries.": "Claude ปิดไปทันทีหลังเริ่ม ลอง 3 ครั้งแล้วจึงหยุด",
  "Codex stopped right after it started.": "Codex หยุดไปทันทีหลังเริ่ม",
  "Update already in progress.": "กำลังอัปเดตอยู่แล้ว",
  "No update available.": "ไม่มีอัปเดตใหม่",
  "Git took longer than 10 seconds. Retry, or review a smaller change.": "Git ใช้เวลาเกิน 10 วินาที ลองอีกครั้ง หรือดูการเปลี่ยนแปลงให้น้อยลง",
  "Enter a commit message before committing.": "เขียนข้อความก่อน commit",
  "Keep the commit message under 500 characters.": "ข้อความ commit ต้องไม่เกิน 500 ตัวอักษร",
  "No uncommitted changes to commit in this worktree.": "worktree นี้ไม่มีอะไรให้ commit",
  "Merge conflicts detected; main repository was left untouched.": "มีไฟล์ชนกันจึงยังไม่รวม ไม่มีอะไรเปลี่ยนใน repo หลัก",
  "A session worktree needs the project folder to be a git repository.": "ถ้าจะแยก worktree โฟลเดอร์โปรเจกต์ต้องเป็น git repo",
  "Make a first commit before giving sessions their own worktrees.": "ต้องมี commit แรกก่อน จึงแยก worktree ให้เซสชันได้",
  "Worktree directory is no longer on disk.": "ไม่พบโฟลเดอร์ worktree บนดิสก์แล้ว",
  "Main repository is on a detached HEAD.": "repo หลักไม่ได้อยู่บน branch ใด (detached HEAD)",
  // quota accounts (store/live_quotas.rs)
  "Check Antigravity quota with /usage inside agy.": "ดูโควตาของ Antigravity ได้ด้วย /usage ใน agy",
  "Antigravity has no public quota API. Check live limits inside the official agy CLI using /usage or /quota (offline token stats appear below).": "Antigravity ไม่มี API สำหรับดูโควตา ดูได้ด้วย /usage หรือ /quota ใน agy CLI (ส่วนสถิติโทเค็นในเครื่องอยู่ด้านล่าง)",
  "Signed in with OPENAI_API_KEY (pay-as-you-go API billing, no ChatGPT plan window).": "เข้าใช้ด้วย OPENAI_API_KEY (จ่ายตามที่ใช้ จึงไม่มีรอบโควตาของ ChatGPT)",
  "Unsupported provider": "ยังไม่รองรับผู้ให้บริการนี้",
  "Usage": "การใช้งาน", "CLAUDE MODELS": "โมเดล Claude", "EXTRA USAGE": "การใช้เพิ่ม", "CODEX MODELS": "โมเดล Codex", "CODE REVIEW": "รีวิวโค้ด", "KIMI CODING": "Kimi Coding", "GROK MODELS": "โมเดล Grok",
  // quota windows (runtime/measurements.rs)
  "5-hour limit": "โควตา 5 ชั่วโมง", "5-hour window": "รอบ 5 ชั่วโมง", "Weekly limit": "โควตารายสัปดาห์", "Weekly": "รายสัปดาห์",
  "Monthly limit": "โควตารายเดือน", "Monthly extra usage": "การใช้เพิ่มรายเดือน", "Primary limit": "โควตาหลัก", "Secondary limit": "โควตารอง",
  "Weekly Opus": "รายสัปดาห์ Opus", "Weekly Sonnet": "รายสัปดาห์ Sonnet", "Weekly Fable": "รายสัปดาห์ Fable",
  "Weekly Cowork": "รายสัปดาห์ Cowork", "Weekly OAuth Apps": "รายสัปดาห์ แอป OAuth",
};
const PATTERNS = [
  [/^(\w+) · this (Mac|PC)$/, (m) => `${m[1]} · ${m[2]} เครื่องนี้`],
  [/^Commit or discard (\d+) uncommitted files? in the worktree before merging\.$/, (m) => `commit หรือทิ้ง ${m[1]} ไฟล์ที่ค้างใน worktree ก่อนรวม`],
  [/^Commit the (\d+) changed files? first\.$/, (m) => `commit ${m[1]} ไฟล์ที่แก้ก่อน`],
  [/^Main repository \((.+)\) has uncommitted changes to tracked files\.$/, (m) => `repo หลัก (${m[1]}) มีไฟล์ที่ยังไม่ commit`],
  [/^No commits ahead of (.+) yet\.$/, (m) => `ยังไม่มี commit ใหม่กว่า ${m[1]}`],
];

/** A backend sentence in the app language; unknown text is returned as it came. */
export function backendText(text) {
  if (!chatTh() || typeof text !== "string") return text;
  if (Object.hasOwn(TEXT, text)) return TEXT[text];
  for (const [re, say] of PATTERNS) { const m = text.match(re); if (m) return say(m); }
  return text;
}
