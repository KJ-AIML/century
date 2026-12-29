// The screen of a computer agents use (controller/colab.rs `colab.look`), as a tab of the right panel:
// watch it, take the mouse and keyboard and give them back, and copy files to and from it.
// The picture lives in one element that outlasts repaints; only the words around it are HTML.
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";
import { backendText } from "./backend-th.js";
import { computerFacts, screens, stopWord } from "./colab.js";
import { openTool, savePanels } from "./right-panel.js";

const T = (en, th) => (chatTh() ? th : en);
const WIDE = 1280, HIGH = 800, PASTE = 4000;
const known = (s, name) => (s.colab?.data?.computers || []).find((c) => c.name === name && c.use === "desk");
const button = (act, name, text, cls = "") => `<button type="button" class="button compact${cls}" data-act="${act}" data-id="${esc(name)}">${esc(text)}</button>`;

/** The tab's body. */
export function computerSurface(s, tab, now = Date.now()) {
  const name = tab.resource, c = known(s, name), seen = s.screen?.name === name ? s.screen : {};
  const mine = Boolean(c && seen.mine), who = seen.by || "";
  const empty = (text, role = "status") => `<div class="cs-empty" role="${role}">${icon("monitor", 18)}<p>${esc(text)}</p></div>`;
  let body, title = name;
  if (!s.colab?.data) body = empty(T("Connecting…", "กำลังเชื่อมต่อ…"));
  else if (!c) body = empty(T("This computer is no longer connected.", "เครื่องนี้ไม่ได้เชื่อมต่อแล้ว"));
  else if (c.state !== "online") body = c.error ? empty(backendText(c.error), "alert") : empty(c.step ? backendText(c.step) : T("Connecting…", "กำลังเชื่อมต่อ…"));
  else {
    title = mine ? T("You control the screen", "คุณคุมหน้าจออยู่") : who ? T(`${who} is using the screen`, `${who} กำลังใช้หน้าจอ`) : T("No one is using the screen", "ไม่มีใครใช้หน้าจออยู่");
    const note = mine ? T("Agents wait until you give the screen back. They see everything on it, so don't sign in to accounts you care about. Shift+Esc leaves the screen.", "เอเจนต์รอจนกว่าคุณจะคืนหน้าจอ และเห็นทุกอย่างบนจอนี้ อย่าล็อกอินบัญชีสำคัญ กด Shift+Esc เพื่อออกจากหน้าจอ")
      : T(`Take control and ${who || "agents"} ${who ? "waits" : "wait"} until you give the screen back. Agents see everything on this screen, so don't sign in to accounts you care about.`, `ถ้าคุณคุมหน้าจอ ${who || "เอเจนต์"} จะรอจนกว่าคุณจะคืน เอเจนต์เห็นทุกอย่างบนจอนี้ อย่าล็อกอินบัญชีสำคัญ`);
    body = `<div class="cs-screen${mine ? " is-mine" : ""}" data-screen-slot="${esc(name)}"></div>` +
      (seen.error ? `<p class="cs-error" role="alert">${esc(backendText(seen.error))}</p>` : "") + `<p class="cs-note">${esc(note)}</p>`;
  }
  const on = c?.state === "online";
  return `<div class="panel-tool cs" data-tool="computer" data-computer-tab="${esc(name)}"><div class="cs-head"><div class="cs-who"><h3>${esc(title)}</h3>` +
    (c ? `<small>${esc(computerFacts(c, now))}</small>` : "") + "</div>" +
    (c ? `<div class="cs-acts">${on ? button("cs-files", name, T("Files", "ไฟล์")) + button("cb-terminal", name, T("Open terminal", "เปิดเทอร์มินัล")) : ""}` +
      (c.state === "saving" ? "" : button("cb-stop", name, stopWord(c))) +
      (on ? button(mine ? "cs-give" : "cs-take", name, mine ? T("Give back", "คืนหน้าจอ") : T("Take control", "คุมหน้าจอ"), " primary") : "") + "</div>" : "") + `</div>${body}</div>`;
}

/** Computers with a screen in the panel's launcher (+). */
export function screenRows(s) {
  return screens(s).map((c) => ({ name: c.name, hint: T("Watch its screen", "ดูหน้าจอ") }));
}

const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** Files on it: folders to open, files to save here. */
export function filesDialog(s) {
  const d = s.dialog, up = d.path && d.path !== "/" ? d.path.replace(/\/[^/]*$/, "") || "/" : "";
  const label = d.path && d.home && (d.path + "/").startsWith(d.home + "/") ? "~" + d.path.slice(d.home.length) : d.path || "~";
  const at = (f) => (d.path === "/" ? "/" : d.path + "/") + f.name;
  const row = (f) => `<li>${icon(f.folder ? "folder" : "file", 15)}<span title="${esc(f.name)}">${esc(f.name)}</span>` +
    (f.folder ? `<button type="button" class="button compact" data-act="cs-folder" data-id="${esc(at(f))}" aria-label="${esc(T(`Open ${f.name}`, `เปิด ${f.name}`))}">${esc(T("Open", "เปิด"))}</button>`
      : `<small>${esc(size(f.size))}</small><button type="button" class="button compact" data-act="cs-save" data-id="${esc(at(f))}" aria-label="${esc(T(`Save ${f.name} here`, `เซฟ ${f.name} ลงเครื่องนี้`))}"${d.busy ? " disabled" : ""}>${esc(T("Save here…", "เซฟลงเครื่องนี้…"))}</button>`) + "</li>";
  return `<div class="modal-inner cs-files" data-dialog="computer-files"><div class="modal-head"><h2 id="modal-title">${esc(T(`Files on ${d.name}`, `ไฟล์บน ${d.name}`))}</h2>` +
    `<button type="button" class="icon-button" data-act="close-modal" title="${esc(T("Close", "ปิด"))}" aria-label="${esc(T("Close", "ปิด"))}">${icon("x")}</button></div>` +
    `<div class="cs-path">${up ? `<button type="button" class="button compact" data-act="cs-folder" data-id="${esc(up)}">${esc(T("Up", "ขึ้น"))}</button>` : ""}<bdi dir="ltr" class="mono">${esc(label)}</bdi></div>` +
    (!d.files ? `<p class="cs-note" role="status">${esc(d.error ? "" : T("Reading…", "กำลังอ่าน…"))}</p>`
      : d.files.length ? `<ul class="cs-list" data-scroll="cs-files">${d.files.map(row).join("")}</ul>` : `<p class="cs-note">${esc(T("No files here.", "ไม่มีไฟล์ในนี้"))}</p>`) +
    (d.more ? `<p class="cs-note">${esc(T("Only the first 500 are shown.", "แสดงเฉพาะ 500 รายการแรก"))}</p>` : "") +
    `<p class="cs-note" role="status">${esc(d.busy || (known(s, d.name)?.source === "vm" ? T("Files of up to 25 MB.", "ไฟล์ละไม่เกิน 25 MB") : T("Files of up to 25 MB. Everything on it is deleted when it stops.", "ไฟล์ละไม่เกิน 25 MB ทุกอย่างบนเครื่องจะหายเมื่อปิด")))}</p>` +
    `<div id="modal-error" class="form-error" role="alert"${d.error ? "" : " hidden"}>${esc(d.error ? backendText(d.error) : "")}</div>` +
    `<div class="modal-foot"><button type="button" class="button" data-act="cs-send"${d.files && !d.busy ? "" : " disabled"}>${esc(T("Send a file…", "ส่งไฟล์…"))}</button><button type="button" class="button primary" data-act="close-modal">${esc(T("Done", "เสร็จ"))}</button></div></div>`;
}

const NAMED = { Enter: "enter", Escape: "esc", Tab: "tab", Backspace: "backspace", Delete: "delete", ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  Home: "home", End: "end", PageUp: "pageup", PageDown: "pagedown", Insert: "insert" };
const SIGNS = { Minus: "minus", Equal: "equal", Comma: "comma", Period: "period", Slash: "slash", Space: "space", BracketLeft: "bracketleft", BracketRight: "bracketright" };
/** A key as the computer takes it, or "" for one that only types its own character. ⌘ works as Ctrl there. */
export function keyFor(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  // By place on the keyboard, so Ctrl+C is Ctrl+C with a Thai layout too.
  const key = NAMED[e.key] || (/^F\d{1,2}$/.test(e.key) ? e.key : ctrl ? /^Key([A-Z])$/.exec(e.code)?.[1].toLowerCase() || /^Digit(\d)$/.exec(e.code)?.[1] || SIGNS[e.code] || "" : "");
  return key ? [ctrl && "ctrl", e.altKey && "alt", e.shiftKey && "shift", key].filter(Boolean).join("+") : "";
}

/** app: { state, invoke, paint, openDialog, repaintDialog, announce, detailError, load } */
export function installComputerScreen(app) {
  const { state } = app;
  const box = document.createElement("div"), img = document.createElement("img"), keys = document.createElement("textarea");
  box.className = "cs-view";
  img.width = WIDE;
  img.height = HIGH;
  img.draggable = false;
  img.hidden = true;
  Object.assign(keys, { className: "cs-keys", autocomplete: "off", autocapitalize: "off", spellcheck: false });
  box.append(img, keys);
  let name = "", running = false, wanted = false, queue = [], sending = false, down = null, moved = 0, wheel = [0, 0], wheelAt = 0;
  const mine = () => Boolean(name && state.screen?.name === name && state.screen.mine);
  const slot = () => document.querySelector("#sheet[open] .work-panel:not([hidden]) [data-screen-slot]");

  function set(more) {
    const was = state.screen?.name === name ? state.screen : { name };
    const next = { ...was, ...more };
    if (["mine", "by", "error"].every((k) => (was[k] || "") === (next[k] || ""))) { state.screen = next; return; }
    state.screen = next;
    app.paint();
  }
  // One change of hands after the other, so a "give back" never overtakes the "take" before it.
  let turn = Promise.resolve(), turns = 0;
  function hold(on, of = name) {
    if (!on) { queue = []; wanted = false; }
    turns++;
    const change = turn.then(async () => {
      const done = await app.invoke("colab.hold", { name: of, on });
      if (!on) { if (of === name) set({ mine: false, by: "" }); return; }
      if (of !== name) { await app.invoke("colab.hold", { name: of, on: false }); return; } // The owner left meanwhile.
      if (done !== true) throw new Error(T("The screen did not change hands. Try again.", "เปลี่ยนมือไม่สำเร็จ ลองอีกครั้ง"));
      set({ mine: true, by: "" });
      wanted = true;
      keys.focus({ preventScroll: true });
    });
    turn = change.catch(() => {}).then(() => { turns++; });
    return change;
  }
  async function watch() {
    if (running) return;
    running = true;
    let after = 0, last = "";
    try {
      while (slot()) {
        if (last !== name) { last = name; after = 0; }
        // A hidden window shows nothing, but the screen stays the owner's.
        if (document.hidden && !mine()) { await new Promise((r) => setTimeout(r, 1000)); continue; }
        const asked = name, began = Date.now(), at = turns;
        try {
          const seen = await app.invoke("colab.look", { name: asked, after });
          if (asked !== name) continue;
          if (seen.jpg) { img.src = "data:image/jpeg;base64," + seen.jpg; img.hidden = false; }
          after = seen.n;
          // It may have been asked before the screen changed hands: the next one knows.
          if (at !== turns) { set({ error: seen.problem || "" }); continue; }
          if (mine() && !seen.mine) app.announce(T("The screen was given back, because you were away.", "คืนหน้าจอแล้ว เพราะคุณไม่ได้อยู่ที่หน้าจอนี้"));
          set({ mine: seen.mine === true, by: seen.by || "", error: seen.problem || "" });
        } catch (err) {
          if (asked !== name) continue;
          after = 0;
          set({ error: app.detailError(err) });
          await new Promise((r) => setTimeout(r, 2000));
        }
        await new Promise((r) => setTimeout(r, Math.max(30, 120 - (Date.now() - began))));
      }
    } finally { running = false; }
  }

  /** After each paint: the picture goes back in its place, or the screen is given back when it left the window. */
  function afterPaint() {
    const at = slot(), next = at?.dataset.screenSlot || "";
    if (name && next !== name) {
      if (mine()) {
        const left = name;
        hold(false, left).then(() => app.announce(T("You left the screen, so it was given back.", "คุณออกจากหน้าจอแล้ว จึงคืนให้เอเจนต์"))).catch(() => {});
      }
      state.screen = null;
      img.hidden = true;
      img.removeAttribute("src");
      wanted = false;
    }
    name = next;
    if (document.querySelector("#sheet[open] [data-computer-tab]") && !state.colab?.data) void app.load();
    if (!at) return;
    img.alt = T(`Screen of ${name}`, `หน้าจอของ ${name}`);
    keys.setAttribute("aria-label", T(`Keyboard of ${name}`, `คีย์บอร์ดของ ${name}`));
    keys.disabled = !mine();
    if (box.parentNode !== at) {
      at.append(box);
      if (wanted && mine() && !document.querySelector("#modal[open], #confirm")) keys.focus({ preventScroll: true });
    }
    void watch();
  }

  // ---- the owner's hands
  function act(a) {
    if (!mine()) return;
    const last = queue.at(-1);
    if (a.do === "move" && last?.do === "move") queue.pop();
    if (a.do === "type" && last?.do === "type") last.text += a.text;
    else queue.push(a);
    void send();
  }
  async function send() {
    if (sending) return;
    sending = true;
    try {
      while (queue.length) await app.invoke("colab.hands", { name, acts: queue.splice(0, 100) });
    } catch (err) {
      queue = [];
      app.announce(app.detailError(err), true);
    } finally { sending = false; }
  }
  const place = (e) => {
    const r = img.getBoundingClientRect(), in_ = (v, max) => Math.min(max - 1, Math.max(0, Math.round(v * max)));
    return { x: in_((e.clientX - r.left) / r.width, WIDE), y: in_((e.clientY - r.top) / r.height, HIGH) };
  };
  box.addEventListener("pointerdown", (e) => {
    if (!mine() || img.hidden) return;
    e.preventDefault();
    wanted = true;
    keys.focus({ preventScroll: true });
    box.setPointerCapture(e.pointerId);
    down = { ...place(e), button: ["left", "middle", "right"][e.button] || "left" };
  });
  box.addEventListener("pointerup", (e) => {
    if (!down) return;
    const from = down, to = place(e);
    down = null;
    if (from.button === "left" && Math.hypot(to.x - from.x, to.y - from.y) > 5) act({ do: "drag", x: from.x, y: from.y, toX: to.x, toY: to.y });
    else act({ do: "click", x: from.x, y: from.y, button: from.button, count: 1 });
  });
  box.addEventListener("pointercancel", () => { down = null; });
  box.addEventListener("pointermove", (e) => {
    if (down || !mine() || Date.now() - moved < 80) return;
    moved = Date.now();
    act({ do: "move", ...place(e) });
  });
  box.addEventListener("contextmenu", (e) => { if (mine()) e.preventDefault(); });
  box.addEventListener("wheel", (e) => {
    if (!mine()) return;
    e.preventDefault();
    wheel = [wheel[0] + e.deltaX, wheel[1] + e.deltaY];
    if (Date.now() - wheelAt < 60) return;
    const side = Math.abs(wheel[0]) > Math.abs(wheel[1]), by = side ? wheel[0] : wheel[1], steps = Math.min(15, Math.round(Math.abs(by) / 50));
    if (!steps) return;
    wheelAt = Date.now();
    wheel = [0, 0];
    act({ do: "scroll", ...place(e), direction: side ? (by > 0 ? "right" : "left") : by > 0 ? "down" : "up", steps });
  }, { passive: false });
  // Before every shortcut of the app: while the owner types there, keys belong to that computer.
  window.addEventListener("keydown", (e) => {
    if (e.target !== keys || !mine()) return;
    e.stopImmediatePropagation();
    if (e.isComposing) return;
    if (e.key === "Escape" && e.shiftKey) {
      e.preventDefault();
      wanted = false;
      document.querySelector('[data-act="cs-give"]')?.focus();
      return;
    }
    // Pasting types this device's clipboard: the text arrives as input below.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.code === "KeyV") return;
    const key = keyFor(e);
    if (key) { e.preventDefault(); act({ do: "key", keys: key }); }
    else if (e.metaKey || e.ctrlKey) e.preventDefault();
  }, true);
  const typed = () => {
    const text = keys.value;
    keys.value = "";
    if (!text) return;
    if (text.length > PASTE) app.announce(T(`Only the first ${PASTE} characters were typed. Send longer text as a file.`, `พิมพ์ให้เฉพาะ ${PASTE} ตัวแรก ข้อความยาวกว่านี้ให้ส่งเป็นไฟล์`), true);
    act({ do: "type", text: text.slice(0, PASTE) });
  };
  keys.addEventListener("input", (e) => { if (!e.isComposing) typed(); });
  keys.addEventListener("compositionend", typed);
  document.addEventListener("focusin", (e) => { if (!box.contains(e.target)) wanted = false; });

  // ---- files
  async function folder(path) {
    const d = state.dialog;
    Object.assign(d, { files: null, error: "" });
    app.repaintDialog();
    try { Object.assign(d, await app.invoke("colab.files", { name: d.name, path })); }
    catch (err) { d.error = app.detailError(err); }
    if (state.dialog === d) app.repaintDialog();
  }
  async function copy(op, path, busy, done) {
    const d = state.dialog;
    Object.assign(d, { busy, error: "" });
    app.repaintDialog();
    let ok = null;
    try { ok = await app.invoke(op, { name: d.name, path }); if (ok) app.announce(done); }
    catch (err) { d.error = app.detailError(err); }
    d.busy = "";
    if (state.dialog !== d) return;
    if (ok && op === "colab.send") await folder(d.path);
    else app.repaintDialog();
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="cs-"]');
    if (!b || b.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const id = b.dataset.id || "", what = b.dataset.act;
    if (what === "cs-take" || what === "cs-give") {
      b.disabled = true;
      hold(what === "cs-take").catch((err) => app.announce(app.detailError(err), true)).finally(() => { if (b.isConnected) b.disabled = false; });
    } else if (what === "cs-files") {
      app.openDialog({ type: "computer-files", name: id });
      void folder("~");
    } else if (what === "cs-folder") void folder(id);
    else if (what === "cs-save") void copy("colab.save", id, T("Copying…", "กำลังคัดลอก…"), T("Saved on this device.", "เซฟลงเครื่องนี้แล้ว"));
    else if (what === "cs-send") void copy("colab.send", state.dialog.path, T("Sending…", "กำลังส่ง…"), T("Sent.", "ส่งแล้ว"));
    else if (what === "cs-open") {
      if (!app.openChannel()) { app.announce(T("Open a channel of this Space first, then choose it from + in the right panel.", "เปิดช่องใน Space นี้ก่อน แล้วเลือกจาก + ในแผงขวา"), true); return; }
      state.inspectorOpen = true;
      openTool(state, "computer", id, id);
      savePanels(state);
      app.paint();
    }
  }, true);
  return { afterPaint };
}
