// Thai line-wrap for loanwords (Batch 1 · S2 language, ported from Loom's thai-wrap.js).
// WebView2 breaks Thai lines with ICU's dictionary. Transliterated loanwords in Century's copy are
// not in it, so a 284 px dialog splits เทอร์มิ|นัล and คลา|วด์ (Intl.Segmenter("th") shows the same
// splits). CSS cannot fix this, so each known loanword gets a WORD JOINER (U+2060: invisible, no
// width, no break on either side) between its letters. The line may still break before or after
// the word, never inside it. Joiners go between grapheme clusters only, never before a vowel or
// tone mark, so shaping is untouched.
// Scope: Century's own copy only. Text under AGENT_TEXT (agent and CLI output, message bodies,
// Markdown, terminals, inputs) is never touched, and nothing glued ever leaves the DOM.
const WJ = "⁠";

/** Loanwords ICU splits mid-word (each checked with Intl.Segmenter("th")). Longest first. */
export const THAI_LOANWORDS = [
  "เทอร์มินัล", "แดชบอร์ด", "โปรเจกต์", "เอเจนต์", "อัปโหลด", "คลาวด์", "โทเค็น",
  "แอดมิน", "เซ็ตอัป", "ซิงก์", "ไอเดีย",
];
// Thai vowel and tone marks that combine with the letter before them (no joiner in front).
const MARK = /[ัำ-ฺ็-๎]/;
const glue = (w) => [...w].map((ch, i) => (i && !MARK.test(ch) ? WJ + ch : ch)).join("");
const GLUED = new Map(THAI_LOANWORDS.map((w) => [w, glue(w)]));
const WORDS = new RegExp(THAI_LOANWORDS.join("|"), "g");
const THAI = /[฀-๿]/;

/** Agent, CLI and typed text: never glued. Mark a container with translate="no" to opt it out. */
export const AGENT_TEXT = '[translate="no"], .reader-markdown, .xterm, pre, code, kbd, samp, textarea, input, select, script, style, [contenteditable]';

/** Text with every known loanword kept whole by word joiners. Idempotent; non-Thai is returned as is. */
export function thaiKeepWords(text) {
  const s = String(text ?? "");
  if (!THAI.test(s)) return s;
  return s.replace(WORDS, (w) => GLUED.get(w));
}

/** Undoes thaiKeepWords (used when the switch or the language is turned off). */
const UNGLUE = new RegExp([...GLUED.values()].join("|"), "g");
export function thaiUnglue(text) {
  const s = String(text ?? "");
  return s.includes(WJ) ? s.replace(UNGLUE, (g) => g.replaceAll(WJ, "")) : s;
}

/** Glue applies only when the UI language is Thai and the Settings switch is on. */
export const thaiWrapOn = (settings) => settings?.language === "th" && settings?.thaiWrap !== false;

const isAgentText = (node) => Boolean(node.parentElement?.closest?.(AGENT_TEXT) || node.parentElement?.isContentEditable);

function fixNode(node, on) {
  const before = node.nodeValue;
  if (!before || !THAI.test(before)) return;
  const after = on ? thaiKeepWords(before) : thaiUnglue(before);
  if (after !== before && !isAgentText(node)) node.nodeValue = after;
}

function walk(root, on) {
  if (root.nodeType === 3) return fixNode(root, on);
  if (root.nodeType !== 1 && root.nodeType !== 11) return;
  if (root.nodeType === 1 && root.closest?.(AGENT_TEXT)) return;
  const it = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
  for (let n = it.nextNode(); n; n = it.nextNode()) fixNode(n, on);
}

let observer = null;
/** Turns the glue on or off for `root` (app.js calls this on every paint; it is a no-op when unchanged). */
export function syncThaiWrap(settings, root = globalThis.document?.body) {
  const on = thaiWrapOn(settings);
  if (!root || typeof MutationObserver === "undefined" || on === Boolean(observer)) return observer;
  if (!on) { observer.disconnect(); observer = null; walk(root, false); return null; }
  walk(root, true);
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") fixNode(r.target, true);
      else for (const n of r.addedNodes) walk(n, true);
    }
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true });
  return observer;
}
