import { channelThread } from "./channels.js";

// Save the selection before focus moves to the menu. Native edit commands preserve
// undo, maxlength, input events and the WebView's password protections.
export function editActions(field, { T, mac, announce }) {
  const rich = field.isContentEditable;
  if (!rich && !field.matches("textarea") && !/^(text|url|search|tel|password|email|number)$/.test(field.type)) return null;
  const selection = getSelection();
  const range = rich && selection.rangeCount && field.contains(selection.getRangeAt(0).commonAncestorContainer)
    ? selection.getRangeAt(0).cloneRange() : null;
  const start = field.selectionStart, end = field.selectionEnd;
  const enabled = !field.matches(":disabled");
  const writable = enabled && !field.readOnly;
  const selected = enabled && field.type !== "password" && (rich ? range && !range.collapsed :
    start == null ? document.activeElement === field && !!selection.toString() : end > start);
  const paste = writable && !!navigator.clipboard?.readText;
  const mod = mac ? "⌘ " : "Ctrl ";
  const restore = () => {
    if (!field.isConnected || document.activeElement !== field) return false;
    if (range) {
      selection.removeAllRanges();
      selection.addRange(range);
    } else if (start != null) field.setSelectionRange(start, end);
    return true;
  };
  const command = (cmd) => () => {
    if (restore() && !document.execCommand(cmd)) announce(T("Use the keyboard shortcut.", "ใช้แป้นพิมพ์ลัด"), true);
  };
  const insert = async (plain) => {
    if (!restore()) return;
    try {
      // A privileged WebView can paste formatted content through its normal paste handler.
      if (!plain && document.execCommand("paste")) return;
      const text = await navigator.clipboard.readText();
      if (text && document.activeElement === field && !field.readOnly) document.execCommand("insertText", false, text);
    } catch {
      announce(T("Paste using ", "วางด้วย ") + mod + "V", true);
    }
  };
  const item = (label, key, allowed, run) => ({ label, hint: mod + key, disabled: !allowed, run, glyph: false });
  return { label: T("Edit", "แก้ไข"), items: [
    item(T("Cut", "ตัด"), "X", selected && writable, command("cut")),
    item(T("Copy", "คัดลอก"), "C", selected, command("copy")),
    item(T("Paste", "วาง"), "V", paste, () => insert(false)),
    item(T("Paste as plain text", "วางเป็นข้อความธรรมดา"), "Shift V", paste, () => insert(true)),
    "sep",
    item(T("Select all", "เลือกทั้งหมด"), "A", enabled && (rich ? field.textContent : field.value), command("selectAll")),
  ] };
}

function fileItems(row, T) {
  const name = row.querySelector("strong")?.textContent || T("file", "ไฟล์");
  const items = [];
  for (const proxy of row.querySelectorAll("[data-act]:enabled")) {
    const label = {
      "panel-attachment": T("Open ", "เปิด ") + name,
      "lf-open": T("Open ", "เปิด ") + name,
      "lf-reveal": T("Show in folder", "แสดงในโฟลเดอร์"),
      "ci-file-open": T("Open in default app", "เปิดในแอปเริ่มต้น"),
      "ci-file-reveal": T("Show in folder", "แสดงในโฟลเดอร์"),
      "ci-view": T("View image", "ดูรูปภาพ"),
      "ci-retry": T("Retry", "ลองอีกครั้ง"),
    }[proxy.dataset.act];
    if (label) items.push({ label, proxy, glyph: false });
  }
  return items;
}

export function conversationMenus(state, { T, mac, copy, announce }) {
  const files = ".ci-file, .ci-side-row, .ci-cell";
  const copyItem = (label, text, hint) => ({ label, glyph: false, hint, run: async () => {
    const ok = await copy(text);
    announce(ok ? T("Copied.", "คัดลอกแล้ว") : T("Could not copy.", "คัดลอกไม่ได้"), !ok);
  } });
  return [
    { match: '.conv-file[data-act="open-post-files"]', build: proxy => ({
      head: proxy.textContent, items: [{ label: T("Show in Files", "แสดงในไฟล์"), proxy, glyph: false }],
    }) },
    { match: '.chan-link[data-link], [data-local="open"][data-url], .lp-chip, a[href]', build(el) {
      const proxy = el.matches(".lp-chip") ? el.querySelector("[data-url]") : el;
      const url = proxy?.dataset.link || proxy?.dataset.url || proxy?.href;
      return url && { head: url, items: [
        { label: T("Open link", "เปิดลิงก์"), proxy, glyph: false },
        copyItem(T("Copy link", "คัดลอกลิงก์"), url),
      ] };
    } },
    { match: "#thread .chat-message[data-message]", build(el, event) {
      const message = channelThread(state, { id: state.taskId })?.find(m => m.id === el.dataset.message);
      if (message?.deleted) return null;
      const tools = [...el.querySelectorAll(".chat-tools [data-act], .thread-actions [data-act]")].filter(b =>
        !b.disabled && !b.closest(".mention") && b.dataset.act !== "session");
      const items = [];
      const seen = new Set();
      function add(proxy, title, hint) {
        if (!proxy) return;
        const key = proxy.dataset.act + ":" + (proxy.dataset.id || "");
        const label = (title || proxy.getAttribute("aria-label") || proxy.title || proxy.textContent).trim();
        if (!label || seen.has(key)) return;
        seen.add(key);
        items.push({ label, hint, proxy, glyph: false });
      }
      const tool = act => tools.find(b => b.dataset.act === act);
      add(tool("quote-message"), T("Reply", "ตอบกลับ"), "R");
      if (message?.body) items.push(copyItem(T("Copy text", "คัดลอกข้อความ"), message.body, mac ? "⌘ C" : "Ctrl C"));
      add(tool("chan-msg-link"));
      const rows = el.querySelectorAll(files);
      const row = event.target.closest(files) || rows[0];
      const actions = row && fileItems(row, T);
      if (actions?.length) {
        if (items.length) items.push("sep");
        items.push(...actions);
      }
      if (tool("chan-msg-pin")) items.push("sep");
      add(tool("chan-msg-pin"));
      // Keep existing read, move, edit, delete and task actions available.
      for (const b of tools) add(b);
      const head = [el.querySelector(".chat-head strong")?.textContent, el.querySelector(".chat-head time")?.textContent].filter(Boolean).join(" · ");
      const n = rows.length;
      return { head: head || T("Message", "ข้อความ"), sub: n ? T("Message with " + n + (n === 1 ? " file" : " files"), "ข้อความพร้อมไฟล์ " + n + " ไฟล์") : "", items };
    } },
    { match: files, build: row => ({ head: row.querySelector("strong")?.textContent, items: fileItems(row, T) }) },
  ];
}
