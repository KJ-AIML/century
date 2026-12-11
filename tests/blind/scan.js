// Runs inside the page (evaluated by driver.mjs). Builds what a sighted person sees: visible,
// uncovered clickable things with their visible label, headings, notices and text, in reading
// order per screen area. Never reports ids, classes or selectors. Element handles are kept in
// window.__blindRefs so a later click can find the same element by its short id.
(function scan(opts) {
  const W = innerWidth, H = innerHeight;
  const B = (window.__blindRefs ||= { next: 1, ids: new WeakMap(), els: new Map() });
  const idOf = (el) => {
    let id = B.ids.get(el);
    if (!id) { id = "e" + B.next++; B.ids.set(el, id); }
    B.els.set(id, new WeakRef(el));
    return id;
  };
  const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const cut = (s, n = 90) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const ROLES = new Set(["button", "link", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "checkbox", "radio", "switch",
    "option", "combobox", "treeitem", "slider", "spinbutton", "textbox", "searchbox", "gridcell", "row"]);
  const inClosed = (el) => !!el.closest("[hidden], dialog:not([open]), [aria-hidden='true'], [inert]");
  function shown(el) {
    if (!el.isConnected || inClosed(el)) return null;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= H || r.left >= W) return null;
    // Uncovered somewhere: probe a few points inside the element (clipped to the window).
    const xs = [0.5, 0.2, 0.8], ys = [0.5, 0.25, 0.75];
    for (const fy of ys) for (const fx of xs) {
      const x = Math.min(W - 1, Math.max(0, r.left + r.width * fx)), y = Math.min(H - 1, Math.max(0, r.top + r.height * fy));
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === el || el.contains(hit) || (hit.control && hit.control === el) || hit.contains(el) && hit.tagName === "LABEL"))
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), cx: x, cy: y };
    }
    return null;
  }
  function clickable(el) {
    const tag = el.tagName;
    if (tag === "BUTTON" || tag === "SELECT" || tag === "TEXTAREA" || tag === "SUMMARY") return true;
    if (tag === "A" && el.hasAttribute("href")) return true;
    if (tag === "INPUT" && el.type !== "hidden") return true;
    if (el.isContentEditable && !el.parentElement?.isContentEditable) return true;
    const role = el.getAttribute("role");
    if (role && ROLES.has(role)) return true;
    if (el.hasAttribute("data-act") || el.hasAttribute("onclick")) return true;
    if (el.tabIndex >= 0 && el.hasAttribute("tabindex") && !["DIALOG", "MAIN", "SECTION", "ASIDE", "NAV", "DIV"].includes(tag)) return true;
    const cs = getComputedStyle(el);
    if (cs.cursor === "pointer" && getComputedStyle(el.parentElement || document.body).cursor !== "pointer") return true;
    return false;
  }
  function roleOf(el) {
    const role = el.getAttribute("role");
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "select") return "dropdown";
    if (tag === "textarea") return "text field";
    if (tag === "summary") return "disclosure";
    if (tag === "input") {
      const t = el.type;
      return { checkbox: "checkbox", radio: "radio", range: "slider", submit: "button", button: "button", reset: "button", file: "file chooser",
        color: "color picker", search: "search field", password: "password field" }[t] || "text field";
    }
    if (el.isContentEditable) return "text field";
    return tag === "button" ? "button" : "clickable";
  }
  function textOf(el) {
    const parts = [];
    for (const n of el.childNodes) {
      if (n.nodeType === 3) parts.push(n.textContent);
      else if (n.nodeType === 1) {
        if (n.matches("svg, [aria-hidden='true'], script, style, template")) continue;
        if (n.tagName === "IMG") { parts.push(n.alt || ""); continue; }
        if (!n.checkVisibility || n.checkVisibility()) parts.push(" " + textOf(n) + " ");
      }
    }
    return squash(parts.join(""));
  }
  function labelOf(el) {
    const aria = el.getAttribute("aria-label");
    const by = el.getAttribute("aria-labelledby");
    const byText = by ? squash(by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ")) : "";
    const isField = ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable;
    if (isField) {
      const lab = el.labels?.[0] ? squash(el.labels[0].innerText) : "";
      return squash(aria || byText || lab || el.getAttribute("placeholder") || el.getAttribute("title") || el.name && "" || "");
    }
    const own = textOf(el);
    const svgTitle = el.querySelector("svg title")?.textContent;
    return squash(aria || byText || own || el.getAttribute("title") || el.querySelector("img")?.alt || svgTitle || "");
  }
  function state(el) {
    const s = [];
    if (el.disabled || el.getAttribute("aria-disabled") === "true") s.push("disabled");
    if (el.type === "checkbox" || el.type === "radio") s.push(el.checked ? "checked" : "unchecked");
    const ac = el.getAttribute("aria-checked"); if (ac) s.push(ac === "true" ? "checked" : ac === "false" ? "unchecked" : "mixed");
    if (el.getAttribute("aria-selected") === "true") s.push("selected");
    if (el.getAttribute("aria-pressed") === "true") s.push("pressed");
    const ex = el.getAttribute("aria-expanded"); if (ex) s.push(ex === "true" ? "expanded" : "collapsed");
    const cur = el.getAttribute("aria-current"); if (cur && cur !== "false") s.push("current");
    if (el.tagName === "SELECT") s.push(`shows "${cut(squash(el.selectedOptions[0]?.text || ""), 40)}"`, "options: " + cut([...el.options].map((o) => squash(o.text)).join(" | "), 160));
    else if (["INPUT", "TEXTAREA"].includes(el.tagName) && !["checkbox", "radio", "button", "submit", "reset", "file"].includes(el.type)) {
      const v = el.type === "password" ? "•".repeat(Math.min(12, el.value.length)) : el.value;
      s.push(v ? `contains "${cut(squash(v), 70)}"` : "empty");
      if (el.placeholder && labelOf(el) !== squash(el.placeholder)) s.push(`hint "${cut(squash(el.placeholder), 50)}"`);
    } else if (el.isContentEditable) s.push(el.innerText.trim() ? `contains "${cut(squash(el.innerText), 70)}"` : "empty");
    if (el === document.activeElement) s.push("focused");
    return s;
  }
  const AREA = "dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], nav, aside, main, header, footer, [role=navigation], [role=complementary], [role=main], [role=banner], [role=region][aria-label], section[aria-label], form[aria-label]";
  function areaOf(el) {
    const a = el.closest("dialog[open], [role=dialog], [role=alertdialog]") || el.closest(AREA);
    if (!a) return { key: null, name: "Window" };
    const tag = a.tagName.toLowerCase(), role = a.getAttribute("role");
    const kind = tag === "dialog" || role === "dialog" || role === "alertdialog" ? "Dialog" : role === "menu" ? "Menu" : role === "listbox" ? "List"
      : tag === "nav" || role === "navigation" ? "Navigation" : tag === "aside" || role === "complementary" ? "Side panel"
      : tag === "main" || role === "main" ? "Main area" : tag === "header" || role === "banner" ? "Top bar" : tag === "footer" ? "Bottom bar" : "Area";
    const title = a.getAttribute("aria-label") || (a.getAttribute("aria-labelledby") && document.getElementById(a.getAttribute("aria-labelledby"))?.innerText)
      || (kind === "Dialog" ? a.querySelector("h1,h2,h3,[role=heading]")?.innerText : "");
    return { key: a, name: kind + (title ? ` "${cut(squash(title), 60)}"` : "") };
  }

  const items = [];
  const taken = new Set();
  for (const el of document.querySelectorAll("body *")) {
    if (!clickable(el)) continue;
    if (el.tagName === "LABEL") continue;
    // A pointer-cursor wrapper inside an already-listed control is the same control.
    let anc = el.parentElement, dup = false;
    while (anc) { if (taken.has(anc) && !["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) { dup = !el.matches("button, a[href], [role], input, select, textarea, [data-act]"); break; } anc = anc.parentElement; }
    if (dup) continue;
    const box = shown(el);
    if (!box) continue;
    taken.add(el);
    const tip = el.getAttribute("title");
    const label = labelOf(el);
    items.push({ kind: "control", el, box, id: idOf(el), role: roleOf(el), label: label || "(no label)",
      tip: tip && squash(tip) !== label ? squash(tip) : "", state: state(el) });
  }
  if (opts.controlsOnly) return items.map(({ el, ...rest }) => rest);
  for (const el of document.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")) {
    const box = shown(el); if (!box) continue;
    const t = squash(el.innerText); if (!t) continue;
    items.push({ kind: "heading", el, box, label: t, level: Number(el.getAttribute("aria-level") || el.tagName.slice(1)) || 2 });
  }
  const notices = [];
  for (const el of document.querySelectorAll("[role=status], [role=alert], [aria-live]:not([aria-live=off]), output")) {
    if (!shown(el)) continue;
    const t = squash(el.innerText); if (t) notices.push(cut(t, 200));
  }
  // Plain visible text that is not part of a control or heading.
  const skip = (p) => p.closest("button, a[href], select, textarea, h1, h2, h3, h4, h5, h6, [role=heading], [role=button], [role=tab], [role=menuitem], [role=option], [role=status], [role=alert], [aria-live], script, style, svg");
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const blocks = new Map();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = squash(n.textContent); if (!t) continue;
    const p = n.parentElement; if (!p || skip(p) || [...taken].some((c) => c.contains(p) && c !== document.body)) continue;
    const block = p.closest("p, li, td, th, dd, dt, pre, label, legend, figcaption, blockquote, [role=listitem], [role=note], article, div, span") || p;
    if (!blocks.has(block)) blocks.set(block, []);
    blocks.get(block).push({ t, p });
  }
  for (const [block, parts] of blocks) {
    const box = shown(parts[0].p) || shown(block);
    if (!box) continue;
    items.push({ kind: "text", el: block, box, label: cut(squash(parts.map((x) => x.t).join(" ")), 220) });
  }
  // Group by screen area, areas and items in reading order.
  const groups = new Map();
  for (const it of items) {
    const a = areaOf(it.el);
    const k = a.key || "window";
    if (!groups.has(k)) groups.set(k, { name: a.name, modal: /^Dialog|^Menu/.test(a.name), items: [] });
    groups.get(k).items.push(it);
  }
  const ordered = [...groups.values()].map((g) => {
    g.items.sort((a, b) => (Math.abs(a.box.y - b.box.y) < 6 ? a.box.x - b.box.x : a.box.y - b.box.y));
    g.top = Math.min(...g.items.map((i) => i.box.y)); g.left = Math.min(...g.items.map((i) => i.box.x));
    return g;
  }).sort((a, b) => (b.modal - a.modal) || (a.left < 400 && b.left >= 400 ? -1 : b.left < 400 && a.left >= 400 ? 1 : a.top - b.top || a.left - b.left));
  const lines = [];
  const focus = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
  lines.push(`Window ${W}×${H} · title "${squash(document.title)}"` + (focus ? ` · keyboard focus: ${roleOf(focus)} "${cut(labelOf(focus) || "", 40)}"` : " · keyboard focus: nothing"));
  if (notices.length) lines.push("Notices on screen:", ...[...new Set(notices)].map((t) => `  ! ${t}`));
  let textLines = 0;
  for (const g of ordered) {
    lines.push("", `== ${g.name} ==`);
    for (const it of g.items) {
      const at = `@${it.box.x},${it.box.y} ${it.box.w}×${it.box.h}`;
      if (it.kind === "control") lines.push(`  [${it.id}] ${it.role} "${cut(it.label)}"` + (it.tip ? ` tooltip "${cut(it.tip, 80)}"` : "") + (it.state.length ? " (" + it.state.join(", ") + ")" : "") + "  " + at);
      else if (it.kind === "heading") lines.push(`  ${"#".repeat(Math.min(it.level, 4))} ${cut(it.label, 120)}`);
      else if (textLines++ < (opts.maxText || 250)) lines.push(`  · ${it.label}`);
    }
  }
  if (textLines > (opts.maxText || 250)) lines.push(`  (… ${textLines - (opts.maxText || 250)} more lines of text; take a screenshot to read everything)`);
  return lines.join("\n");
})
