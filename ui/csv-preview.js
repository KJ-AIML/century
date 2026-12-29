// CSV is a view of the existing, scoped file preview. Never infer cell types or evaluate formulas.
import { esc } from "./visuals.js";
import { chatTh } from "./chat-th.js";

export const separatorFor = path => /\.tsv$/i.test(path) ? "\t" : /\.csv$/i.test(path) ? "," : "";

// Bound the rectangular grid, including padding for uneven records. A byte cap alone
// doesn't protect against thousands of tiny rows followed by one very wide record.
const MAX_CELLS = 10000;
const MAX_COLUMNS = 256;

export function csvPreview(text, separator, truncated = false) {
  const rows = [];
  let width = 0, row = [], start = text.startsWith("\uFEFF") ? 1 : 0;
  let quoted = false, closed = false, limited = false;
  for (let i = start; i <= text.length; i++) {
    const c = text[i];
    if (i === text.length) {
      if (truncated || (i === start && !row.length)) break;
      if (quoted) return { invalid: true };
    } else if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') i++;
        else { quoted = false; closed = true; }
      }
      continue;
    } else if (c === '"' && i === start) {
      quoted = true;
      continue;
    } else if (c !== separator && c !== "\r" && c !== "\n") {
      if (closed || c === '"') return { invalid: true };
      continue;
    }
    row.push(closed ? text.slice(start + 1, i - 1).replace(/""/g, '"') : text.slice(start, i));
    closed = false;
    if (c === "\r" && text[i + 1] === "\n") i++;
    start = i + 1;
    const cols = Math.max(width, row.length);
    if (cols > MAX_COLUMNS || cols * (rows.length + 1) > MAX_CELLS) {
      limited = true;
      break;
    }
    if (c !== separator) {
      width = cols;
      rows.push(row);
      row = [];
    }
  }
  return { rows, width, limited };
}

export function csvTable(rows, width, name) {
  // Align only columns of ordinary numbers. Identifiers such as 0001 stay left-aligned.
  const numeric = new Set();
  for (let i = 0; i < width; i++) {
    let seen = false;
    for (let j = 1; j < rows.length; j++) {
      const value = rows[j][i]?.trim();
      if (!value) continue;
      if (!/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) { seen = false; break; }
      seen = true;
    }
    if (seen) numeric.add(i);
  }
  const cells = (row, header) => Array.from({ length: width }, (_, i) => {
    const value = esc(row[i] ?? "");
    return header ? '<th scope="col">' + value + '</th>' : (numeric.has(i) ? '<td class="fp-number">' : '<td>') + value + '</td>';
  }).join("");
  const numbers = chatTh() ? "แถว" : "Row";
  return '<table class="fp-csv" aria-label="' + esc(name) + '"><thead><tr><th scope="col" aria-label="' +
    numbers + '">#</th>' + cells(rows[0], true) + '</tr></thead><tbody>' +
    rows.slice(1).map((row, i) => '<tr><th scope="row">' + (i + 1) + '</th>' + cells(row, false) + '</tr>').join("") +
    '</tbody></table>';
}
