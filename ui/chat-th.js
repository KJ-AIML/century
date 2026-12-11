// Thai for the conversation view (QA play O3): the task / Space #channel conversation, its
// composer, roster chips, delivery lines and footer. app.js sets the language on every paint
// (setChatLang); render code wraps its English copy in L("…"). Missing keys stay English.
let TH = false;
export const setChatLang = (s) => { TH = s?.settings?.language === "th"; };
export const chatTh = () => TH;

const DICT = {
  // header and roster
  "In this channel": "ในห้องนี้", "On this card": "บนการ์ดนี้", "Add": "เพิ่ม", "Terminal": "เทอร์มินัล",
  "Copy agent brief": "คัดลอก brief ให้เอเจนต์", "Back": "ย้อนกลับ", "Task board": "บอร์ดงาน",
  "Members": "สมาชิก", "Hide members": "ซ่อนสมาชิก", "Show details": "แสดงรายละเอียด", "Hide details": "ซ่อนรายละเอียด",
  "Card tools": "เครื่องมือการ์ด", "Space brief": "Brief ของ Space", "Hide the pinned brief": "ซ่อน brief ที่ปักหมุด",
  "Show the pinned brief": "แสดง brief ที่ปักหมุด", "Remote": "อีกเครื่อง", "Auto": "อัตโนมัติ", "On call": "พร้อมรับงาน",
  "In Century": "ใน Century", "Native": "เทอร์มินัลของระบบ", "Tracked": "ติดตามอยู่",
  "Add or remove participants": "เพิ่มหรือนำผู้ร่วมงานออก", "Open this card's terminal": "เปิดเทอร์มินัลของการ์ดนี้",
  // inspector
  "Files": "ไฟล์", "Steps": "ขั้นตอน", "People": "คน", "Card": "การ์ด", "Task steps": "ขั้นตอนงาน", "Steps complete": "ขั้นตอนเสร็จครบ",
  "Participants": "ผู้ร่วมงาน", "Manage": "จัดการ", "No sessions have joined this task.": "ยังไม่มี session เข้าร่วมงานนี้",
  "Task stage": "สถานะงาน", "Close details": "ปิดรายละเอียด", "Task context": "บริบทของงาน", "No participants yet": "ยังไม่มีผู้ร่วมงาน",
  "Go to message": "ไปที่ข้อความ", "Mentioned files": "ไฟล์ที่ถูกพูดถึง", "Decisions & results": "การตัดสินใจและผลลัพธ์",
  "Evidence": "หลักฐาน", "Loading evidence…": "กำลังโหลดหลักฐาน…",
  // composer
  "Everyone": "ทุกคน", "Session & model": "Session และโมเดล", "Usage details": "รายละเอียดการใช้งาน", "Post": "โพสต์",
  "Post reply": "โพสต์คำตอบ", "Write a reply…": "เขียนคำตอบ…", "Cancel reply": "ยกเลิกการตอบ", "Message kind": "ประเภทข้อความ",
  "Addressed to": "ส่งถึง", "Board post": "โพสต์บนบอร์ด", "Agent turn": "ให้เอเจนต์ทำงาน", "to post": "เพื่อโพสต์",
  "Attach a file or insert a reference": "แนบไฟล์หรือใส่การอ้างอิง",
  // message kinds and statuses
  "Reply": "ตอบ", "Note": "โน้ต", "Question": "คำถาม", "Reference": "อ้างอิง", "Decision": "การตัดสินใจ", "Result": "ผลลัพธ์", "Handoff": "ส่งต่องาน",
  "Starting": "กำลังเริ่ม", "Terminal open": "เปิดเทอร์มินัลอยู่", "Ready for input": "พร้อมรับคำสั่ง", "Working": "กำลังทำงาน",
  "Waiting for input": "รอคำสั่ง", "Turn finished": "จบรอบแล้ว", "Offline": "ออฟไลน์", "Status unavailable": "ไม่ทราบสถานะ",
  "Stopped": "หยุดแล้ว", "Failed": "ล้มเหลว", "Device online": "เครื่องออนไลน์", "Device offline": "เครื่องออฟไลน์",
  // one agent status (blind test #5/#15) and its reasons
  "Running": "กำลังทำงาน", "Ready": "พร้อม", "starting": "กำลังเริ่ม", "failed to start": "เริ่มไม่สำเร็จ", "stopped": "หยุดแล้ว",
  "not started": "ยังไม่ได้เริ่ม", "not running": "ไม่ได้รันอยู่", "not run by Century": "Century ไม่ได้รันเอง",
  "device offline": "เครื่องออฟไลน์", "awaiting confirmation": "รอยืนยัน", "terminal input": "เทอร์มินัลรอคำสั่ง",
  "approval": "รออนุมัติ", "answer": "รอคำตอบ", "run not started": "ยังไม่ได้เริ่มรัน", "answers when it runs again": "จะตอบเมื่อกลับมารัน",
  "Restart run": "เริ่มรันใหม่", "Start terminal": "เริ่มเทอร์มินัล",
  // thread
  "Today": "วันนี้", "Yesterday": "เมื่อวาน", "Loading conversation…": "กำลังโหลดบทสนทนา…",
  "Start the conversation": "เริ่มบทสนทนา", "Ask a question or share a file with the participants.": "ถามคำถามหรือแชร์ไฟล์กับผู้ร่วมงาน",
  "Everyone on task": "ทุกคนในงาน", "Task thread": "บทสนทนาของงาน", "Response recorded": "บันทึกคำตอบแล้ว", "Waiting on you": "รอคุณอยู่",
  "Load earlier messages": "โหลดข้อความก่อนหน้า",
  "Reply to an earlier question": "ตอบคำถามก่อนหน้า", "Read message": "อ่านข้อความ", "Deleted": "ลบแล้ว", "Message actions": "การทำงานกับข้อความ",
  "gets a turn": "ได้รับรอบทำงาน", "inbox only (note)": "เข้ากล่องข้อความเท่านั้น (โน้ต)", "on call": "พร้อมรับงาน",
  "terminal not running": "เทอร์มินัลไม่ได้เปิด", "own terminal · answers if on call": "เทอร์มินัลของตัวเอง · ตอบถ้าพร้อม",
  "tracked · not run by Century": "ติดตามอยู่ · Century ไม่ได้รันเอง",
  "tracked · not run by Century · press Run in Century on its session": "ติดตามอยู่ · Century ไม่ได้รันเอง · กด รันใน Century ที่หน้า session",
  // session runtime: what the session does with @mentions, and what to press
  "Run in Century": "รันใน Century", "Folder shell": "เชลล์ในโฟลเดอร์",
  "Opens a plain shell in this folder. It does not start the agent.": "เปิดเชลล์ธรรมดาในโฟลเดอร์นี้ ไม่ได้เริ่มเอเจนต์",
  "Tracked: not run by Century. Open the session and press Run in Century so it answers.": "ติดตามอยู่: Century ไม่ได้รันเอง เปิด session แล้วกด รันใน Century เพื่อให้มันตอบ",
  "Runs inside Century and answers @mentions and messages by itself. Ready means it is waiting for the next one.": "รันใน Century และตอบ @mention กับข้อความเองอัตโนมัติ พร้อม แปลว่ากำลังรอข้อความถัดไป",
  "Working on a turn. New @mentions wait until it finishes, then it answers them.": "กำลังทำงานรอบนี้อยู่ @mention ใหม่จะรอจนเสร็จ แล้วมันจะตอบต่อ",
  "Not running, so it cannot answer @mentions. Press Restart run to start it.": "ยังไม่ได้รัน จึงตอบ @mention ไม่ได้ กด Restart run เพื่อเริ่ม",
  "Runs inside Century and answers @mentions and messages by itself.": "รันใน Century และตอบ @mention กับข้อความเองอัตโนมัติ",
  "Running in Century's terminal and on call: it reads its inbox and answers @mentions.": "รันในเทอร์มินัลของ Century และพร้อมรับงาน: อ่านกล่องข้อความและตอบ @mention",
  "Century only tracks this session: nothing answers its @mentions here. For a Codex agent that answers by itself, add a managed Codex session.": "Century แค่ติดตาม session นี้ จึงไม่มีใครตอบ @mention ที่นี่ ถ้าต้องการ Codex ที่ตอบเอง ให้เพิ่ม Codex session แบบ managed",
  // members drawer
  "Members": "สมาชิก", "Refresh": "รีเฟรช", "Refresh members": "รีเฟรชสมาชิก", "Close (Esc)": "ปิด (Esc)", "Close members": "ปิดสมาชิก",
  "Online": "ออนไลน์", "Not seen yet": "ยังไม่เคยเห็น", "This Mac": "Mac เครื่องนี้", "This PC": "PC เครื่องนี้", "This device": "เครื่องนี้",
  "Not in channel": "ไม่ได้อยู่ในห้อง", "Idle": "ว่าง", "Needs you": "รอคุณ", "Unknown": "ไม่ทราบ",
  "Not set up on this device": "ยังไม่ได้ตั้งค่าบนเครื่องนี้", "Not set up": "ยังไม่ได้ตั้งค่า", "Set up workspace": "ตั้งค่า workspace",
  "No agents": "ไม่มีเอเจนต์", "Retry": "ลองอีกครั้ง", "just now": "เมื่อสักครู่", "Mention in the composer": "พูดถึงในช่องพิมพ์",
  "Only you are here. Devices appear when they open this Space.": "มีแค่คุณที่นี่ เครื่องอื่นจะปรากฏเมื่อเปิด Space นี้",
  "Update the relay to see members from every device. Showing what this device knows.": "อัปเดต Relay เพื่อดูสมาชิกจากทุกเครื่อง ตอนนี้แสดงเท่าที่เครื่องนี้รู้",
};

export const L = (en) => (TH && DICT[en]) || en;
/** Sentences with a name in them. */
export const LF = {
  messageTo: (place) => (TH ? `ข้อความถึง ${place} · @ คนหรือไฟล์, $ skills, / คำสั่ง` : `Message ${place} · @ people or files, $ skills, / commands`),
  replyingTo: (who) => (TH ? `กำลังตอบ ${who}` : `Replying to ${who}`),
  replyTo: (who) => (TH ? `ตอบ ${who}` : `Reply to ${who}`),
  sharedWith: (device) => (TH ? `แชร์กับ ${device}` : `shared with ${device}`),
  sessionOn: (device) => (TH ? `Session บน ${device}` : `Session on ${device}`),
  runsOn: (device) => (TH ? `เอเจนต์นี้รันบน ${device} และตอบจากเครื่องนั้น` : `This agent runs on ${device} and answers from there.`),
  startTerminal: (provider) => (TH
    ? `ยังไม่ได้รัน กด Start terminal แล้ว Century จะเปิด ${provider} ที่นี่และให้มันตอบ @mention`
    : `Not running. Press Start terminal: Century opens ${provider} here and it answers @mentions.`),
  runInCentury: (provider) => (TH
    ? `Century แค่ติดตาม session นี้ จึงไม่มีใครตอบ @mention กด รันใน Century เพื่อเปิด ${provider} ในเทอร์มินัลของ Century แล้วมันจะตอบเอง`
    : `Century only tracks this session, so nothing answers its @mentions. Press Run in Century to start ${provider} in Century's terminal; it answers from then on.`),
  devices: (title, n) => (TH ? `${L(title)} · ${n} เครื่อง` : `${title} · ${n} ${n === 1 ? "device" : "devices"}`),
  updated: (ago) => (TH ? `อัปเดต${ago ? " " + ago : ""} · รีเฟรชทุก 30 วินาที` : `Updated ${ago} · refreshes every 30 s`),
  cantReach: (at) => (TH ? `ติดต่อ Relay ไม่ได้ แสดงข้อมูลล่าสุดเมื่อ ${at}` : `Can't reach the relay. Showing what we had at ${at}.`),
  working: (names, many) => (TH ? `${names} กำลังทำงาน…` : `${names}${many ? " are" : " is"} working…`),
};
