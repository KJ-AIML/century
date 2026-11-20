// One column in the history display represents five minutes. A lit dot is a
// recorded event; the visible column saturates at eight. The full count is
// available in the accessible description and the session tooltip.
export const bucketMs = 5 * 60_000;
const bucketCount = 12;

export function signalHistory(sessions, messages, requests, sample, now = Date.now(), logBins = []) {
  const history = new Map(sessions.map(session => [session.id, Array(bucketCount).fill(0)]));
  const events = [];
  const add = (id, at, count = 1) => {
    if (history.has(id) && Number.isFinite(at) && at > 0 && at <= now) events.push([id, at, count]);
  };
  for (const session of sessions) add(session.id, session.updatedAt);
  for (const message of messages) {
    add(message.sessionId, message.createdAt);
    if (message.recipientId !== message.sessionId) add(message.recipientId, message.createdAt);
  }
  for (const request of requests) add(request.sessionId, request.createdAt);
  for (const bin of logBins) add(bin.sessionId, bin.bucketStart, bin.count);
  const latest = sample && events.length ? events.reduce((max, event) => Math.max(max, event[1]), 0) : now;
  const end = (Math.floor(latest / bucketMs) + 1) * bucketMs;
  const start = end - bucketCount * bucketMs;
  for (const [id, at, count] of events) {
    if (at < start) continue;
    const index = Math.min(bucketCount - 1, Math.floor((at - start) / bucketMs));
    history.get(id)[index] += count;
  }
  return { history, start, end };
}
