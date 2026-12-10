// W3 issue and card work rules shared by SpaceHub routes (unit tests: test-work.mjs).

/** Who an assignee is, beside the name: an agent's session id or a person's device id. */
export const ASSIGNEE_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * The assignee id to store. `undefined` means the payload sent an invalid id (400).
 * - an explicit `assigneeId` ("" clears it) wins;
 * - a name change without an id clears the id (the old id named someone else);
 * - otherwise the stored id stays. No name means no id.
 */
export function nextAssigneeId(
  payload: Record<string, unknown>,
  name: string,
  existing: { assignee: string; assigneeId: string } | null,
): string | undefined {
  if (!name) return payload.assigneeId === undefined || typeof payload.assigneeId === "string" ? "" : undefined;
  if (payload.assigneeId !== undefined) {
    if (typeof payload.assigneeId !== "string") return undefined;
    const id = payload.assigneeId.trim();
    if (!id) return "";
    return ASSIGNEE_ID_RE.test(id) ? id : undefined;
  }
  if (!existing || existing.assignee !== name) return "";
  return existing.assigneeId;
}

/** Space setting: what happens to an open issue when its linked card reaches Done. */
export const DONE_ISSUE = new Set(["ask", "close"]);
export const doneIssueOf = (value: unknown): string => (typeof value === "string" && DONE_ISSUE.has(value) ? value : "ask");
