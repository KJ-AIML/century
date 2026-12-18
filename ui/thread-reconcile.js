// Keyed repaint of the open conversation (#thread). Before, any change to one post replaced
// the whole thread's innerHTML: ~200 articles parsed and laid out again, hover, text selection
// and focus lost. Now each piece from views.js threadChunks (one per post) keeps its nodes when
// its HTML is unchanged; only new, changed or removed pieces touch the DOM. The result is the
// same markup a full innerHTML write gives (tests/thread-refresh.mjs compares them).

/** Whether the pieces can be patched by key: every key set and unique. */
export function keyedChunks(chunks) {
  if (!Array.isArray(chunks) || !chunks.length) return false;
  const seen = new Set();
  for (const c of chunks) {
    if (!c?.key || seen.has(c.key)) return false;
    seen.add(c.key);
  }
  return true;
}

/**
 * Plans a keyed update: which old pieces stay (same key, same HTML) and which pieces need new
 * nodes. Pure, so tests/thread-refresh.mjs checks it without a browser.
 * Returns {reuse: Set of kept keys, build: [keys needing new nodes], drop: [old keys removed]}.
 */
export function planChunks(previous, chunks) {
  const old = new Map((previous || []).map((c) => [c.key, c]));
  const reuse = new Set(), build = [];
  for (const c of chunks) {
    if (old.get(c.key)?.html === c.html) reuse.add(c.key);
    else build.push(c.key);
  }
  const drop = (previous || []).filter((c) => !reuse.has(c.key)).map((c) => c.key);
  return { reuse, build, drop };
}

/**
 * Patches `node` to the pieces. `hooks.before(nodes)` runs on the nodes about to be removed and
 * `hooks.after(nodes)` on the nodes just added (app.js keeps focus, drafts, open details and
 * scroll offsets there, as patch() does for a whole root). Falls back to `full(node, html)` when
 * the pieces are not keyed or the DOM no longer matches what was last written.
 * Returns whether anything changed.
 */
export function reconcileChunks(node, chunks, { full, before, after, doc = node?.ownerDocument }) {
  if (!node) return false;
  const html = chunks.map((c) => c.html).join("");
  const previous = node._chunks;
  const intact = Array.isArray(previous) && node._html === previous.map((c) => c.html).join("") &&
    previous.every((c) => c.nodes.every((n) => n.parentNode === node)) &&
    node.childNodes.length === previous.reduce((n, c) => n + c.nodes.length, 0);
  if (!keyedChunks(chunks)) {
    node._chunks = undefined;
    return full(node, html);
  }
  if (intact && node._html === html) return false;
  const plan = intact ? planChunks(previous, chunks) : { reuse: new Set(), build: chunks.map((c) => c.key), drop: [] };
  const kept = new Map(intact ? previous.filter((c) => plan.reuse.has(c.key)).map((c) => [c.key, c]) : []);
  const leaving = intact ? previous.filter((c) => !plan.reuse.has(c.key)).flatMap((c) => c.nodes) : [...node.childNodes];
  before?.(leaving);
  const template = doc.createElement("template");
  const next = chunks.map((c) => {
    const old = kept.get(c.key);
    if (old) return old;
    template.innerHTML = c.html;
    return { key: c.key, html: c.html, nodes: [...template.content.childNodes], fresh: true };
  });
  for (const n of leaving) n.remove();
  let ref = node.firstChild;
  const added = [];
  for (const entry of next) {
    for (const n of entry.nodes) {
      if (n === ref) { ref = ref.nextSibling; continue; }
      node.insertBefore(n, ref);
      if (entry.fresh) added.push(n);
    }
  }
  while (ref) { const following = ref.nextSibling; ref.remove(); ref = following; }
  node._chunks = next.map(({ key, html: h, nodes }) => ({ key, html: h, nodes }));
  node._html = html;
  after?.(added);
  return true;
}
