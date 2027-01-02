// Thai for the conversation view (QA play O3): the task / Space #channel conversation, its
// composer, roster chips, delivery lines and footer. app.js sets the language on every paint
// (setChatLang); render code wraps its English copy in L("…"). Missing keys stay English.
let TH = false;
export const setChatLang = (s) => { TH = s?.settings?.language === "th"; };
export const chatTh = () => TH;
/** English and Thai side by side, for copy that is not in the dictionary below. */
export const T = (en, th) => (TH ? th : en);

const DICT = {
  // file tab in the work panel (Batch 2 P3, file-preview.js)
  "File path": "ที่อยู่ไฟล์", "Copy path": "คัดลอกที่อยู่ไฟล์", "Show in folder": "แสดงในโฟลเดอร์", "Open in default app": "เปิดด้วยแอปเริ่มต้น", "Close tab": "ปิดแท็บ",
  "Search files": "ค้นหาไฟล์", "Loading preview…": "กำลังโหลดตัวอย่าง…", "Try again": "ลองอีกครั้ง", "Reading format": "รูปแบบการอ่าน",
  "Table": "ตาราง", "Invalid CSV quotes. Showing source.": "เครื่องหมายคำพูดใน CSV ไม่ถูกต้อง กำลังแสดงต้นฉบับ",
  "Table preview limited. Switch to Source for the text.": "ตารางแสดงได้บางส่วน สลับไปที่ต้นฉบับเพื่ออ่านข้อความ",
  "No complete CSV rows. Showing source.": "ไม่มีแถว CSV ที่สมบูรณ์ กำลังแสดงต้นฉบับ",
  "Source": "ต้นฉบับ", "Preview": "ตัวอย่าง", "line": "บรรทัด", "lines": "บรรทัด", "File content": "เนื้อหาไฟล์",
  "This file isn't in the worktree any more": "ไฟล์นี้ไม่อยู่ใน worktree แล้ว", "was moved or deleted.": "ถูกย้ายหรือลบไปแล้ว",
  "Open this file again": "เปิดไฟล์นี้อีกครั้ง", "Open this file again to keep reading.": "เปิดไฟล์นี้อีกครั้งเพื่ออ่านต่อ",
  "Can't preview this file": "แสดงตัวอย่างไฟล์นี้ไม่ได้", "Preview unavailable for this file.": "ไฟล์นี้ไม่มีตัวอย่าง",
  "Can't preview this image": "แสดงตัวอย่างรูปนี้ไม่ได้", "Only PNG, JPEG, WebP and GIF images can be previewed.": "แสดงตัวอย่างได้เฉพาะรูป PNG, JPEG, WebP และ GIF",
  "Image previews support files up to 4 MiB.": "ตัวอย่างรูปรองรับไฟล์ไม่เกิน 4 MiB", "Image previews support up to 24 megapixels.": "ตัวอย่างรูปรองรับไม่เกิน 24 ล้านพิกเซล",
  "Showing the first 128 KiB of": "แสดง 128 KiB แรกจากทั้งหมด", "Preview isn't supported for this file type yet": "ยังแสดงตัวอย่างไฟล์ประเภทนี้ไม่ได้",
  "Comment on lines or a region: coming soon": "การคอมเมนต์บรรทัดหรือบริเวณในรูป: เร็ว ๆ นี้",
  "Message unavailable": "ไม่พบข้อความ",
  "Couldn't load the original from the relay. Try again fetches it.": "โหลดข้อความต้นฉบับจากรีเลย์ไม่ได้ กด ลองอีกครั้ง เพื่อดึงใหม่",
  "Attachment": "ไฟล์แนบ",
  "Esc cancels the reply and keeps your draft": "กด Esc เพื่อยกเลิกการตอบและเก็บร่างไว้",
  "Comment only. This does not approve or deny.": "แสดงความคิดเห็นเท่านั้น ไม่มีผลอนุญาตหรือปฏิเสธ",
  // header and roster
  "In this channel": "ในห้องนี้", "On this card": "บนการ์ดนี้", "Add": "เพิ่ม", "Terminal": "เทอร์มินัล",
  "Copy agent brief": "คัดลอก brief ให้เอเจนต์", "Back": "ย้อนกลับ", "Task board": "บอร์ดงาน",
  "Members": "สมาชิก", "Hide members": "ซ่อนสมาชิก", "Show details": "แสดงรายละเอียด", "Hide details": "ซ่อนรายละเอียด",
  "Card tools": "เครื่องมือการ์ด", "Space brief": "Brief ของ Space", "Hide the pinned brief": "ซ่อน brief ที่ปักหมุด",
  "Show the pinned brief": "แสดง brief ที่ปักหมุด", "Remote": "อีกเครื่อง", "Auto": "อัตโนมัติ", "On call": "พร้อมรับงาน",
  "Other device": "อีกเครื่อง", "Answers @mentions": "ตอบ @mention",
  "In Century": "ใน Century", "Native": "เทอร์มินัลของระบบ", "Tracked": "ติดตามอยู่",
  "Open this card's terminal": "เปิดเทอร์มินัลของการ์ดนี้",
  "Add or remove agents": "เพิ่มหรือนำเอเจนต์ออก", "Open this channel's terminal": "เปิดเทอร์มินัลของห้องนี้",
  "Channel tools": "เครื่องมือของห้อง", "Channel conversation": "บทสนทนาในห้อง", "Read channel messages": "อ่านข้อความในห้อง",
  // inspector
  "Files": "ไฟล์", "Steps": "ขั้นตอน", "People": "คน", "Card": "การ์ด", "Channel": "ห้อง", "Task steps": "ขั้นตอนงาน", "Steps complete": "ขั้นตอนเสร็จครบ",
  "Agents": "เอเจนต์", "Manage": "จัดการ", "No sessions have joined this task.": "ยังไม่มีเซสชันเข้าร่วมงานนี้",
  "Agents in this channel": "เอเจนต์ในห้องนี้", "No agents have joined this channel.": "ยังไม่มีเอเจนต์เข้าห้องนี้",
  "Task stage": "สถานะงาน", "Close details": "ปิดรายละเอียด", "Task context": "บริบทของงาน", "No agents yet": "ยังไม่มีเอเจนต์",
  "About this channel": "เกี่ยวกับห้องนี้", "Copy channel ID": "คัดลอก ID ของห้อง", "Copy task ID": "คัดลอก ID ของงาน",
  "Open terminal": "เปิดเทอร์มินัล", "Install board skill": "ติดตั้ง skill ของบอร์ด", "Ask an agent": "ถามเอเจนต์",
  "Continue with…": "ส่งต่อให้…", "Copy context": "คัดลอกบริบท", "Attach folder": "แนบโฟลเดอร์", "Workflow": "ขั้นตอนงาน", "Exchange": "บทสนทนาล่าสุด",
  "Questions": "คำถาม", "Decisions": "การตัดสินใจ", "Results": "ผลลัพธ์", "Waiting on a response": "รอคำตอบอยู่",
  "This file is on": "ไฟล์นี้อยู่บน", "Ask": "ขอให้", "to share it to share-resources/ so this device can open it.": "แชร์ไฟล์ไว้ใน share-resources/ เพื่อให้เครื่องนี้เปิดได้",
  "This file is not in this device's folder. If another device made it, ask its agent to share it to share-resources/.": "ไฟล์นี้ไม่อยู่ในโฟลเดอร์ของเครื่องนี้ ถ้าอีกเครื่องสร้างไว้ ให้ขอเอเจนต์ของเครื่องนั้นแชร์ไว้ใน share-resources/",
  "to share it": "แชร์ไฟล์นี้", "This file is shared in the Space. Open it in #share-resources.": "ไฟล์นี้แชร์ไว้ใน Space แล้ว เปิดได้ที่ #share-resources", "Open in #share-resources": "เปิดใน #share-resources", "Posts a request to the agent in this channel": "ส่งคำขอถึงเอเจนต์ในห้องนี้",
  "Asked": "ขอให้", "to share it. Its reply shows in this channel.": "แชร์ไฟล์แล้ว คำตอบจะแสดงในห้องนี้",
  "Files on this card": "ไฟล์บนการ์ดนี้", "Files in this channel": "ไฟล์ในห้องนี้", "Show": "แสดง", "All files": "ไฟล์ทั้งหมด",
  "Filter files": "กรองไฟล์", "Attach a file from the checkout": "แนบไฟล์จากโฟลเดอร์งาน", "No files in this selection.": "ไม่มีไฟล์ในตัวเลือกนี้",
  "Text": "ข้อความ", "Image": "รูปภาพ", "File": "ไฟล์",
  "Go to message": "ไปที่ข้อความ", "Mentioned files": "ไฟล์ที่ถูกพูดถึง", "Decisions & results": "การตัดสินใจและผลลัพธ์",
  "Evidence": "หลักฐาน", "Loading evidence…": "กำลังโหลดหลักฐาน…",
  "File mentions, references and results from this conversation appear here.": "ไฟล์ที่ถูกพูดถึง การอ้างอิง และผลลัพธ์จากบทสนทนานี้จะแสดงที่นี่",
  // right work panel (Batch 2 P1, right-panel.js)
  "Details": "รายละเอียด", "Details sections": "หมวดรายละเอียด", "Work panel tabs": "แท็บของแผงงาน", "Work panel, closed": "แผงงาน (ปิดอยู่)",
  "more": "เพิ่มเติม", "More tabs": "แท็บเพิ่มเติม", "Close": "ปิด", "Close other tabs": "ปิดแท็บอื่น", "Close all tabs": "ปิดทุกแท็บ",
  "Details stays": "รายละเอียดยังอยู่", "Open a tool": "เปิดเครื่องมือ", "Maximize panel": "ขยายแผงให้กว้างที่สุด", "Restore panel width": "คืนความกว้างแผง",
  "Review changes": "ตรวจการเปลี่ยนแปลง", "Open file": "เปิดไฟล์", "Browser": "เบราว์เซอร์", "Side question": "ถามแยก",
  "This card's branch vs main": "branch ของการ์ดนี้เทียบกับ main", "This channel's branch vs main": "branch ของห้องนี้เทียบกับ main",
  "Files in this folder": "ไฟล์ในโฟลเดอร์นี้", "This card's folder": "โฟลเดอร์ของการ์ดนี้", "This channel's folder": "โฟลเดอร์ของห้องนี้",
  "Opens in your browser": "เปิดในเบราว์เซอร์ของคุณ", "Coming soon": "เร็ว ๆ นี้", "Not posted to": "ไม่โพสต์ลง", "this card": "การ์ดนี้",
  "Add an agent first": "เพิ่มเอเจนต์ก่อน", "Search files or enter a local URL": "ค้นหาไฟล์หรือใส่ URL ในเครื่อง",
  "Search tools and background tasks": "ค้นหาเครื่องมือและงานเบื้องหลัง", "No matching tools.": "ไม่มีเครื่องมือที่ตรงกัน",
  "Background tasks": "งานเบื้องหลัง", "All agents on": "เอเจนต์ทั้งหมดใน", "Nothing running.": "ไม่มีงานที่กำลังทำ", "No agents yet.": "ยังไม่มีเอเจนต์",
  "See all in Sessions": "ดูทั้งหมดในเซสชัน", "waiting": "รอมา", "Done": "เสร็จแล้ว",
  "Coming soon. Closing this tab or the panel never stops a job.": "เร็ว ๆ นี้ การปิดแท็บหรือแผงนี้ไม่หยุดงานที่กำลังทำ",
  // composer
  "Attach images or files": "แนบรูปหรือไฟล์", "Attachments": "ไฟล์แนบ", "Attachments in this conversation": "ไฟล์แนบในบทสนทนานี้", "Everyone": "ทุกคน", "Session & model": "เซสชันและโมเดล", "Usage details": "รายละเอียดการใช้งาน", "Post": "โพสต์",
  "Post reply": "โพสต์คำตอบ", "Write a reply…": "เขียนคำตอบ…", "Cancel reply": "ยกเลิกการตอบ", "Message kind": "ประเภทข้อความ",
  "Addressed to": "ส่งถึง", "Board post": "โพสต์บนบอร์ด", "Agent turn": "ให้เอเจนต์ทำงาน", "to post": "เพื่อโพสต์", "new line": "ขึ้นบรรทัดใหม่",
  "Attach a file or insert a reference": "แนบไฟล์หรือใส่การอ้างอิง",
  // message kinds and statuses
  "Reply": "ตอบ", "Note": "โน้ต", "Question": "คำถาม", "Reference": "อ้างอิง", "Decision": "การตัดสินใจ", "Result": "ผลลัพธ์", "Handoff": "ส่งต่องาน",
  "Starting": "กำลังเริ่ม", "Terminal open": "เปิดเทอร์มินัลอยู่", "Ready for input": "พร้อมรับคำสั่ง", "Working": "กำลังทำงาน",
  "Waiting for input": "รอคำสั่ง", "Turn finished": "จบรอบแล้ว", "Offline": "ออฟไลน์", "Status unavailable": "ไม่ทราบสถานะ",
  "Stopped": "หยุดแล้ว", "Failed": "ล้มเหลว", "Device online": "เครื่องออนไลน์", "Device offline": "เครื่องออฟไลน์",
  // one agent status (blind test #5/#15) and its reasons
  "Running": "กำลังทำงาน", "Ready": "พร้อม", "starting": "กำลังเริ่ม", "failed to start": "เริ่มไม่สำเร็จ", "stopped": "หยุดแล้ว",
  "not started": "ยังไม่ได้เริ่ม", "not running": "ไม่ได้รันอยู่", "not run by Century": "Century ไม่ได้รันเอง", "not restarted": "เริ่มใหม่ไม่ได้", "Stopped": "หยุด", "context full": "บริบทเต็ม", "limit used up": "โควตาหมด",
  "device offline": "เครื่องออฟไลน์", "awaiting confirmation": "รอยืนยัน", "terminal input": "เทอร์มินัลรอคำสั่ง", "unread messages": "มีข้อความยังไม่อ่าน",
  "approval": "รออนุญาต", "answer": "รอคำตอบ", "run not started": "ยังไม่ได้เริ่มรัน", "answers when it runs again": "จะตอบเมื่อกลับมารัน",
  "Restart run": "เริ่มรันใหม่", "Start terminal": "เริ่มเทอร์มินัล",
  // thread
  "Today": "วันนี้", "Yesterday": "เมื่อวาน", "Loading conversation…": "กำลังโหลดบทสนทนา…",
  "Start the conversation": "เริ่มบทสนทนา", "Ask a question or share a file with the agents.": "ถามคำถามหรือแชร์ไฟล์กับเอเจนต์",
  "Everyone on task": "ทุกคนในงาน", "Task thread": "บทสนทนาของงาน", "Everyone in this channel": "ทุกคนในห้อง", "Thread": "เธรด", "Response recorded": "บันทึกคำตอบแล้ว", "Waiting on you": "รอคุณอยู่",
  "Load earlier messages": "โหลดข้อความก่อนหน้า",
  "New messages": "ข้อความใหม่", "Jump to the newest messages": "ไปที่ข้อความล่าสุด",
  "Reply to an earlier question": "ตอบคำถามก่อนหน้า", "Read message": "อ่านข้อความ", "Deleted": "ลบแล้ว", "Message actions": "การทำงานกับข้อความ",
  "gets a turn": "ได้รับรอบทำงาน", "inbox only (note)": "เข้ากล่องข้อความเท่านั้น (โน้ต)", "on call": "พร้อมรับงาน",
  "terminal not running": "เทอร์มินัลไม่ได้เปิด", "own terminal · answers if on call": "เทอร์มินัลของตัวเอง · ตอบถ้าพร้อม",
  "tracked · not run by Century": "ติดตามอยู่ · Century ไม่ได้รันเอง",
  "tracked · not run by Century · press Run in Century on its session": "ติดตามอยู่ · Century ไม่ได้รันเอง · กด รันใน Century ที่หน้าเซสชัน",
  // session runtime: what the session does with @mentions, and what to press
  "Run in Century": "รันใน Century", "Folder shell": "เชลล์ในโฟลเดอร์",
  "Opens a plain shell in this folder. It does not start the agent.": "เปิดเชลล์ธรรมดาในโฟลเดอร์นี้ ไม่ได้เริ่มเอเจนต์",
  "Tracked: not run by Century. Open the session and press Run in Century so it answers.": "ติดตามอยู่: Century ไม่ได้รันเอง เปิดเซสชันแล้วกด รันใน Century เพื่อให้มันตอบ",
  "Runs inside Century and answers @mentions and messages by itself. Ready means it is waiting for the next one.": "รันใน Century และตอบ @mention กับข้อความเองอัตโนมัติ พร้อม แปลว่ากำลังรอข้อความถัดไป",
  "Working on a turn. New @mentions wait until it finishes, then it answers them.": "กำลังทำงานรอบนี้อยู่ @mention ใหม่จะรอจนเสร็จ แล้วมันจะตอบต่อ",
  "Not running, so it cannot answer @mentions. Press Restart run to start it.": "ยังไม่ได้รัน จึงตอบ @mention ไม่ได้ กด เริ่มรันใหม่",
  "Runs inside Century and answers @mentions and messages by itself.": "รันใน Century และตอบ @mention กับข้อความเองอัตโนมัติ",
  "Running in Century's terminal and on call: it reads its inbox and answers @mentions.": "รันในเทอร์มินัลของ Century และพร้อมรับงาน: อ่านกล่องข้อความและตอบ @mention",
  "Century only tracks this session: nothing answers its @mentions here. For a Codex agent that answers by itself, add a managed Codex session.": "Century แค่ติดตามเซสชันนี้ จึงไม่มีใครตอบ @mention ที่นี่ ถ้าต้องการ Codex ที่ตอบเอง ให้เพิ่มเซสชัน Codex แบบที่ Century ดูแลให้",
  // members drawer
  "Members": "สมาชิก", "Refresh": "รีเฟรช", "Refresh members": "รีเฟรชสมาชิก", "Close (Esc)": "ปิด (Esc)", "Close members": "ปิดสมาชิก",
  "Online": "ออนไลน์", "Not seen yet": "ยังไม่เคยเห็น", "This Mac": "Mac เครื่องนี้", "This PC": "PC เครื่องนี้", "This device": "เครื่องนี้",
  "Not in channel": "ไม่ได้อยู่ในห้อง", "Idle": "ว่าง", "Needs you": "รอคุณอยู่", "Unknown": "ไม่ทราบ",
  "Not set up on this device": "ยังไม่ได้ตั้งค่าบนเครื่องนี้", "Not set up": "ยังไม่ได้ตั้งค่า", "Set up workspace": "ตั้งค่า workspace",
  "No agents": "ไม่มีเอเจนต์", "Retry": "ลองอีกครั้ง", "just now": "เมื่อสักครู่", "Mention in the composer": "พูดถึงในช่องพิมพ์",
  "Only you are here. Devices appear when they open this Space.": "มีแค่คุณที่นี่ เครื่องอื่นจะปรากฏเมื่อเปิด Space นี้",
  "Update the relay to see members from every device. Showing what this device knows.": "อัปเดต Relay เพื่อดูสมาชิกจากทุกเครื่อง ตอนนี้แสดงเท่าที่เครื่องนี้รู้",
  // Batch 1 S3: project folders (sidebar) and the Ctrl+P switcher; {x} are filled in by the caller
  "Projects": "โปรเจกต์", "New folder": "โฟลเดอร์ใหม่", "New folder…": "โฟลเดอร์ใหม่…", "Switch project": "สลับโปรเจกต์",
  "Switch project…": "สลับโปรเจกต์…", "Dismiss": "ปิด", "More": "เพิ่มเติม", "No folder": "ไม่มีโฟลเดอร์",
  "Group projects into folders": "จัดโปรเจกต์เป็นโฟลเดอร์",
  "Make a folder, then drag projects in. Folders are only on this device.": "สร้างโฟลเดอร์ แล้วลากโปรเจกต์เข้าไป โฟลเดอร์อยู่บนเครื่องนี้เท่านั้น",
  "Folder name": "ชื่อโฟลเดอร์", "New folder name": "ชื่อโฟลเดอร์ใหม่", "Enter a folder name.": "ใส่ชื่อโฟลเดอร์",
  "Use at most {n} characters for a folder name.": "ชื่อโฟลเดอร์ยาวได้ไม่เกิน {n} ตัวอักษร",
  "A folder named “{name}” already exists.": "มีโฟลเดอร์ชื่อ “{name}” อยู่แล้ว", "This folder no longer exists.": "โฟลเดอร์นี้ไม่มีแล้ว",
  "{n} needs you": "{n} รอคุณอยู่", "{n} need you": "{n} รอคุณอยู่", "{name} working": "{name} กำลังทำงาน", "{n} working": "{n} กำลังทำงาน",
  "idle": "ว่าง", "Folder missing": "ไม่พบโฟลเดอร์", "Actions for {name}": "การทำงานกับ {name}",
  "Actions for folder {name}": "การทำงานกับโฟลเดอร์ {name}", "Move to {name}": "ย้ายไป {name}", "Move to No folder": "ย้ายออกจากโฟลเดอร์",
  "Expand all folders": "ขยายทุกโฟลเดอร์", "Collapse all folders": "ยุบทุกโฟลเดอร์", "Rename folder": "เปลี่ยนชื่อโฟลเดอร์",
  "Delete folder…": "ลบโฟลเดอร์…", "Delete folder": "ลบโฟลเดอร์", "Cancel": "ยกเลิก",
  "{n} project · on this device": "{n} โปรเจกต์ · บนเครื่องนี้", "{n} projects · on this device": "{n} โปรเจกต์ · บนเครื่องนี้",
  "Folders could not be saved on this device.": "บันทึกโฟลเดอร์บนเครื่องนี้ไม่ได้", "folders could not be saved on this device.": "บันทึกโฟลเดอร์บนเครื่องนี้ไม่ได้",
  "Folder renamed.": "เปลี่ยนชื่อโฟลเดอร์แล้ว", "Folder “{name}” added.": "เพิ่มโฟลเดอร์ “{name}” แล้ว",
  "Couldn't move {name}: its folder is missing on disk.": "ย้าย {name} ไม่ได้: ไม่พบโฟลเดอร์ของโปรเจกต์บนดิสก์",
  "Couldn't move {name}:": "ย้าย {name} ไม่ได้:", "Locate…": "หาตำแหน่ง…", "Moved {name} to {folder}.": "ย้าย {name} ไปที่ {folder} แล้ว",
  "Delete folder “{name}”?": "ลบโฟลเดอร์ “{name}” ไหม",
  "Its project goes back to No folder. Nothing on disk is deleted.": "โปรเจกต์ในโฟลเดอร์จะกลับไปที่ ไม่มีโฟลเดอร์ ไม่มีไฟล์บนดิสก์ถูกลบ",
  "Its {n} projects go back to No folder. Nothing on disk is deleted.": "{n} โปรเจกต์จะกลับไปที่ ไม่มีโฟลเดอร์ ไม่มีไฟล์บนดิสก์ถูกลบ",
  "It is empty. Nothing on disk is deleted.": "โฟลเดอร์ว่างอยู่ ไม่มีไฟล์บนดิสก์ถูกลบ",
  "Folder “{name}” deleted. Its projects are in No folder.": "ลบโฟลเดอร์ “{name}” แล้ว โปรเจกต์ย้ายไปที่ ไม่มีโฟลเดอร์",
  "All": "ทั้งหมด", "current": "ที่เปิดอยู่", "any": "ทั้งหมด", "Recent": "ล่าสุด", "Matches": "ที่ตรงกัน", "Folder": "โฟลเดอร์",
  "Folder: any": "โฟลเดอร์: ทั้งหมด", "Filter projects": "กรองโปรเจกต์", "select": "เลือก", "open": "เปิด", "filters": "ตัวกรอง", "close": "ปิด",
  "New project “{name}”…": "โปรเจกต์ใหม่ “{name}”…", "Clear search and filters": "ล้างคำค้นและตัวกรอง",
  "No projects match “{q}”": "ไม่มีโปรเจกต์ที่ตรงกับ “{q}”", "No projects match these filters": "ไม่มีโปรเจกต์ที่ตรงกับตัวกรองนี้",
  "Filters: {status} · Folder: {folder}. Try fewer letters or clear the filters.": "ตัวกรอง: {status} · โฟลเดอร์: {folder} ลองพิมพ์ให้สั้นลงหรือล้างตัวกรอง",
  "{n} match": "ตรงกัน {n}", "{n} matches": "ตรงกัน {n}", "{n} project": "{n} โปรเจกต์", "{n} projects": "{n} โปรเจกต์", "{n} of {total}": "{n} จาก {total}",
  // review of a worktree
  "Committed": "commit แล้ว", "Staged": "staged", "Unstaged": "ยังไม่ staged", "Untracked": "ไฟล์ใหม่ที่ Git ยังไม่ติดตาม", "Uncommitted": "ยังไม่ commit",
  "Modified": "แก้ไข", "Added": "เพิ่ม", "Renamed": "เปลี่ยนชื่อ", "Copied": "คัดลอก", "Type changed": "เปลี่ยนชนิดไฟล์", "Unmerged": "ยังรวมไม่เสร็จ",
  "no worktree branch": "ไม่มี worktree branch", "worktree missing": "ไม่พบ worktree", "not a registered worktree": "worktree นี้ยังไม่ได้ลงทะเบียน",
  "detached HEAD": "HEAD ไม่ได้อยู่บน branch", "other branch checked out": "เปิด branch อื่นอยู่", "branch missing": "ไม่พบ branch", "no local main": "ไม่มี main ในเครื่อง",
  "no shared history": "ไม่มีประวัติร่วมกัน", "not a git repository": "ไม่ใช่ git repository", "changed": "มีการเปลี่ยนแปลง", "could not read": "อ่านไม่ได้",
  "Compare with local branch": "เทียบกับ branch ในเครื่อง", "Choose a local branch": "เลือก branch ในเครื่อง", "Compare with": "เทียบกับ",
  "No agents on this card yet. Review compares an agent's worktree branch with main.": "การ์ดนี้ยังไม่มีเอเจนต์ หน้านี้เทียบ worktree branch ของเอเจนต์กับ main",
  "Pick a session to review": "เลือกเซสชันที่จะตรวจ", "Pick a session": "เลือกเซสชัน", "Session": "เซสชัน", "This session": "เซสชันนี้", "Other session": "เซสชันอื่น",
  "Review uncommitted changes": "ตรวจส่วนที่ยังไม่ commit", "Could not review these changes": "ตรวจการเปลี่ยนแปลงนี้ไม่ได้", "Could not read the changes": "อ่านการเปลี่ยนแปลงไม่ได้",
  "Unexpected reply. Retry.": "ได้คำตอบที่ไม่ถูกต้อง ลองอีกครั้ง", "binary": "ไบนารี", "deleted": "ลบแล้ว", "new": "ใหม่",
  "Binary file. Its contents are not shown.": "ไฟล์ไบนารี ไม่แสดงเนื้อหา", "Empty file.": "ไฟล์ว่าง", "No text changes (mode or rename only).": "ข้อความไม่เปลี่ยน (เปลี่ยนแค่สิทธิ์หรือชื่อไฟล์)",
  "Truncated: this patch is too long to show in full.": "แสดงบางส่วน เพราะ patch นี้ยาวเกินไป", "Loading the patch…": "กำลังโหลด patch…", "Reading the changes…": "กำลังอ่านการเปลี่ยนแปลง…",
  "Changes in": "การเปลี่ยนแปลงใน", "Diff layout": "รูปแบบ diff", "Unified": "รวม", "Split": "แยกสองฝั่ง", "Uncommitted changes": "ส่วนที่ยังไม่ commit", "vs": "เทียบกับ", "Reload": "โหลดใหม่",
  "Against HEAD": "เทียบกับ HEAD", "project folder": "โฟลเดอร์โปรเจกต์", "local": "ในเครื่อง", "merge base": "จุดที่แยก branch",
  "is": "นำหน้าอยู่", "commit ahead": "commit", "commits ahead": "commit", "More than one merge base; comparing from": "มีจุดแยก branch มากกว่าหนึ่งจุด กำลังเทียบจาก", "Others": "จุดอื่น",
  "More files not shown (list truncated).": "ยังมีไฟล์อีกที่ไม่ได้แสดง", "Changed files": "ไฟล์ที่เปลี่ยน", "1 file changed": "เปลี่ยน 1 ไฟล์", "files changed": "ไฟล์ที่เปลี่ยน",
  "No uncommitted changes.": "ไม่มีส่วนที่ยังไม่ commit", "No changes between this branch and its merge base, and no local edits.": "branch นี้ยังไม่มีการเปลี่ยนแปลง และไม่มีการแก้ไขในเครื่อง",
  // terminal tab
  "Shell": "เชลล์", "exited": "จบแล้ว", "This terminal is open in another view.": "เทอร์มินัลนี้เปิดอยู่ในอีกหน้า", "Connecting to the running terminal…": "กำลังเชื่อมต่อเทอร์มินัลที่ทำงานอยู่…",
  "Show here": "แสดงที่นี่", "This agent": "เอเจนต์นี้", "'s terminal is not running": " ยังไม่ได้เปิดเทอร์มินัล",
  "Nothing here is sent to another session. Restart the agent from Sessions to open its terminal again.": "ข้อความที่นี่ไม่ถูกส่งไปเซสชันอื่น เริ่มเอเจนต์ใหม่จากหน้าเซสชันเพื่อเปิดเทอร์มินัลอีกครั้ง",
  "Open session": "เปิดเซสชัน", "This card's project has no folder, so it has no terminal.": "โปรเจกต์ของการ์ดนี้ไม่มีโฟลเดอร์ จึงเปิดเทอร์มินัลไม่ได้",
  "No shell is open for this card.": "การ์ดนี้ยังไม่ได้เปิดเชลล์", "Start shell": "เปิดเชลล์", "New shell": "เปิดเชลล์ใหม่", "Open in Terminal": "เปิดใน Terminal", "Terminal sessions": "เทอร์มินัลที่เปิดอยู่", "Keys": "ปุ่ม",
  "Tool": "เครื่องมือ", "Task conversation": "บทสนทนาของงาน", "Read task messages": "อ่านข้อความของงาน", "Agents on this task": "เอเจนต์",
};

/** A post by you is stored under the default name "You": say it in the app language. Other names stay. */
export const personName = (name) => (TH && /^You($| · )/.test(name || "") ? "คุณ" + name.slice(3) : name);

export const L = (en) => (TH && DICT[en]) || en;

// The relay seeds every new Space with these English channel topics (relay/src/space-hub.ts).
// Thai mode shows them in Thai; a topic someone typed is shown as typed.
const TOPICS_TH = {
  "Main team conversation, announcements & coordination": "ห้องคุยหลักของทีม ประกาศ และประสานงาน",
  "Cross-OS coding, builds & parity handoffs": "เขียนโค้ดและ build ข้าม Mac กับ Windows แล้วส่งต่องานให้ตรงกัน",
  "Shared Kanban task board across all devices in this Space": "บอร์ดงานแบบ Kanban ที่ทุกเครื่องใน Space นี้ใช้ร่วมกัน",
  "Cross-device bug reports, repro steps & verification": "แจ้งบั๊กข้ามเครื่อง วิธีทำให้เกิดซ้ำ และการตรวจว่าแก้แล้ว",
  "Code, builds and handoffs": "โค้ด การ build และการส่งต่องาน", "Pull requests and code review": "pull request และการตรวจโค้ด",
  "What we build next": "สิ่งที่จะทำต่อไป", "What users tell us": "เสียงจากผู้ใช้",
  "Synced docs/, rules/, share-resources/ & Space tools": "docs/, rules/, share-resources/ และเครื่องมือของ Space ที่ซิงก์กัน",
};
export const channelTopic = (topic) => {
  const text = String(topic || "");
  return (TH && TOPICS_TH[text.trim()]) || text;
};

/** "now", "4m ago", "3h ago" (Thai: "เมื่อสักครู่", "4 นาทีที่แล้ว", "3 ชม. ที่แล้ว"); null past a day. */
export function relativeTime(ms, th = TH) {
  if (ms < 60000) return th ? "เมื่อสักครู่" : "now";
  if (ms < 3600000) return th ? Math.floor(ms / 60000) + " นาทีที่แล้ว" : Math.floor(ms / 60000) + "m ago";
  if (ms < 86400000) return th ? Math.floor(ms / 3600000) + " ชม. ที่แล้ว" : Math.floor(ms / 3600000) + "h ago";
  return null;
}
/** Sentences with a name in them. */
export const LF = {
  postTo: (place, channel) => (TH ? `โพสต์ถึง ${place}` : channel ? `Post to ${place}` : `Post to task ${place}`),
  // Provider delivery counts under a post (was "Provider turns · 1 submitted", blind test 2 #17).
  delivered: (parts) => (TH ? "ส่งถึงเอเจนต์ · " : "Sent to agent · ") + parts.map(([n, kind]) => (TH
    ? ({ queued: "รอส่ง ", submitted: "ส่งแล้ว ", unconfirmed: "ยังไม่ยืนยัน " }[kind] + n)
    : n + " " + ({ queued: "waiting", submitted: "delivered", unconfirmed: "unconfirmed" }[kind]))).join(" · "),
  messageTo: (place) => (TH ? `ข้อความถึง ${place} · @ คนหรือไฟล์, $ skills, / คำสั่ง` : `Message ${place} · @ people or files, $ skills, / commands`),
  replyingTo: (who) => (TH ? `กำลังตอบ ${personName(who)}` : `Replying to ${who}`),
  replyTo: (who) => (TH ? `ตอบ ${personName(who)}` : `Reply to ${who}`),
  // Blind user 2 #14: the folded part of a work brief addressed to an agent.
  briefFor: (agent) => (TH ? `รายละเอียดงานสำหรับ ${agent}` : `Brief for ${agent}`),
  sentTo: () => (TH ? "ส่งถึง" : "Sent to"),
  sharedWith: (device) => (TH ? `แชร์กับ ${device}` : `shared with ${device}`),
  sessionOn: (device) => (TH ? `เซสชันบน ${device}` : `Session on ${device}`),
  runsOn: (device) => (TH ? `เอเจนต์นี้รันบน ${device} และตอบจากเครื่องนั้น` : `This agent runs on ${device} and answers from there.`),
  startTerminal: (provider) => (TH
    ? `ยังไม่ได้รัน กด Start terminal แล้ว Century จะเปิด ${provider} ที่นี่และให้มันตอบ @mention`
    : `Not running. Press Start terminal: Century opens ${provider} here and it answers @mentions.`),
  runInCentury: (provider) => (TH
    ? `Century แค่ติดตามเซสชันนี้ จึงไม่มีใครตอบ @mention กด รันใน Century เพื่อเปิด ${provider} ในเทอร์มินัลของ Century แล้วมันจะตอบเอง`
    : `Century only tracks this session, so nothing answers its @mentions. Press Run in Century to start ${provider} in Century's terminal; it answers from then on.`),
  devices: (title, n) => (TH ? `${L(title)} · ${n} เครื่อง` : `${title} · ${n} ${n === 1 ? "device" : "devices"}`),
  updated: (ago) => (TH ? `อัปเดต${ago ? " " + ago : ""} · รีเฟรชทุก 30 วินาที` : `Updated ${ago} · refreshes every 30 s`),
  cantReach: (at) => (TH ? `ติดต่อ Relay ไม่ได้ แสดงข้อมูลล่าสุดเมื่อ ${at}` : `Can't reach the relay. Showing what we had at ${at}.`),
  working: (names, many) => (TH ? `${names} กำลังทำงาน…` : `${names}${many ? " are" : " is"} working…`),
  // Item 14: an agent answering a question addressed to it.
  replying: (names, many) => (TH ? `${names} กำลังคิด / ตอบ…` : `${names}${many ? " are" : " is"} thinking / replying…`),
};
