import { activeRelay } from "./space-relay.js";
// P5. The panel only selects content already available through the scoped preview APIs.
// Drafts and crops stay in memory. Only the explicit Comment action can upload bytes.
import { chatTh } from "./chat-th.js";
import { esc, icon } from "./visuals.js";
import { separatorFor } from "./csv-preview.js";
import { fileView, reloadFile } from "./file-preview.js";
import { activeSurface, openTool, panelOf, savePanels } from "./right-panel.js";
import { reviewOf, openReview, loadFile, sectionRows } from "./review-diff.js";

const tr = (en, th) => chatTh() ? th : en;
const bounded = x => Math.min(1, Math.max(0, x));
export function region(box, a, b) {
  if (!(box.width > 0 && box.height > 0)) return null;
  const [x, right] = [a, b].map(p => bounded((p.x - box.left) / box.width)).sort((x,y) => x-y);
  const [y, bottom] = [a, b].map(p => bounded((p.y - box.top) / box.height)).sort((x,y) => x-y);
  return (right-x)*box.width >= 2 && (bottom-y)*box.height >= 2 ? { x, y, w: Math.min(1-x,right-x), h: Math.min(1-y,bottom-y) } : null;
}

// Only shared attachments have a public digest. Private matches stay device-local.
export async function anchorDigest(data, taskId) {
  const hash = await digest(data);
  if (data.attachmentId) return hash;
  const name = "century-anchor-v2:" + taskId;
  let stored = localStorage.getItem(name);
  if (!stored) {
    // Public key identifier (64 bits) and an independent local secret (256 bits).
    stored = crypto.randomUUID().replaceAll("-","").slice(-16) + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    localStorage.setItem(name, stored);
  }
  const secret = stored.slice(16);
  const key = await crypto.subtle.importKey("raw", bytes(secret), {name:"HMAC", hash:"SHA-256"}, false, ["sign"]);
  const tag = await crypto.subtle.sign("HMAC", key, bytes(hash));
  return stored.slice(0,16) + Array.from(new Uint8Array(tag), n => n.toString(16).padStart(2,"0")).join("").slice(0,48);
}

export function attachmentLabel(name) {
  return String(name || "").replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,"_").trim().replace(/[. ]+$/g,"") || "attachment";
}

function imageBox(img) {
  const r = img.getBoundingClientRect();
  const scale = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
  const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
  return { width, height, left: r.left + (r.width-width)/2, top: r.top + (r.height-height)/2 };
}

function crop(img, { x, y, w, h }) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const left = Math.floor(x*W), top = Math.floor(y*H);
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(W, Math.ceil((x+w)*W)) - left;
  canvas.height = Math.min(H, Math.ceil((y+h)*H)) - top;
  canvas.getContext("2d").drawImage(img, -left, -top);
  return canvas.toDataURL("image/png").split(",")[1];
}

const bytes = text => new TextEncoder().encode(text);
const base64 = text => {
  let raw = "";
  for (const byte of bytes(text)) raw += String.fromCharCode(byte);
  return btoa(raw);
};
export async function digest(data) {
  if (data.contentHash) return data.contentHash;
  const raw = data.dataUrl ? Uint8Array.from(atob(data.dataUrl.split(",")[1]), c => c.charCodeAt(0))
    : bytes(data.text ?? JSON.stringify(data.hunks));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", raw)), n => n.toString(16).padStart(2,"0")).join("");
}

export function excerpt(data, { side, startLine, endLine }) {
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 ||
      endLine < startLine || endLine-startLine >= 100) return null;
  const lines = new Map();
  if (side) {
    for (const h of data.hunks || []) for (const l of h.lines || []) lines.set(side === "old" ? l.o : l.n, l.s);
  } else data.text.replace(/\r\n?/g, "\n").split("\n").forEach((line,i) => lines.set(i+1,line));
  const selected = [];
  for (let i=startLine; i<=endLine; i++) {
    if (typeof lines.get(i) !== "string") return null;
    selected.push(lines.get(i));
  }
  return selected.join("\n");
}

export function commentsAvailable(s) {
  return !s.data?.desktopHosts?.some(h => h.taskId === s.taskId) &&
    !s.data?.teamLinks?.some(l => l.taskId === s.taskId && l.anchorVersion !== 1);
}

function source(s) {
  if (!commentsAvailable(s)) return;
  const tab = panelOf(s).tabs.find(t => t.key === activeSurface(s));
  if (!tab || !s.inspectorOpen) return;
  if (tab.tool === "review") {
    const st = reviewOf(s);
    if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(st.data?.head?.oid || "") &&
        st.file?.hunks?.length && st.sel && st.fileKey === st.sel.section + "\0" + st.sel.path)
      return { kind: "diff", path: st.sel.path, data: st.file, commit: st.data.head?.oid, st };
  } else if (tab.tool === "file") {
    const v = fileView(s,tab), data = v?.data;
    if (data?.private || v?.editing || v?.dirty) return;
    if (data?.state === "ok" && (data.kind === "image" || typeof data.text === "string"))
      return { kind: data.kind === "image" ? "image" : "code", path: data.attachmentId ? attachmentLabel(data.path) : tab.resource, data };
  }
}

const lineSelector = ".fp-line, .rv-no";
function numberOf(node) {
  if (node.dataset.n) return { n: Number(node.dataset.n) };
  const half = node.closest(".rv-half");
  const old = half ? !half.previousElementSibling : !node.previousElementSibling;
  return { n: Number(node.textContent), side: old ? "old" : "new" };
}

export function installPanelComments({ state: s, invoke, paint, refresh }) {
  let draft, drag, pending;
  const root = () => document.querySelector("#sheet .work-panel");
  const current = d => d && d.taskId === s.taskId && source(s)?.data === d.data;
  const parent = id => s.threadFor === s.taskId && (s.thread.find(m => m.id === id && !m.deleted) ||
    s.thread.find(m => !m.deleted && m.quotePreview?.taskId === s.taskId && m.quotePreview.id === id && !m.quotePreview.deleted)?.quotePreview);
  function clear() {
    root()?.querySelectorAll(".pc-box, .pc-mark").forEach(el => el.remove());
    root()?.querySelectorAll(".pc-selected, .pc-first").forEach(el => el.classList.remove("pc-selected","pc-first"));
  }
  function cancel() { draft = pending = drag = null; clear(); }
  function select(src, range, origin) {
    if (!src || draft?.busy) return;
    const keep = current(draft) && !draft.highlight;
    draft = { ...src, taskId: s.taskId, range, origin, body: keep ? draft.body : "" };
    pending = null;
    render(true);
  }
  function line(el, extend) {
    const src = source(s), { n, side } = numberOf(el);
    if (!src || !n) return;
    const origin = extend && current(draft) && draft.range.side === side ? draft.origin || n : n;
    const range = { startLine: Math.min(origin,n), endLine: Math.max(origin,n), ...(side ? { side, commit: src.commit } : {}) };
    if (excerpt(src.data,range) !== null) select(src,range,origin);
  }
  function markImage(img, range) {
    const outer = img.parentElement, r = outer.getBoundingClientRect(), box = imageBox(img);
    const mark = document.createElement("div");
    mark.className = "pc-mark";
    Object.assign(mark.style, { left: box.left-r.left+box.width*range.x+"px", top: box.top-r.top+box.height*range.y+"px",
      width: box.width*range.w+"px", height: box.height*range.h+"px" });
    outer.querySelector(".pc-mark")?.remove();
    outer.append(mark);
    return mark;
  }

  function render(focus = false) {
    const host = root(), d = draft;
    if (!host || !current(d)) { clear(); return; }
    const previous = host.querySelector(".pc-box");
    if (!focus && previous?.draft === d) return;
    clear();
    const r = d.range, image = d.kind === "image", diff = d.kind === "diff";
    let title, hint, last, mark;
    const task = s.data.tasks.find(t => t.id === s.taskId);
    const binding = s.data.localSpaces?.channels?.find(c => c.localTaskId === d.taskId);
    const name = s.spaceDetail?.channels?.find(c => c.id === binding?.channelId)?.name;
    const destination = name ? "# " + name : task?.title?.split(" · ")[0] || tr("this conversation","บทสนทนานี้");
    if (image) {
      const img = host.querySelector(".fp-image img");
      if (!img?.naturalWidth) return;
      mark = markImage(img,r);
      title = tr("Comment on region", "แสดงความคิดเห็นในบริเวณ") + " · " + mark.offsetWidth + " × " + mark.offsetHeight;
      hint = tr("Posts to " + destination + " as a reply, with this crop attached.", "ตอบกลับใน " + destination + " พร้อมแนบภาพส่วนนี้");
    } else {
      for (const el of host.querySelectorAll(lineSelector)) {
        const { n, side } = numberOf(el);
        if (side !== r.side || n < r.startLine || n > r.endLine) continue;
        last = el.closest(".rv-line") || el;
        (el.closest(".rv-half") || last).classList.add("pc-selected");
        if (n === r.startLine) { mark = last; if (!diff) last.classList.add("pc-first"); }
      }
      if (!last) return;
      const span = r.startLine + (r.endLine === r.startLine ? "" : "–" + r.endLine);
      title = (diff ? tr("You   on line ", "คุณ   ที่บรรทัด ") :
        tr(r.startLine === r.endLine ? "Comment on line " : "Comment on lines ", "แสดงความคิดเห็นที่บรรทัด ")) + span;
      hint = diff ? tr("Posts to " + destination + ", quoting the line.", "โพสต์ใน " + destination + " โดยอ้างอิงบรรทัดนี้") :
        tr("Shift-click a line number to extend the range.", "กด Shift แล้วคลิกเลขบรรทัดเพื่อขยายช่วง");
    }
    if (d.highlight) {
      if (!d.mark?.isConnected) mark?.scrollIntoView({block:"center"});
      d.mark = mark;
      return;
    }
    const box = document.createElement("div");
    box.draft = d;
    box.className = "pc-box pc-" + d.kind;
    box.innerHTML = '<label><span>' + (diff ? '<i></i>' : icon("chat",12)) + esc(title) +
      '</span><textarea rows="' + (image ? 2 : 1) + '" maxlength="4000" placeholder="' +
      esc(tr(image ? "Add a comment…" : "Ask something about these lines…", image ? "เพิ่มความคิดเห็น…" : "ถามเกี่ยวกับบรรทัดเหล่านี้…")) +
      '"></textarea></label><footer><small>' + esc(hint) + '</small><button type="button" class="pc-cancel">' + tr("Cancel","ยกเลิก") +
      '</button><button type="button" class="pc-send">' + tr("Comment","แสดงความคิดเห็น") + '</button></footer>';
    if (d.preview) preview(d,box,destination);
    else if (d.error) {
      box.classList.add("pc-error");
      const chip = document.createElement("div");
      chip.className = "pc-chip";
      const label = image ? tr("crop ","ส่วนที่เลือก ") + d.dimensions :
        tr("lines ","บรรทัด ") + r.startLine + "–" + r.endLine;
      chip.innerHTML = (image && d.fileData ? '<img alt="" src="data:image/png;base64,' + d.fileData.dataBase64 + '">' : icon("chat",14)) +
        '<span>' + esc(d.path.split("/").pop() + " · " + label) + '</span><button type="button" aria-label="' +
        tr("Remove quote","นำข้อความอ้างอิงออก") + '">' + icon("x",12) + '</button>';
      chip.querySelector("button").onclick = cancel;
      box.querySelector("textarea").before(chip);
      box.querySelector("footer").insertAdjacentHTML("beforebegin",'<p class="pc-failure" role="alert">' + icon("alert",14) +
        (d.edit ? tr("Your first version was posted. Post this edit as a new comment?", "โพสต์ข้อความแรกแล้ว ต้องการโพสต์ฉบับแก้ไขเป็นความคิดเห็นใหม่ไหม") :
         tr("Couldn't post. Your comment and quote are kept.", "โพสต์ไม่ได้ เก็บความคิดเห็นและข้อความอ้างอิงไว้แล้ว")) + '</p>');
      box.querySelector("footer small").remove();
      box.querySelector(".pc-cancel").remove();
      box.querySelector(".pc-send").innerHTML = d.edit ? tr("Post as new","โพสต์ใหม่") : icon("refresh",14) + tr("Retry","ลองอีกครั้ง");
      const copy = document.createElement("button");
      copy.type = "button"; copy.innerHTML = icon("copy",14) + tr("Copy text","คัดลอกข้อความ");
      copy.onclick = () => navigator.clipboard.writeText(d.body);
      box.querySelector("footer").prepend(copy);
    }
    if (image) {
      mark.after(box);
      const y = mark.offsetTop + mark.offsetHeight;
      box.style.top = Math.max(0,Math.min(y+(d.preview || d.error ? 12 : 8),box.parentNode.clientHeight-box.offsetHeight-8)) + "px";
    } else if (diff) last.after(box);
    else host.querySelector(".fp-body").append(box);
    if (d.preview) {
      if (focus) box.querySelector(".pc-send").focus({preventScroll:true});
      return;
    }
    const input = box.querySelector("textarea"), button = box.querySelector(".pc-send");
    input.value = d.body;
    input.oninput = () => { d.body = input.value; d.consented = false; };
    input.disabled = button.disabled = d.busy || false;
    if (!d.error) box.querySelector(".pc-cancel").onclick = cancel;
    button.onclick = () => send(d,box);
    if (focus) {
      if (!image) box.scrollIntoView({block:"nearest"});
      input.focus({preventScroll:true});
    }
  }

  function preview(d,box,destination) {
    const image = d.kind === "image", r = d.range;
    box.classList.add("pc-consent");
    const note = image ? tr("This picture is only on this device.", "รูปภาพนี้อยู่ในอุปกรณ์นี้เท่านั้น")
      : tr("This file is only on this device.", "ไฟล์นี้อยู่ในอุปกรณ์นี้เท่านั้น");
    const label = image ? tr("crop ","ส่วนที่เลือก ") + d.dimensions : tr("lines ","บรรทัด ") + r.startLine + "–" + r.endLine;
    box.innerHTML = '<h4>' + icon("shield",14) + esc(tr("Share this with ","แชร์กับ ") + destination + "?") +
      '</h4><p>' + note + tr(" This is exactly what will be posted:", " ข้อความและส่วนที่จะแชร์") +
      '</p><div class="pc-preview">' + esc(d.body.trim()) +
      (image ? '<img alt="' + esc(label) + '" src="data:image/png;base64,' + d.fileData.dataBase64 + '">' :
        '<pre translate="no">' + esc(d.lines) + '</pre>') + '<small>' + esc(d.path + " · " + label) +
      '</small></div><p>' + tr("Only this excerpt is posted. The rest of the file stays on this device.", "โพสต์เฉพาะส่วนที่เลือก ส่วนอื่นของไฟล์จะอยู่ในอุปกรณ์นี้เท่านั้น") +
      '</p><footer><button type="button" class="pc-cancel">' + tr("Cancel","ยกเลิก") +
      '</button><button type="button" class="pc-send">' + tr("Share and post","แชร์และโพสต์") + '</button></footer>';
    box.querySelector(".pc-cancel").onclick = () => { d.preview = false; render(true); };
    box.querySelector(".pc-send").onclick = () => send(d,box);
  }

  async function send(d,box) {
    if (!current(d) || d.busy || !d.body.trim()) return;
    const taskId = d.taskId;
    d.busy = true;
    box.querySelectorAll("button,textarea").forEach(b => b.disabled = true);
    function committed(saved) {
      if (!saved || !d.snapshot || saved.quoteOf !== d.snapshot || !saved.anchor) return false;
      if (saved.body !== d.body.trim()) {
        d.edit = d.error = true;
        d.snapshot = d.file = null;
        d.consented = false;
      } else if (draft === d) cancel();
      return true;
    }
    async function alreadyPosted() {
      if (!d.snapshot) return false;
      try { await refresh(); } catch { return false; }
      return s.taskId === taskId && s.threadFor === taskId &&
        committed(s.thread.find(m => m.quoteOf === d.snapshot && m.anchor));
    }
    try {
      if (d.error && await alreadyPosted()) return;
      if (activeRelay(s)?.revoked) throw Error("Unavailable");
      const anchor = { version:1, kind:d.kind, path:d.path, ...d.range, contentHash:await anchorDigest(d.data, taskId) };
      if (!current(d) || draft !== d) return;
      if (!d.fileData) {
        if (d.kind === "image") {
          const mark = root().querySelector(".pc-mark");
          d.dimensions = mark.offsetWidth + " × " + mark.offsetHeight;
          d.fileData = {name:"region.png", mime:"image/png", dataBase64:crop(root().querySelector(".fp-image img"),d.range)};
        } else {
          d.lines = excerpt(d.data,d.range).split("\n").map((line,i) => (i+d.range.startLine)+"  "+line).join("\n");
          d.fileData = {name:"lines.txt", mime:"text/plain", dataBase64:base64(d.lines+"\n")};
        }
      }
      const original = d.data.messageId;
      if (!original && !d.preview && !d.consented) {
        d.preview = true;
        return;
      }
      if (original) {
        if (!parent(original)?.attachments?.some(f => f.id === d.data.attachmentId)) throw Error("Unavailable");
        anchor.attachmentId = d.data.attachmentId;
      } else {
        d.consented = true;
        d.snapshot ||= crypto.randomUUID();
        d.edit = false;
      }
      d.preview = false;
      d.file ||= await invoke("attachment.add",{taskId,...d.fileData,excerpt:!original,excerptPost:d.snapshot});
      if (!current(d) || draft !== d || activeRelay(s)?.revoked || (original && !parent(original))) throw Error("Unavailable");
      const saved = await invoke("message.post",{ taskId, kind:"note", quoteOf:original || d.snapshot, anchor, body:d.body.trim(),
        ...(original ? { attachments:[d.file.id] } : { excerptId:d.file.id }) });
      if (!committed(saved) && draft === d) cancel();
      await refresh();
    } catch {
      if (d.snapshot && d.file) {
        if (await alreadyPosted()) return;
        try { await invoke("attachment.unstage",{taskId,id:d.file.id}); } catch { /* receipt expires */ }
        d.file = null;
      }
      d.error = true;
    } finally {
      d.busy = false;
      if (current(d) && draft === d) render(true);
    }
  }
  function jump(message) {
    cancel();
    const a = message?.anchor, post = parent(message?.quoteOf);
    if (!a) return;
    const resource = a.attachmentId ? "attachment:"+message.quoteOf+":"+a.attachmentId : a.path;
    s.inspectorOpen = true;
    const key = a.kind === "diff" ? "review:" : "file:"+resource;
    pending = { taskId:s.taskId, anchor:a, key, message, post };
    if (a.kind === "diff") {
      openReview(s,post?.sessionId || "");
      // A cached patch can outlive HEAD. Resolve the current tip before highlighting.
      Object.assign(reviewOf(s),{ key:"", data:null, file:null, loading:false });
    }
    else {
      reloadFile(s,resource);
      openTool(s,"file",resource,a.path.split("/").pop());
      savePanels(s);
    }
    paint();
  }

  async function fallback(p, reason) {
    const host = root()?.querySelector(".file-view, .review-tool");
    if (!host || p !== pending) return;
    p.reason = reason;
    if (host.querySelector(".pc-excerpt, .pc-warning")) return;
    const bar = document.createElement("div");
    bar.className = "pc-warning";
    bar.setAttribute("role","status");
    const header = host.querySelector(".fp-bar");
    if (reason === "stale") {
      const meta = header.querySelector(".fp-meta");
      if (meta) meta.textContent = tr("Current version", "เวอร์ชันปัจจุบัน");
      bar.innerHTML = icon("alert",14) + '<span>' + tr("This file changed after the comment. Showing the current version. The quoted lines may have moved.", "ไฟล์เปลี่ยนหลังจากแสดงความคิดเห็น กำลังแสดงเวอร์ชันปัจจุบัน ตำแหน่งเดิมอาจเปลี่ยนไป") +
        '</span><button type="button">' + icon("eye",14) + tr("Show quoted excerpt","แสดงส่วนที่อ้างอิง") + '</button>';
      bar.querySelector("button").onclick = () => { bar.remove(); fallback(p,"excerpt"); };
      header.after(bar);
      return;
    }
    const pane = document.createElement("div");
    pane.className = "pc-excerpt";
    const crumbs = document.createElement("div");
    crumbs.className = "fp-bar";
    crumbs.innerHTML = '<span class="fp-crumbs">' + p.anchor.path.split("/").map(part => '<span>' + esc(part) + '</span>').join(icon("right",11)) + '</span>';
    host.replaceChildren(crumbs);
    if (reason === "gone") {
      bar.innerHTML = icon("alert",14) + tr("That commit is no longer on this device. Showing the quoted excerpt only.", "ไม่พบคอมมิตนี้ในอุปกรณ์ แสดงเฉพาะส่วนที่อ้างอิง");
      host.append(bar);
    }
    if (reason === "access") pane.innerHTML = '<div class="pc-unavailable"><span class="fp-state-mark">' + icon("alert",18) +
      '</span><h3>' + tr("You can't open this file here","เปิดไฟล์นี้บนอุปกรณ์นี้ไม่ได้") + '</h3><p>' +
      tr("Only the quoted excerpt was shared. The original file isn't available on this device.", "แชร์เฉพาะส่วนที่อ้างอิง อุปกรณ์นี้ไม่มีสิทธิ์เข้าถึงไฟล์ต้นฉบับ") + '</p></div>';
    const read = document.createElement("article");
    read.className = "pc-read";
    const a = p.anchor;
    const label = a.kind === "diff" ? tr("commit ","คอมมิต ") + a.commit.slice(0,7) :
      a.kind === "image" ? tr("crop","ส่วนที่เลือก") : tr("lines ","บรรทัด ") + a.startLine + "–" + a.endLine;
    read.innerHTML = '<h4>' + icon("chat",12) + esc(tr("Quoted excerpt","ส่วนที่อ้างอิง") + " · " + a.path.split("/").pop() + " · " + label) +
      '<small>' + tr("Read only","อ่านอย่างเดียว") + '</small></h4>';
    pane.append(read);
    host.append(pane);
    const file = (p.anchor.attachmentId ? p.message : p.post)?.attachments?.[0];
    if (!file || activeRelay(s)?.revoked) return;
    try {
      const r = await invoke("attachment.get",{taskId:p.taskId,id:file.id,dataUrl:true});
      if (p !== pending || !pane.isConnected || activeRelay(s)?.revoked) return;
      if (/^data:image\/png;base64,/.test(r.dataUrl)) {
        const img = document.createElement("img");
        img.src = r.dataUrl; img.alt = p.anchor.path; read.append(img);
      } else if (typeof r.text === "string") {
        const pre = document.createElement("pre");
        for (const line of r.text.trimEnd().split("\n").slice(0,100)) {
          const parts = /^(\d{1,8})  (.*)$/.exec(line);
          const row = document.createElement("span");
          if (parts) {
            const number = Number(parts[1]);
            const gutter = document.createElement("b");
            gutter.textContent = parts[1];
            row.append(gutter,parts[2]);
            if (number >= a.startLine && number <= a.endLine) row.className = "pc-quoted";
          } else row.textContent = line;
          pre.append(row);
        }
        read.append(pre);
      }
    } catch { /* Never substitute current bytes for an unavailable excerpt. */ }
  }

  async function restore(p) {
    if (p.taskId !== s.taskId || activeSurface(s) !== p.key) { pending = null; return; }
    if (p.loading) return;
    if (activeRelay(s)?.revoked) return fallback(p,"access");
    if (p.reason) return fallback(p,p.reason);
    const a = p.anchor;
    if (!a.attachmentId) {
      const key = localStorage.getItem("century-anchor-v2:" + p.taskId);
      if (!key || !a.contentHash.startsWith(key.slice(0,16))) return fallback(p,"excerpt");
    }
    if (a.kind === "diff") {
      const st = reviewOf(s);
      if (!st.data && !st.picking && !root()?.querySelector(".rv-pick")) return;
      if (!st.data?.ok || st.data.head?.oid !== a.commit) return fallback(p,"gone");
      const section = ["committed","staged","unstaged","untracked"].find(k =>
        !p.checked?.has(k) && sectionRows(st.data,k).some(f => f.path === a.path));
      if (!section) return fallback(p,"gone");
      if (st.sel?.path !== a.path || st.sel.section !== section) {
        st.sel = {section,path:a.path};
        return loadFile(s);
      }
      if (st.file && !st.file.hunks?.length) return fallback(p,"gone");
    } else {
      const tab = panelOf(s).tabs.find(t => t.key === p.key), view = tab && fileView(s,tab);
      if (view?.status !== "done") return;
      if (view.data.state !== "ok") return fallback(p,"access");
      if ((view.data.kind === "markdown" || separatorFor(view.data.path || tab.resource)) && view.format !== "source") { view.format = "source"; paint(); return; }
    }
    const src = source(s);
    if (!src || src.path !== a.path || src.kind !== a.kind) return fallback(p,"access");
    p.loading = true;
    const hash = await anchorDigest(src.data, p.taskId);
    p.loading = false;
    if (p !== pending || !current({...src,taskId:p.taskId})) return;
    if (hash !== a.contentHash) {
      if (a.kind !== "diff") return fallback(p,"stale");
      // The same path can occur in more than one section. Only highlight an exact patch.
      (p.checked ||= new Set()).add(src.st.sel.section);
      return restore(p);
    }
    pending = null;
    draft = { ...src, taskId:s.taskId, range:a, highlight:true };
    render();
  }
  document.addEventListener("pointerdown", e => {
    const img = e.target.closest("#sheet .fp-image > img");
    if (!commentsAvailable(s) || !img?.naturalWidth || e.button !== 0 || draft?.busy) return;
    e.preventDefault();
    img.setPointerCapture(e.pointerId);
    drag = {img, id:e.pointerId, start:{ x:e.clientX, y:e.clientY }};
    clear();
  });
  function pointer(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const {img,start} = drag;
    const r = region(imageBox(img),start,{ x:e.clientX, y:e.clientY });
    if (e.type === "pointerup") {
      drag = null;
      if (r) select(source(s),r); else render();
    } else if (r) markImage(img,r);
  }
  document.addEventListener("pointermove",pointer);
  document.addEventListener("pointerup",pointer);
  document.addEventListener("pointercancel", () => { if (drag) { drag = null; render(); } });
  document.addEventListener("click", e => {
    const jumpButton = e.target.closest('#sheet [data-act="jump-anchor"]');
    if (jumpButton) {
      e.stopPropagation();
      jump(parent(jumpButton.dataset.id));
    }
    const el = e.target.closest(lineSelector);
    if (el && root()?.contains(el)) line(el,e.shiftKey);
  },true);
  document.addEventListener("keydown", e => {
    if (!commentsAvailable(s)) return;
    if (!root()?.contains(e.target)) return;
    if (e.key === "Escape" && draft) { e.preventDefault(); e.stopImmediatePropagation(); cancel(); return; }
    if (e.target.matches(lineSelector) && ["Enter"," "].includes(e.key)) {
      e.preventDefault(); line(e.target,e.shiftKey);
    }
    if (!e.target.matches(".fp-image img") || !e.key.startsWith("Arrow")) return;
    e.preventDefault();
    const r = current(draft) && !draft.highlight ? {...draft.range} : {x:.25,y:.25,w:.25,h:.25};
    const horizontal = ["ArrowLeft","ArrowRight"].includes(e.key);
    const pos = horizontal ? "x" : "y", size = horizontal ? "w" : "h";
    const delta = ["ArrowLeft","ArrowUp"].includes(e.key) ? -.02 : .02;
    if (e.shiftKey) r[size] = Math.min(1-r[pos],Math.max(.02,r[size]+delta));
    else r[pos] = Math.max(0,Math.min(1-r[size],r[pos]+delta));
    select(source(s),r);
    e.target.focus();
  },true);
  document.addEventListener("load", e => { if (e.target.matches?.(".fp-image img")) render(); },true);
  const resize = new ResizeObserver(entries => {
    if (current(draft) && draft.kind === "image" && entries.some(x => x.target.isConnected)) {
      const img = root()?.querySelector(".fp-image img");
      if (img?.naturalWidth) markImage(img,draft.range);
    }
  });
  let observed, wasEnabled;
  return () => {
    const host = root();
    if (!host) return;
    const surface = host.querySelector(".fp-body, .rv-diff");
    const enabled = commentsAvailable(s);
    surface?.classList.toggle("pc-disabled",!enabled);
    const guide = host.querySelector(".pc-guide");
    if (guide) guide.hidden = !enabled;
    if (surface !== observed || wasEnabled !== enabled) {
      observed = surface;
      wasEnabled = enabled;
      resize.disconnect();
      const img = host.querySelector(".fp-image img");
      if (img) {
        img.tabIndex = enabled ? 0 : -1;
        resize.observe(img);
      }
      const available = !!source(s);
      for (const el of host.querySelectorAll(lineSelector)) {
        if (numberOf(el).n) el.tabIndex = available ? 0 : -1;
      }
    }
    if (pending) void restore(pending);
    else if (draft && !drag) render();
  };
}
