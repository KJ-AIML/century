import MarkdownIt from "./assets/markdown-it/markdown-it.js";
import { btn, esc, icon, time } from "./visuals.js";
import * as sk from "./skeleton.js";
import { agentFace } from "./faces.js";
import { T } from "./chat-th.js";

const parser = new MarkdownIt({ html: false, linkify: false, breaks: true });
// Provider messages are documents. References remain readable offline and do
// not navigate the desktop window or load remote media while reviewing text.
parser.renderer.rules.link_open = (tokens, i) =>
  '<span class="reader-ref" title="' + esc(tokens[i].attrGet("href")) + '">';
parser.renderer.rules.link_close = () => "</span>";
parser.renderer.rules.image = (tokens, i) =>
  '<span class="reader-ref" title="' + esc(tokens[i].attrGet("src")) + '">' +
    esc(tokens[i].content || tokens[i].attrGet("src")) + "</span>";
parser.renderer.rules.table_open = () => '<div class="reader-table"><table>';
parser.renderer.rules.table_close = () => '</table></div>';

export function markdown(text) {
  return '<div class="reader-markdown">' + parser.render(String(text ?? "")) + "</div>";
}

// Live snapshots recreate rows even when their Markdown is unchanged.
const previews = new Map();
const previewBudget = 2_000_000;
let previewChars = 0;
export function inlineMarkdown(text) {
  const body = String(text ?? "");
  const cached = previews.get(body);
  if (cached !== undefined) return cached;
  const html = markdown(body);
  const cost = body.length + html.length;
  if (cost > previewBudget) return html;
  while (previews.size >= 512 || previewChars + cost > previewBudget) {
    const [oldBody, oldHtml] = previews.entries().next().value;
    previews.delete(oldBody);
    previewChars -= oldBody.length + oldHtml.length;
  }
  previews.set(body, html);
  previewChars += cost;
  return html;
}

const sizes = [15, 17, 20, 24];
export function readingSize(value) {
  return sizes.includes(Number(value)) ? Number(value) : 15;
}

export function readingSizeOptions(size) {
  return sizes.map(n => '<option value="' + n + '"' +
    (n === size ? ' selected' : '') + '>' + n + ' px</option>').join('');
}

export function isReader(dialog) {
  return dialog?.type === "approval" || dialog?.type === "read-message";
}

export function readingPanel(state, { kind, title, person, context, createdAt, body, status = "", actions = "" }) {
  const d = state.dialog;
  const approval = d.type === "approval";
  const format = d.format || (approval ? "source" : "markdown");
  const size = readingSize(state.readerSize);
  const formats = [["markdown","Markdown"],["source",T("Original","ต้นฉบับ")]].map(([value,label]) =>
    btn(label,"reader-format",{cls:"reader-mode",attrs:'data-format="' + value + '" aria-pressed="' + (format === value) + '"'})
  ).join("");
  const origin = [person ? agentFace(person, "tiny") + "<strong>" + esc(person.name) + "</strong>" : "",
    ...context.filter(Boolean).map(value => "<span>" + esc(value) + "</span>"),
    createdAt ? "<time>" + esc(time(createdAt)) + "</time>" : ""
  ].filter(Boolean).join('<i aria-hidden="true">·</i>');
  const modeButton = btn(state.readerExpanded ? T("Restore","ย่อกลับ") : T("Expand","ขยาย"),"reader-expand",{
    cls:"reader-expand",glyph:state.readerExpanded ? "restore" : "maximize",
    attrs:'aria-pressed="' + Boolean(state.readerExpanded) + '"'
  });
  d.sourceText = null;
  let content;
  if (d.readError) {
    content = '<div class="reader-empty" role="alert"><p>' + esc(d.readError) + '</p>' +
      btn(T("Try again","ลองอีกครั้ง"),"retry-reader",{cls:"button"}) + "</div>";
  } else if (body == null) {
    content = sk.region(T("Loading full text…","กำลังโหลดข้อความทั้งหมด…"), '<div class="sk-doc reader-skeleton">' + sk.paragraph(["100%", "100%", "50%"]) +
      sk.paragraph(["100%", "100%", "38%"]) + sk.paragraph(["100%", "100%", "58%"]) + "</div>", { tone: "surface" });
  } else if (!body) {
    content = '<p class="reader-empty">' + T("No additional details were supplied.","ไม่มีรายละเอียดเพิ่มเติม") + '</p>';
  } else if (format === "source") {
    d.sourceText = body;
    content = '<pre class="reader-source"></pre>';
  } else {
    // Background status updates may repaint a reader while the user is reading.
    if (d.rendered?.body !== body) d.rendered = {body,html:markdown(body)};
    content = d.rendered.html;
  }
  return '<div class="reader-shell" data-dialog="' + esc(d.type) + '">' +
    '<header class="reader-head"><div class="reader-kind">' + icon(approval ? "inbox" : "chat",15) + esc(kind) + '</div>' +
    btn("","close-modal",{cls:"icon-button reader-close",glyph:"x",title:T("Close reader","ปิด"),attrs:'aria-label="' + T("Close reader","ปิด") + '"'}) +
    '<h2 id="modal-title">' + esc(title) + '</h2><div class="reader-origin">' + origin + '</div></header>' +
    '<div class="reader-toolbar"><div class="reader-modes" role="group" aria-label="' + T("Reading format","รูปแบบการอ่าน") + '">' + formats + '</div>' +
    '<div class="reader-settings"><label class="reader-size"><span aria-hidden="true">Aa</span><span class="sr-only">' + T("Text size","ขนาดตัวอักษร") + '</span>' +
    '<select data-change="reader-size" aria-label="' + T("Text size","ขนาดตัวอักษร") + '">' + readingSizeOptions(size) + '</select></label>' + modeButton + '</div></div>' +
    '<div class="reader-body" tabindex="0" role="region" aria-label="' + (approval ? T("Request details","รายละเอียดคำขอ") : T("Full message","ข้อความทั้งหมด")) +
    '" data-focus="reader-body" data-follow="off" data-scroll="reader-' + esc(d.id) + '"><div class="reader-page">' + content + '</div></div>' +
    '<footer class="reader-foot">' + (status ? '<div class="reader-status">' + status + '</div>' : "") +
    '<div class="reader-buttons">' + (actions || btn(T("Done","เสร็จ"),"close-modal",{cls:"button"})) + '</div></footer>' +
    '<div id="modal-error" class="form-error" role="alert" hidden></div></div>';
}

// Assign original text through the DOM so even CRLF, a leading newline, and
// embedded control characters survive without HTML parser normalization.
export function fillOriginal(container, text) {
  if (text == null) return;
  const pre = container.querySelector(".reader-source");
  if (pre && pre._original !== text) {
    pre.textContent = text;
    pre._original = text;
  }
}
