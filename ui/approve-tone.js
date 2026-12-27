// The colour of "Approve once": green, unless the request clearly deletes or publishes something;
// then the button keeps the neutral primary look. A colour hint only, never a safety check: Codex
// sends no risk level, just a label and the request text (command, reason, folder; or file changes).

const RISKY = [
  // rm, /bin/rm, git rm, aws s3 rm (not docker --rm)
  /(?:^|[\s/;&|(])(?:rm|rmdir|unlink|shred|remove-item)(?:\.exe)?\s/im,
  // Windows cmd: only where a command starts
  /(?:^|[;&|(]|\/c)\s*(?:del|erase|rd)\s/im,
  /\bfind\s.*\s-delete\b/i,
  /\bgit(?:\s+-\S+(?:\s+[^\s-]\S*)?)*\s+(?:push|clean)\b/i,
  /\bgit\b.*\breset\s+--hard\b/i,
  /\bgit\b.*\bbranch\s+(?:-d|--delete)\b/i,
  /\bgh\s+release\s+(?:create|upload|edit)\b/i,
  /\b(?:docker|podman|helm|gem|nuget)\s+push\b/i,
  /\btwine\s+upload\b/i,
  /\bterraform\s+apply\b/i,
  /\bvercel\b.*--prod\b/i,
  /\b(?:drop|truncate)\s+(?:table|database|schema)\b/i,
  // npm publish, wrangler deploy, kubectl delete, terraform destroy, gh repo delete
  /(?:^|[\s:])(?:publish|deploy|delete|destroy)(?=$|[\s;&|)])/im,
];

/** True when the request text clearly deletes or publishes something. */
export function deletesOrPublishes(request, text = request?.detail) {
  const body = String(text || "");
  // File changes list "path", "kind: …", then the diff; a deleted line in a diff is an ordinary edit.
  if (request?.label === "Approve file changes") return /^kind: .*\bdelete\b/im.test(body);
  // A command can arrive as a JSON array or inside `sh -c "…"`.
  return RISKY.some((re) => re.test(body.replace(/["'`,[\]]/g, " ")));
}
/** Extra class of the approve button. */
export const approveClass = (request, text) => (deletesOrPublishes(request, text) ? "" : " is-approve");
