// Wire format mirrored in src-tauri/src/store/quotes/anchor.rs.
// Return canonical JSON so a reordered retry is still the same message.
export function anchorJson(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const a = value as Record<string, unknown>;
  const { version, kind, path, contentHash, attachmentId } = a;
  if (version !== 1 || typeof path !== "string" || new TextEncoder().encode(path).length > 1024 ||
      /[\x00-\x1f\x7f-\x9f\\:*?"<>|]/u.test(path) ||
      path.split("/").some(p => !p || p.trim() !== p || p.endsWith(".")) ||
      typeof contentHash !== "string" || !/^[a-f0-9]{64}$/.test(contentHash)) return null;
  const out: Record<string, unknown> = { version, kind, path, contentHash };
  if (attachmentId !== undefined) {
    if (typeof attachmentId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(attachmentId)) return null;
    out.attachmentId = attachmentId;
  }
  if (kind === "image") {
    const { x, y, w, h } = a;
    if (typeof x !== "number" || typeof y !== "number" || typeof w !== "number" || typeof h !== "number" ||
        !(x >= 0 && y >= 0 && x < 1 && y < 1 && w > 0 && h > 0 && x+w <= 1 && y+h <= 1)) return null;
    Object.assign(out, { x, y, w, h });
  } else if (kind === "code" || kind === "diff") {
    const { startLine, endLine, side, commit } = a;
    if (typeof startLine !== "number" || !Number.isInteger(startLine) || startLine < 1 ||
        typeof endLine !== "number" || !Number.isInteger(endLine) || endLine < startLine ||
        endLine > 10_000_000 || endLine - startLine >= 100) return null;
    Object.assign(out, { startLine, endLine });
    if (kind === "diff") {
      if ((side !== "old" && side !== "new") || typeof commit !== "string" ||
          !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) return null;
      Object.assign(out, { side, commit });
    }
  } else return null;
  return Object.keys(a).every(k => Object.hasOwn(out, k)) ? JSON.stringify(out) : null;
}
