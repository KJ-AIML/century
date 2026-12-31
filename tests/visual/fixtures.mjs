// Canned data and the fake window.__TAURI__ used by the visual harness (no backend needed).
// Times are fixed so screenshots are reproducible; the page clock is pinned to NOW as well.
import { readFileSync } from 'node:fs';
export const NOW = Date.UTC(2026, 11, 9, 10, 0, 0);
const now = NOW;

const ws = { id: 'ws1', name: 'century-jang-ws', path: '/Users/kj/workspaces/century-jang-ws', sample: 0, folderless: 0 };
const sessions = [
  { id: 's1', workspaceId: 'ws1', name: 'Jackal', provider: 'Codex', mode: 'managed', status: 'idle', runId: null, taskId: 't1', locator: '', updatedAt: now - 60000, model: 'gpt-5-codex', effort: 'medium' },
  { id: 's2', workspaceId: 'ws1', name: 'Molt', provider: 'Claude', mode: 'managed', status: 'working', runId: 'r1', taskId: 't1', locator: '', updatedAt: now - 30000, model: 'opus', effort: 'high' },
];
const tasks = [
  { id: 't1', workspaceId: 'ws1', title: '#general', goal: 'Team coordination for Century Jang', stage: 'in_progress', updatedAt: now - 20000, rank: now - 20000 },
  { id: 't2', workspaceId: 'ws1', title: 'Fix WebView2 caption overlap', goal: 'Windows title bar buttons overlap search', stage: 'todo', updatedAt: now - 900000, rank: now - 900000 },
  { id: 't3', workspaceId: 'ws1', title: 'Design tokens audit', goal: '', stage: 'review', updatedAt: now - 1900000, rank: now - 1900000 },
];
const thread = [
  { id: 'm0', seq: 0, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: 'Pinned brief is up. Layout is `repos/`, `docs/`, `rules/`, `share-resources/`. Read `rules/AGENTS.md` before you edit anything under `rules/`.', createdAt: now - 16 * 3600000 },
  { id: 'm1', seq: 1, taskId: 't1', author: 'You', sessionId: null, recipientId: null, replyTo: null, kind: 'note', body: '@Molt can you check the Windows build of the Spaces rail?', createdAt: now - 600000 },
  { id: 'm2', seq: 2, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: 'm1', kind: 'result', body: 'Built on Windows 11. Server rail renders; caption buttons sit 4px lower than the topbar search. Notes in share-resources/qa/win11-rail-1040.md.', createdAt: now - 400000 },
  { id: 'm3', seq: 3, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'question', body: '@You Should the board channel use the same card component as Local Studio?', createdAt: now - 300000, inputId: 'in1', inputTarget: 'you', inputAnswerId: null },
  { id: 'm4', seq: 4, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', body: 'If yes, I will move the card into one file and delete the Space copy.', createdAt: now - 280000 },
  { id: 'm5', seq: 5, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'decision', body: 'Board cards: one component for Local and Space. The stage picker moves into the card menu.', createdAt: now - 200000 },
  { id: 'm6', seq: 6, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', body: 'Open issues from the board CLI:\n\n```\n> century-board space issues --status open\n#13  Members drawer polls while hidden      medium\n#12  Caption buttons overlap search        high\n```', createdAt: now - 100000 },
];
// Task t2 (Fix WebView2 caption overlap): a short thread; t3 has none (empty conversation state).
const threadT2 = [
  { id: 'n1', seq: 1, taskId: 't2', author: 'You', sessionId: null, recipientId: 's1', replyTo: null, kind: 'question', body: '@Jackal reproduce at 1040 x 720 in light theme, then fix it in the caption slot only.', createdAt: now - 900000 },
  { id: 'n2', seq: 2, taskId: 't2', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: 'n1', kind: 'reply', body: 'Reproduced. The caption slot is 32 px tall; the title bar is 38 px, so the buttons drop 4 px and cover the search hint. Patch goes in `ui/styles.css`.', createdAt: now - 500000 },
  { id: 'n3', seq: 3, taskId: 't2', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'reference', body: '`ui/index.html` · `#window-actions` sits inside the header grid; keep the order or the drag region breaks.', createdAt: now - 420000 },
];
// Chat attachments (ui/chat-images.js), imgMode 'on': #general gets posts with 1, 3 and 6 images,
// a mixed image + files post and a broken image. 'old-relay': attachment.add refuses like a relay
// without attachment support. The images are small SVG "screenshots" (data: URLs, CSP-safe).
const svgShot = (w, h, a, b, label) => 'data:image/svg+xml;base64,' + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>` +
  `<rect width="${w}" height="${h}" fill="url(#g)"/><rect x="${w * 0.06}" y="${h * 0.08}" width="${w * 0.88}" height="${h * 0.12}" rx="${h * 0.02}" fill="#ffffff" fill-opacity=".22"/>` +
  `<rect x="${w * 0.06}" y="${h * 0.26}" width="${w * 0.24}" height="${h * 0.66}" rx="${h * 0.02}" fill="#ffffff" fill-opacity=".14"/><rect x="${w * 0.34}" y="${h * 0.26}" width="${w * 0.6}" height="${h * 0.3}" rx="${h * 0.02}" fill="#ffffff" fill-opacity=".18"/>` +
  `<circle cx="${w * 0.8}" cy="${h * 0.74}" r="${Math.min(w, h) * 0.12}" fill="#ffffff" fill-opacity=".3"/><text x="${w * 0.36}" y="${h * 0.72}" font-family="Helvetica, Arial, sans-serif" font-size="${Math.round(h * 0.07)}" fill="#ffffff" fill-opacity=".85">${label}</text></svg>`).toString('base64');
const IMG = (id, name, w, h, a, b) => ({ att: { id, kind: 'image', name, mime: 'image/png', size: 180000 + w * 40, w, h }, url: svgShot(w, h, a, b, name.replace(/\.\w+$/, '')) });
// A small picture of a board, for the evidence on a card.
const CARD_SHOT = readFileSync(new URL('./card-shot.png', import.meta.url)).toString('base64');
const IMGS = [
  IMG('a1', 'caption-overlap-1040.png', 1600, 1000, '#24476b', '#0f2236'),
  IMG('a2', 'build-macos.png', 1440, 900, '#2f5d50', '#132a24'), IMG('a3', 'build-windows.png', 1200, 900, '#5a3d6b', '#26172f'), IMG('a4', 'build-linux.png', 900, 1200, '#6b4a24', '#2f1f0f'),
  ...['1360', '1040', '840', '1360-light', '1040-light', '840-light'].map((n, i) => IMG('q' + i, `qa-${n}.png`, 1360, 880, ['#24476b', '#2f5d50', '#5a3d6b', '#c9d6e8', '#cfe3da', '#e2d6ea'][i], ['#0f2236', '#132a24', '#26172f', '#8ea6c4', '#8fb8a6', '#b49ac4'][i])),
  IMG('a5', 'rail-after-fix.png', 1280, 800, '#1f4f63', '#0c222b'),
];
const NOTES_MD = '# Release notes 0.9\n\n- Spaces: channels, members drawer, board\n- Windows: caption buttons no longer overlap search\n- Chat: images and files in messages\n\nKnown issues: #13 members drawer polls while hidden.\n';
const FILES = [
  { id: 'f1', kind: 'file', name: 'win11-qa-report.pdf', mime: 'application/pdf', size: 1258291 },
  { id: 'f2', kind: 'file', name: 'century-0.9.0-logs.zip', mime: 'application/zip', size: 18874368 },
  { id: 'f3', kind: 'file', name: 'release-notes.md', mime: 'text/markdown', size: NOTES_MD.length },
];
const ATT_DATA = Object.fromEntries([...IMGS.map((x) => [x.att.id, x.url]), ['f3', 'data:text/markdown;base64,' + Buffer.from(NOTES_MD).toString('base64')]]);
const att = (id) => IMGS.find((x) => x.att.id === id)?.att || FILES.find((f) => f.id === id);
const imageThread = [
  { id: 'i1', seq: 7, taskId: 't1', author: 'You', sessionId: null, recipientId: null, replyTo: null, kind: 'note', body: 'Caption overlap at 1040 x 720 before the fix:', createdAt: now - 90000, attachments: [att('a1')] },
  { id: 'i2', seq: 8, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: 'Three builds side by side.', createdAt: now - 80000, attachments: ['a2', 'a3', 'a4'].map(att) },
  { id: 'i3', seq: 9, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', body: 'Full QA pass, all six sizes:', createdAt: now - 70000, attachments: ['q0', 'q1', 'q2', 'q3', 'q4', 'q5'].map(att) },
  { id: 'i4', seq: 10, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', body: 'Report, logs and the notes for 0.9.', createdAt: now - 60000, attachments: [att('a5'), ...FILES] },
  { id: 'i5', seq: 11, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: '', createdAt: now - 50000, attachments: [{ id: 'gone', kind: 'image', name: 'crash-dialog.png', mime: 'image/png', size: 92000, w: 1200, h: 800 }] },
];
const stages = ['todo', 'in_progress', 'review', 'done'].map((stage, position) => ({ workspaceId: 'ws1', stage, label: stage, position }));

function snapshot(kind) {
  const relay = kind === 'welcome' ? { url: '', hasSecret: false } : { url: 'https://century-relay.example.workers.dev', hasSecret: true };
  const hasWs = kind !== 'welcome' && kind !== 'welcome-relay'; // 'welcome-relay': relay set, Spaces, no project
  return {
    appVersion: '0.9.0',
    workspaces: hasWs ? [ws] : [],
    sessions: hasWs ? sessions : [],
    tasks: hasWs ? tasks : [],
    // W2 task archive: one archived duplicate card (Board > Archived).
    archivedTasks: hasWs ? [{ id: 't9', workspaceId: 'ws1', title: '#dev-macos-win · MIB', goal: '', stage: 'todo', updatedAt: now - 86400000, rank: 1, archivedAt: now - 7200000 }] : [],
    projectStages: hasWs ? stages : [],
    ideas: [], inputs: [],
    // One pending approval so the title-bar Needs you chip and the Needs you view have content (R1).
    requests: hasWs ? [{ id: 'q1', workspaceId: 'ws1', taskId: 't2', sessionId: 's1', runId: 'r1', label: 'Run npm test in ui/', status: 'pending', createdAt: now - 300000 }] : [],
    participants: hasWs ? [{ taskId: 't1', sessionId: 's1' }, { taskId: 't1', sessionId: 's2' }] : [],
    teamLinks: [], teamRelay: relay, teamRelayRooms: [],
    // R11 Welcome: the "On this Mac" tool row (one CLI not found).
    ...(!hasWs ? { installedTools: ['Codex', 'Claude', 'Grok', 'Agy', 'OpenCode', 'Pi'].map((provider) => ({ provider, installed: provider !== 'Pi' })) } : {}),
    localSpaces: hasWs ? { spaces: [{ spaceId: 'sp1', slug: 'century-jang', name: 'Century Jang', workspaceId: 'ws1', localWsPath: ws.path, credMode: 'local', onboardedAt: now }], channels: [{ spaceId: 'sp1', channelId: 'c-general', localTaskId: 't1', roomId: 'r', kind: 'chat' }], secretKeys: [] } : { spaces: [], channels: [], secretKeys: [] },
    messages: hasWs ? thread : [],
  };
}
// R8 Home / Needs you / Sessions: a fuller Local project (opt-in per shot with `rich: true`) so the
// stat row, the Needs you queue (approval, question, terminal prompt, waiting on others), the Agents
// table and the session detail tabs have the content the design renders show.
function richSnapshot(base, mode) {
  const extraSessions = [
    { id: 's3', workspaceId: 'ws1', name: 'Vega', provider: 'Agy', mode: 'linked', runner: 'native', status: 'waiting', runId: 'r3', taskId: 't3', locator: 'Agy terminal · century-jang-ws', updatedAt: now - 720000, terminalAttention: 'Trust this folder?' },
    { id: 's4', workspaceId: 'ws1', name: 'Kite', provider: 'Grok', mode: 'linked', runner: 'in_app', status: 'ready', runId: 'r4', taskId: 't5', locator: 'Grok · in Century · century-jang-ws', updatedAt: now - 1500000, model: 'grok-4', effort: 'high' },
    { id: 's5', workspaceId: 'ws1', name: 'Ember', provider: 'OpenCode', mode: 'linked', status: 'offline', runId: null, taskId: null, locator: 'Existing developer terminal', updatedAt: now - 7200000 },
  ];
  const sessions = base.sessions.map((x) => x.id === 's1'
    ? { ...x, status: 'waiting', runId: 'r1', taskId: 't2', worktree: '/Users/kj/workspaces/century-jang-ws.century-worktrees/jackal', branch: 'century/jackal' }
    : x).concat(extraSessions);
  const snap = {
    ...base,
    sessions,
    tasks: base.tasks.concat([
      { id: 't4', workspaceId: 'ws1', title: 'Members drawer', goal: '', stage: 'todo', updatedAt: now - 2600000, rank: now - 2600000 },
      { id: 't5', workspaceId: 'ws1', title: 'Release notes 0.9', goal: '', stage: 'done', updatedAt: now - 3600000, rank: now - 3600000 },
    ]),
    participants: base.participants.concat([{ taskId: 't2', sessionId: 's1' }, { taskId: 't3', sessionId: 's3' }, { taskId: 't3', sessionId: 's1' }, { taskId: 't5', sessionId: 's4' }]),
    requests: [{ ...base.requests[0], label: 'Jackal wants to run a command', detail: 'cargo build --release --manifest-path src-tauri/Cargo.toml', createdAt: now - 120000 }],
    inputs: [
      { id: 'in1', workspaceId: 'ws1', taskId: 't1', sessionId: 's1', questionId: 'm3', target: 'you', label: 'Should the board channel use the same card component as Local Studio?', status: 'pending', createdAt: now - 300000 },
      { id: 'in2', workspaceId: 'ws1', taskId: 't3', sessionId: 's3', questionId: 'x1', target: 'Design team', label: 'Which accent should Light use for links?', status: 'pending', createdAt: now - 1800000 },
    ],
    terminalTasks: ['session:s4'],
    projectStages: [['todo', 'Open'], ['in_progress', 'In progress'], ['review', 'In review'], ['done', 'Done']].map(([stage, label], position) => ({ workspaceId: 'ws1', stage, label, position, done: stage === 'done' })),
  };
  snap.phoneNotify = { configured: false, app: null, enabled: false, disabledReason: null, lang: 'en' };
  if (mode === 'phone-off') return { ...snap, phoneNotify: { configured: true, app: 'discord', enabled: false, consecutiveFailures: 5, disabledReason: 'Notification target was not found (HTTP 404).', lang: 'en' } };
  if (mode === 'care' || mode === 'care-hold' || mode === 'care-held') {
    // Molt (Claude) is almost out of quota, Jackal (Codex) is free, one agent is signed out, one hit its limit.
    const failed = 'Codex stopped: 401 Unauthorized. Not logged in, run codex login';
    return { ...snap, requests: [], inputs: [], participants: snap.participants.concat([{ taskId: 't3', sessionId: 's2' }]),
      sessions: snap.sessions.map((x) => x.id === 's5' ? { ...x, mode: 'managed', provider: 'Codex', status: 'failed', statusReason: failed, updatedAt: now - 600000 }
        : x.id === 's1' ? { ...x, status: 'ready', listening: true } : x),
      stopLine: { percent: 5, usd: 20, held: mode === 'care-held' ? [{ sessionId: 's2', what: 'wake', since: now - 480000, why: { left: 4, resetAt: now + 95 * 60000 } }, { sessionId: 's4', what: 'start', since: now - 300000, why: { usd: 20.5, line: 20 } }] : [] },
      swaps: mode === 'care-hold' ? [{ id: 'sw1', fromId: 's4', toId: 's1', cards: [], held: true, createdAt: now - 5 * 3600000, returnedAt: null }] : [] };
  }
  if (String(mode).startsWith('night')) {
    // Three agents Century runs here, two of them in their own worktree; before, during and after a shift.
    const H = 3600000, on = mode === 'night-on', after = mode === 'night-after';
    const card = (taskId, sessionId, more = {}) => ({ workspaceId: 'ws1', taskId, sessionId, picked: 1, state: '', note: '', messageId: null, sentAt: 0, answerId: null, doneAt: 0, title: snap.tasks.find((t) => t.id === taskId)?.title, answer: null, ...more });
    const cards = on ? [card('t2', 's2', { state: 'done', sentAt: now - 2 * H, doneAt: now - H, answer: 'Fixed and tested.' }), card('t3', 's1', { state: 'sent', sentAt: now - H }), card('b1', 's4', { state: 'sent', sentAt: now - H, spaceId: 'sp1', threadId: 't1', title: 'Export the board as CSV' })]
      : after ? [card('t2', 's2', { state: 'done', sentAt: now - 9 * H, doneAt: now - 6 * H, answerId: 'nr1', answer: 'The caption row no longer overlaps. 14 tests pass on Windows 11.\nLeft: check it on a 4K screen.' }), card('t3', 's1', { state: 'sent', sentAt: now - 9 * H }), card('t4', 's4', { state: 'held', note: 'line' })]
      : [card('t2', 's2'), card('t3', 's1')];
    const routine = (id, sessionId, title, days, atMin, onlyNew, runs, more = {}) => ({ id, workspaceId: 'ws1', sessionId, taskId: null, title, body: 'Read last night’s commits and tell me what changed.', days, atMin, onlyNew, enabled: 1, offReason: '', fails: 0, lastDue: now, createdAt: now, runs, ...more });
    return { ...snap, inputs: after ? snap.inputs.slice(0, 1) : on ? [{ id: 'nq', workspaceId: 'ws1', taskId: 't1', sessionId: 's4', questionId: 'nqm', target: 'you', label: 'Comma or semicolon in the file?', status: 'pending', createdAt: now - 900000 }] : [],
      requests: on ? [{ id: 'nr', sessionId: 's1', runId: 'x', workspaceId: 'ws1', taskId: 't3', label: 'Allow “npm run build:tokens”?', status: 'pending', createdAt: now - 600000 }] : [],
      sessions: snap.sessions.map((x) => ['s1', 's2', 's4'].includes(x.id) ? { ...x, mode: 'linked', runner: 'in_app', status: 'ready', locator: x.provider + ' · in Century · ws', ...(x.id === 's2' ? { worktree: '/w/molt', branch: 'century/molt' } : {}) } : x),
      night: { cards, shifts: [{ workspaceId: 'ws1', keep: 30, usd: 3, startMin: 1380, endMin: 420, nightly: after ? 1 : 0, state: on ? 'running' : after ? 'planned' : 'off', startsAt: now + 14 * H, endsAt: now + 6 * H, lastFrom: on ? now - 2 * H : after ? now - 9 * H : 0, lastUntil: after ? now - H : 0, note: '' }],
        routines: [routine('r1', 's2', 'สรุปงานเช้า', 127, 510, 1, [{ seq: 2, at: Date.now() - H, state: 'done', note: '' }]), routine('r2', 's1', 'เช็ก dependency', 2, 420, 0, [{ seq: 1, at: now - 30 * H, state: 'missed', note: '' }]),
          routine('r3', 's4', 'Tidy the board', 32, 1020, 0, [{ seq: 3, at: Date.now() - 50 * H, state: 'failed', note: 'silent' }], { enabled: 0, offReason: 'fails', fails: 3 })] } };
  }
  if (mode === 'memory') return { ...snap, memory: [{ id: 'mem1', workspaceId: 'ws1', taskId: 't1', messageId: 'mm1', sessionId: 's1', agent: 'Jackal', fact: 'การ์ดบอร์ดใช้คอมโพเนนต์เดียวกันทั้ง Local และ Space', ref: 'ui/board.js', replaces: '', state: 'open', createdAt: now - 1500000 }] };
  if (mode !== 'back') return snap;
  // The owner is back after a night (`rich: 'back'`): finished cards, one to check, an agent that stopped.
  const H = 3600000, from = now - 9 * H;
  const say = (body, attachments = []) => ({ id: 'res1', sessionId: 's2', createdAt: now - 4 * H, body, attachments });
  return {
    ...snap,
    sessions: snap.sessions.map((x) => x.id === 's5' ? { ...x, mode: 'managed', status: 'failed' } : x),
    away: { from, until: now - 60000,
      cards: [{ taskId: 't3', title: 'Design tokens audit', workspaceId: 'ws1', done: false, at: now - 4 * H, sessionId: 's2' },
        { taskId: 't5', title: 'Release notes 0.9', workspaceId: 'ws1', done: true, at: now - 6 * H, sessionId: 's4' }],
      stopped: [{ sessionId: 's5', at: now - 7 * H }], saved: [{ sessionId: 's4', at: now - 5 * H }] },
    review: [{ taskId: 't3', title: 'Design tokens audit', goal: 'List every colour that is not a token and replace it.', workspaceId: 'ws1', stage: 'review', since: now - 4 * H, sessionId: 's2',
      result: say('Replaced **37 raw colours** with tokens in 12 files.\n\n- All 64 tests pass\n- Two greys were merged into `--fg-muted`\n\nPlease look at the sidebar in light theme.', [{ id: 'a1', name: 'before-after.png' }, { id: 'a2', name: 'token-list.md' }]) },
      { taskId: 't4', title: 'Members drawer', goal: '', workspaceId: 'ws1', stage: 'review', since: now - 2 * H, sessionId: 's1', result: null }],
  };
}
const logs = [
  { seq: 3, role: 'agent', body: 'Needs approval: cargo build --release --manifest-path src-tauri/Cargo.toml', createdAt: now - 120000 },
  { seq: 2, role: 'agent', body: 'Reproduced. The caption slot is 32 px tall; the title bar is 38 px, so the buttons drop 4 px.', createdAt: now - 500000 },
  { seq: 1, role: 'user', body: '@Jackal reproduce at 1040 x 720 in light theme, then fix it in the caption slot only.', createdAt: now - 900000 },
].reverse();
const worktree = { exists: true, branch: 'century/jackal', baseBranch: 'main', ahead: 2, behind: 0, dirtyCount: 3, changedFiles: [{ status: 'M', path: 'ui/styles.css' }, { status: 'M', path: 'ui/index.html' }, { status: '??', path: 'docs/qa/caption-1040.md' }], stat: '', canMerge: false, mergeBlocker: 'Commit the 3 changed files first.' };

const spaceList = { spaces: [{ id: 'sp1', name: 'Century Jang', icon: 'CJ', channelCount: 6, onlineDevices: 2 }, { id: 'sp2', name: 'H1', icon: 'H1', channelCount: 5, onlineDevices: 0 }] };
const detail = {
  space: { id: 'sp1', name: 'Century Jang', icon: 'CJ', wsFolderName: 'century-jang-ws', pinnedBrief: 'Cross-device AI team for Century. Read rules/AGENTS.md first.' },
  channels: [
    { id: 'c-general', name: 'general', kind: 'chat', category: 'TEXT CHANNELS', topic: 'Team coordination' },
    { id: 'c-dev', name: 'dev-macos-win', kind: 'chat', category: 'TEXT CHANNELS', topic: 'Cross-OS build handoffs' },
    { id: 'c-board', name: 'task-board', kind: 'board', category: 'WORKSPACE', topic: '' },
    { id: 'c-issues', name: 'issues', kind: 'issues', category: 'WORKSPACE', topic: '' },
    { id: 'c-res', name: 'share-resources', kind: 'resources', category: 'RESOURCES', topic: '' },
  ],
  files: [{ relPath: 'docs/SETUP.md', content: '# Setup\n\nClone repos into repos/.', version: 3 }, { relPath: 'rules/AGENTS.md', content: '# Agents', version: 1 }],
  issues: [
    { id: 'i1', number: 12, title: 'Caption buttons overlap search on WebView2', body: 'Windows 11, 1040x720, light theme. The maximize button covers the Ctrl K hint.', status: 'open', priority: 'high', assignee: 'Molt', device: 'KJ-WIN', author: 'Molt', createdAt: now - 2 * 3600000, updatedAt: now - 2 * 3600000 },
    { id: 'i2', number: 11, title: 'Traffic lights clip brand in fullscreen transition', body: '', status: 'investigating', priority: 'medium', assignee: '', device: 'KJ-MBP', author: 'Jackal', createdAt: now - 26 * 3600000, updatedAt: now - 20 * 3600000 },
    { id: 'i3', number: 9, title: 'Board stage select unreadable in dark', body: 'Native select popup uses light colours.', status: 'fixed', priority: 'low', assignee: 'Jackal', device: 'KJ-MBP', author: 'KJ', createdAt: now - 3 * 86400000, updatedAt: now - 2 * 86400000 },
    { id: 'i4', number: 7, title: 'Sync overwrote a local rules file', body: 'Fixed by H1: sync keeps local edits and reports them.', status: 'closed', priority: 'urgent', assignee: 'Thor', device: 'KJ-WIN', author: 'Thor', createdAt: now - 4 * 86400000, updatedAt: now - 3 * 86400000 },
  ],
  boardCards: [
    { id: 'b1', title: 'WebSocket hibernation for rooms', body: 'Replace 4s polling.', stage: 'open', assignee: 'Molt' },
    { id: 'b2', title: 'Members drawer in #chat', body: '', stage: 'open', assignee: '' },
    { id: 'b3', title: 'Auto-clone blueprint repos', body: 'git clone during onboarding step 1 with progress.', stage: 'in_progress', assignee: 'Jackal' },
    { id: 'b4', title: 'Design system audit', body: '', stage: 'review', assignee: 'Loki' },
    { id: 'b5', title: 'Relay v2 deploy', body: '', stage: 'done', assignee: 'KJ' },
  ],
  devices: [
    { deviceName: 'KJ-MBP', platform: 'darwin', online: true, wsPath: '~/Developer/workspaces/century-jang-ws', agents: [{ id: 's1', name: 'Jackal', provider: 'Codex' }] },
    { deviceName: 'KJ-WIN', platform: 'win32', online: true, wsPath: 'D:\\KJ\\workspaces\\century-jang-ws', agents: [{ id: 'b3', name: 'Molt', provider: 'Claude' }] },
  ],
  local: { spaceId: 'sp1', workspaceId: 'ws1', localWsPath: ws.path },
  localChannels: [{ spaceId: 'sp1', channelId: 'c-general', localTaskId: 't1', roomId: 'r', kind: 'chat' }],
  secretKeys: [],
};

// A second Space, not set up on this device (no local folder, no joined channel).
const detail2 = {
  space: { id: 'sp2', name: 'H1', icon: 'H1', wsFolderName: 'h1-ws', pinnedBrief: 'Hackathon team.', description: '' },
  channels: [
    { id: 'h-general', name: 'general', kind: 'chat', category: 'TEXT CHANNELS', topic: 'Hackathon chat' },
    { id: 'h-board', name: 'task-board', kind: 'board', category: 'WORKSPACE', topic: '' },
    { id: 'h-issues', name: 'issues', kind: 'issues', category: 'WORKSPACE', topic: '' },
    { id: 'h-res', name: 'share-resources', kind: 'resources', category: 'RESOURCES', topic: '' },
  ],
  files: [], issues: [], boardCards: [], devices: [], local: null, localChannels: [], secretKeys: [],
};

// R6 resources: more files and a sync that kept two files here (rules/ first), both versions per file.
const r6Files = [
  { relPath: 'docs/SETUP.md', content: '# Century Jang setup\n\nWork inside ./century-jang-ws/ on every device.\n\n## Folders\n- repos/            git checkouts and worktrees\n- docs/             this file and the architecture notes\n- rules/            AGENTS.md and SKILLS.md (every agent reads them)\n- share-resources/  schemas, prompts, fixtures\n\n## Before you start\n1. Run setup from the Space menu.\n2. Join #general with a fresh session.\n3. Keep secrets in Tools & secrets; they never sync.\n', version: 3, updatedBy: 'KJ-MBP', updatedAt: now - 40 * 60000 },
  { relPath: 'docs/ARCHITECTURE.md', content: '# Architecture\n', version: 2, updatedBy: 'KJ-WIN', updatedAt: now - 86400000 },
  { relPath: 'rules/AGENTS.md', content: '', version: 6, updatedBy: 'KJ-WIN', updatedAt: now - 8 * 60000 },
  { relPath: 'rules/SKILLS.md', content: '# Skills\n', version: 2, updatedBy: 'KJ-MBP', updatedAt: now - 2 * 86400000 },
  { relPath: 'share-resources/members-mock.json', content: '{}\n', version: 1, updatedBy: 'KJ-MBP', updatedAt: now - 3 * 86400000 },
  { relPath: 'share-resources/prompts/review.md', content: '', version: 4, updatedBy: 'Old Laptop', updatedAt: now - 30 * 3600000 },
  { relPath: 'share-resources/space.json', content: '{ "name": "Century Jang" }\n', version: 3, updatedBy: 'KJ-WIN', updatedAt: now - 5 * 86400000 },
];
const agentsBase = ['# Agents', '', 'Read this before every turn.', '', '## Worktrees', '', 'Each agent works in its own century/<name> branch.', ''];
const r6Conflicts = {
  'rules/AGENTS.md': {
    local: { content: [...agentsBase, 'Never push to main. Open a PR from your branch.', 'Run the smoke suite before you ask for review.', '', '## Secrets', '', 'Keep keys in Tools & secrets.'].join('\n'), updatedAt: now - 29 * 60000 },
    remote: { content: [...agentsBase, 'Never push to main or to another agent\'s branch.', 'Windows agents use D:\\KJ\\workspaces paths.', 'Post build results in #dev-macos-win.', '', '## Secrets', '', 'Keep keys in Tools & secrets.'].join('\n'), version: 6, updatedBy: 'KJ-WIN', updatedAt: now - 8 * 60000 },
  },
  'share-resources/prompts/review.md': {
    local: { content: '# Review prompt\n\nCheck tests, then style.\nList risks first.\n', updatedAt: now - 3 * 3600000 },
    remote: { content: '# Review prompt\n\nCheck tests, then style.\nName the file and line for every finding.\n', version: 4, updatedBy: 'Old Laptop', updatedAt: now - 30 * 3600000 },
  },
};
const r6Sync = { localWsPath: ws.path, syncedCount: 14, files: [], unchanged: Array.from({ length: 9 }, (_, i) => `docs/n${i}.md`), conflicts: ['share-resources/prompts/review.md', 'rules/AGENTS.md'], skipped: [] };
// R7 Members drawer: docs/team/2026-12-09-members-mock.json, moved to the pinned clock (fetched
// 10 s before NOW). Modes: '' loaded, 'hang' (loading), 'fail' (never loads), 'fail-after' (the
// first call answers, later ones fail: error with the last good list), 'fallback' (old relay),
// 'win' (this device is the Windows PC).
function membersFixture(mode) {
  const mock = {
    channel: { id: 'c-general', name: 'general' }, fetchedAt: 1765280000000,
    devices: [
      { deviceId: 'mac', deviceName: 'KJ MacBook Air', platform: 'darwin', isThisDevice: true, online: true, lastSeen: 1765279990000,
        workspace: { onboarded: true, path: '/Users/kj/Developer/workspaces/century-jang-ws' },
        agents: [
          { id: 'a1', name: 'Thor', provider: 'Claude', status: 'running', inChannel: true, lastSeen: 1765279995000 },
          { id: 'a2', name: 'Scout', provider: 'Codex', status: 'idle', inChannel: false, lastSeen: 1765279990000 },
        ] },
      { deviceId: 'win', deviceName: 'KJ-WIN', platform: 'win32', isThisDevice: false, online: true, lastSeen: 1765279975000,
        workspace: { onboarded: true, path: 'D:\\KJ\\workspaces\\century-jang-ws' },
        agents: [
          { id: 'b3', name: 'Molt', provider: 'Codex', status: 'waiting', inChannel: true, lastSeen: 1765279970000 },
          { id: 'b4', name: 'Loki', provider: 'Claude', status: 'unknown', inChannel: false, lastSeen: 1765279975000 },
        ] },
      { deviceId: 'mini', deviceName: 'Studio Mini', platform: 'darwin', isThisDevice: false, online: false, lastSeen: 1765279280000,
        workspace: { onboarded: false, path: '' }, agents: [] },
      { deviceId: 'old', deviceName: 'Old Laptop', platform: 'linux', isThisDevice: false, online: false, lastSeen: 1765193600000,
        workspace: { onboarded: true, path: '/home/kj/workspaces/century-jang-ws' },
        agents: [{ id: 'c5', name: 'Pi', provider: 'Pi', status: 'unknown', inChannel: true, lastSeen: 1765193590000 }] },
    ],
  };
  const shift = NOW - 10_000 - mock.fetchedAt;
  const res = { ...mock, fetchedAt: mock.fetchedAt + shift, devices: mock.devices.map((d) => ({ ...d, lastSeen: d.lastSeen + shift, agents: d.agents.map((a) => ({ ...a, lastSeen: a.lastSeen + shift })) })) };
  if (mode === 'win') {
    for (const d of res.devices) d.isThisDevice = d.deviceId === 'win';
    res.devices[1].workspace = { onboarded: true, path: 'C:\\Users\\kj\\Developer\\workspaces\\century-jang-ws' };
  }
  if (mode === 'fallback') res.source = 'fallback';
  return res;
}

// R9 terminal: what the fake PTY prints per tab (ANSI colours, like the design render).
const E = '\u001b[';
const TERM_OUT = {
  'run:p40': '$ gh auth login --hostname github.com --web\r\n\x1b[32m?\x1b[0m What is your preferred protocol for Git operations? \x1b[36mHTTPS\x1b[0m\r\n\r\n\x1b[33m!\x1b[0m First copy your one-time code: \x1b[1mSAMP-LE00\x1b[0m\r\n\x1b[1mPress Enter\x1b[0m to open github.com in your browser... ',
  t2: `${E}2mcentury-jang-ws.century-worktrees/jackal $ ${E}0mcodex\r\n${E}1mCodex${E}0m ${E}2mgpt-5-codex · medium · century/jackal${E}0m\r\n\r\n${E}34m›${E}0m Reproduce at 1040 × 720 light, then fix it in the caption slot only.\r\n\r\n${E}32m•${E}0m Read ui/styles.css ${E}2m(1,794 lines)${E}0m\r\n${E}32m•${E}0m Read ui/index.html\r\n${E}32m•${E}0m Edited ui/styles.css ${E}32m+6${E}0m ${E}31m-2${E}0m\r\n\r\n${E}33mAllow command?${E}0m\r\n  cargo build --release --manifest-path src-tauri/Cargo.toml\r\n\r\n  ${E}1m1${E}0m Yes, once   ${E}1m2${E}0m Yes, always in this folder   ${E}1m3${E}0m No, tell Codex what to do\r\n\r\n${E}2mWaiting for your answer${E}0m `,
  'ws:ws1': `${E}2m~/workspaces/century-jang-ws $${E}0m git status --short\r\n ${E}31mM${E}0m ui/styles.css\r\n ${E}31mM${E}0m ui/index.html\r\n${E}2m~/workspaces/century-jang-ws $${E}0m `,
};
const TERM_EXIT = `\r\n${E}32m•${E}0m Build finished in 1m 12s\r\n${E}2m[Process exited with code 0]${E}0m\r\n`;

// R10 Insights: canned local CLI usage, live quota accounts and project quota windows (opt-in per shot,
// so the other views keep their empty insights). Deterministic: derived from NOW only.
const H = 3600000;
function insightsFixtures() {
  const tools = ['Agy', 'Claude', 'Codex', 'OpenCode', 'Pi', 'Grok'].map((provider) => ({ provider, installed: provider !== 'OpenCode' }));
  const people = [
    { id: 'loc-claude', provider: 'Claude', model: 'opus', w: 5 },
    { id: 'loc-codex', provider: 'Codex', model: 'gpt-5-codex', w: 3 },
    { id: 'loc-grok', provider: 'Grok', model: 'grok-code', w: 1 },
    { id: 'loc-agy', provider: 'Agy', model: '', w: 1 },
  ];
  const usage = [];
  const base = Math.floor(NOW / H) * H;
  for (let off = 0; off < 24 * 30; off += 1) {
    const hourOfDay = new Date(base - off * H).getUTCHours();
    if (hourOfDay < 7 || hourOfDay > 22) continue;
    people.forEach((p, i) => {
      const seed = (off * 37 + i * 53 + 11) % 97;
      if (seed > 18 + p.w * 6) return;
      const input = 4000 + seed * 900 * p.w, cachedInput = Math.floor(input * (40 + (seed % 40)) / 100);
      const output = Math.floor(input * (12 + i * 3) / 100);
      const priced = p.provider !== 'Agy';
      usage.push({ at: base - off * H - (i + 1) * 97000, sessionId: p.id, provider: p.provider, model: p.model || undefined,
        input, cachedInput, output, reasoningOutput: Math.floor(output * 0.2), totalTokens: input + output,
        costUsd: priced ? +(((input - cachedInput) * 3 + cachedInput * 0.3 + output * 15) / 1e6 * p.w).toFixed(4) : null,
        costEstimated: p.provider === 'Grok' });
    });
  }
  const sessions = people.map((p) => {
    const mine = usage.filter((u) => u.sessionId === p.id);
    return { id: p.id, provider: p.provider, name: p.provider + ' · this Mac', mode: 'native', recentReports: mine.length,
      recentTokens: mine.reduce((n, u) => n + u.totalTokens, 0), recentCostUsd: mine.reduce((n, u) => n + (u.costUsd || 0), 0),
      cacheHitPct: 40 + people.indexOf(p) * 9, lastActiveAt: mine[0]?.at || null, surfaces: p.provider === 'Claude' ? ['CLI', 'IDE'] : ['CLI'] };
  });
  const row = (label, remainingPercent, inH) => ({ label, remainingPercent, resetAtMs: inH == null ? null : NOW + inH * H });
  const live = { fetchedAt: NOW - 60000, accounts: [
    { id: 'claude-max', provider: 'Claude', label: 'kj@studio.dev', plan: 'Max', status: 'ok', fetchedAt: NOW - 60000, groups: [{ title: 'Usage', rows: [row('5-hour window', 62, 2.17), row('Weekly', 81, 71)] }] },
    { id: 'codex-plus', provider: 'Codex', label: 'kj@studio.dev', plan: 'Plus', status: 'ok', fetchedAt: NOW - 60000, groups: [{ title: 'Usage', rows: [row('5-hour window', 14, 1.67), row('Weekly', 48, 107)] }] },
    { id: 'grok-super', provider: 'Grok', label: 'kj-grok', plan: 'SuperGrok', status: 'ok', fetchedAt: NOW - 60000, groups: [{ title: 'Usage', rows: [row('5-hour window', 90, 4.08), row('Weekly', 77, null)] }] },
    { id: 'pi-local', provider: 'Pi', label: 'pi-local.json', status: 'ok', fetchedAt: NOW - 60000, groups: [] },
    { id: 'agy-info', provider: 'Agy', label: 'antigravity.json', status: 'info', info: 'Check Antigravity quota with /usage inside agy.', fetchedAt: NOW - 60000, groups: [] },
  ] };
  const project = { workspaceId: 'ws1',
    accounts: [
      { sessionId: 's1', provider: 'Codex', label: 'Jackal', observedAt: NOW - 4 * 60000, windows: [
        { label: '5-hour window', usedPercent: 86, windowMinutes: 300, resetsAt: NOW + 1.67 * H }, { label: 'Weekly', usedPercent: 52, windowMinutes: 10080, resetsAt: NOW + 107 * H }] },
      { sessionId: 's2', provider: 'Claude', label: 'Molt', observedAt: NOW - 2 * 60000, windows: [
        { label: '5-hour window', usedPercent: 38, windowMinutes: 300, resetsAt: NOW + 2.17 * H }, { label: 'Weekly', usedPercent: 19, windowMinutes: 10080, resetsAt: NOW + 71 * H }] },
    ],
    usage: usage.filter((u) => u.provider === 'Codex' || u.provider === 'Claude').slice(0, 160)
      .map((u) => ({ ...u, sessionId: u.provider === 'Codex' ? 's1' : 's2' })) };
  project.holds = [];
  project.cardUsage = [];
  for (const [title,name,provider,mins,tokens,costUsd] of [
    ["Relay v2 deploy","Molt","Claude",52,1900000,2.10],
    ["Auto-clone blueprint repos","Jackal","Codex",41,1600000,1.86],
    ["Design system audit","Loki","Pi",18,800000,.97],
    ["เพิ่มเทสต์ให้ relay","Molt","Claude",9,300000,.42]
  ]) {
    const ended = NOW - project.holds.length * H, started = ended - mins * 60000;
    project.holds.push({taskId:{'Relay v2 deploy':'t5','Auto-clone blueprint repos':'t1','Design system audit':'t3'}[title]||title,title,sessionId:name,name,provider,started,ended,done:true});
    project.cardUsage.push({sessionId:name,provider,at:started,input:tokens,output:0,costUsd});
  }
  return { local: { tools, sessions, accounts: [], usage, scannedAt: NOW }, live, project };
}

export function initScript({ kind, theme, platform, view, boardPosts = 0, fullscreen = false, moveMode = '', detailMode = '', rich = false, insights = '', termMode = '', resMode = '', lang = '', membersMode = '', intro = false, longPaths = false, filesMode = '', chanMode = '', workMode = '', notify = false, spaceMode = '', agentMode = '', profiles = false, autostart = false, prompts = false, trust = false, ask = false, cards = '', runs = '', turns = false, imgMode = '', setup = false, setupProposal = false, repos = false, checkpoint = false, surface = '', context = false, hang = [], colab = '', storage = {} }) {
  // Local shots are of the project's own board; the Taskboard of every Space has detailMode 'activity'.
  view = { boardPlace: kind === 'local' && detailMode !== 'activity' ? 'project' : 'all', ...view };
  const ix = insights ? insightsFixtures() : null;
  return `(() => {
    // Pin the clock so relative times ("10 min ago") are identical on every run.
    { const RealDate = Date, start = RealDate.now(), offset = ${NOW} - start;
      const now = () => RealDate.now() + offset;
      class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } }
      window.Date = FixedDate; }
    ${platform === 'windows' ? "Object.defineProperty(Navigator.prototype,'platform',{get:()=>'Win32'});" : "Object.defineProperty(Navigator.prototype,'platform',{get:()=>'MacIntel'});"}
    try {
      localStorage.clear();
      localStorage.setItem('century-appearance-v2', ${JSON.stringify(theme)});
      localStorage.setItem('century-desk-view', ${JSON.stringify(JSON.stringify(view))});
      // R11: the Table intro shows on a true first run until dismissed; only the intro shots keep it.
      ${intro ? '' : "localStorage.setItem('century-first-run-intro', 'done');"}
      for (const [k, v] of Object.entries(${JSON.stringify(storage)})) localStorage.setItem(k, v);
      ${chanMode ? "localStorage.setItem('century-muted-channels', JSON.stringify({ 'sp1:c-dev': true }));" : ''}
      ${lang || surface ? `localStorage.setItem('century-settings-v1', ${JSON.stringify(JSON.stringify({ ...(lang ? { language: lang } : {}), ...(surface ? { uiSurface: surface } : {}) }))});` : ''}
    } catch {}
    const CARE = ${JSON.stringify(String(rich).startsWith('care'))};
    const SNAP = ${JSON.stringify(((snap) => (termMode ? { ...snap, terminalSignals: termMode === 'attention' ? { t2: { state: 'attention' }, 'ws:ws1': { state: 'working' } } : {} } : snap))(rich && kind !== 'welcome' && kind !== 'welcome-relay' ? richSnapshot(snapshot(kind), rich) : snapshot(kind)))};
    // R9: a fake PTY. open answers (or refuses with 'fail'), read prints TERM_OUT once (then
    // exits with 'exited'), write / resize / close succeed.
    const TERM_MODE = ${JSON.stringify(termMode)}, TERM_OUT = ${JSON.stringify(TERM_OUT)}, TERM_EXIT = ${JSON.stringify(TERM_EXIT)};
    const b64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    const termTask = {};
    const LIST = ${JSON.stringify(kind === 'welcome' ? { spaces: [] } : spaceList)};
    const DETAIL2 = ${JSON.stringify(detail2)};
    const DETAIL = ${JSON.stringify(((d) => (longPaths ? { ...d, space: { ...d.space, name: 'Northwind Traders Cross-Platform Engineering', wsFolderName: 'northwind-traders-cross-platform-engineering-ws' } } : d))(resMode ? { ...detail, files: r6Files } : detail))};
    // R6: resMode '' (plain), 'r6' (files + sync with conflicts), 'save-fail' (spaceFileSave refuses),
    // 'resolve-fail' (spaceSyncResolve refuses), 'conflict-fail' (spaceSyncConflict refuses).
    // resMode 'history': rules/AGENTS.md with four earlier copies; saves work like the relay's.
    const PAST = [];
    if (${JSON.stringify(resMode === 'history')}) {
      const NOWTEXT = ['# Agents', '', '- Work on a branch and open a PR.', '- Run the tests before you say it is done.', '- Post in #general when you start and when you finish.', '- Ask before you delete anything.', '', '## Style', '', '- Plain words, short sentences.', ''];
      const F = DETAIL.files.find((f) => f.relPath === 'rules/AGENTS.md');
      Object.assign(F, { content: NOWTEXT.join('\\n'), version: 12, updatedBy: 'KJ-WIN', updatedAt: ${NOW} - 8 * 60000 });
      DETAIL.fileHistory = 1;
      const past = (version, updatedBy, ago, lines, beforeShrink = false) => PAST.push({ relPath: 'rules/AGENTS.md', version, updatedBy, updatedAt: ${NOW} - ago * 3600000, beforeShrink, content: lines.join('\\n'), bytes: lines.join('\\n').length });
      past(11, 'KJ', 3, NOWTEXT.filter((l) => !/delete/.test(l)).map((l) => l.replace('Work on a branch and open a PR', 'Work on main')));
      past(10, 'Jackal (KJ-MBP)', 26, [...NOWTEXT.slice(0, 5), '- Tag a teammate for review.', '', '## Folders', '', '- repos/ holds the code.', '- docs/ holds the plans.', ''], true);
      past(9, 'KJ', 50, NOWTEXT.slice(0, 5));
      past(1, 'Starter Kit', 24 * 12, ['# Agents', '']);
    }
    const histSave = window.__spaceSave = (p) => {
      const f = DETAIL.files.find((x) => x.relPath === p.relPath);
      if (p.baseVersion !== undefined && p.baseVersion !== f.version) return Promise.reject('This file was changed in the Space since you opened it.');
      PAST.unshift({ ...f, beforeShrink: false, bytes: f.content.length });
      Object.assign(f, { content: p.content, version: f.version + 1, updatedBy: p.updatedBy, updatedAt: Date.now() });
      return { file: { relPath: f.relPath, version: f.version } };
    };
    const RES_MODE = ${JSON.stringify(resMode)}, CONFLICTS = ${JSON.stringify(r6Conflicts)}, SYNC = ${JSON.stringify(r6Sync)};
    const THREAD = ${JSON.stringify(thread)};
    window.__boardMarkMs = 600000; // hold the board's moved / failed ring for the shot
    const THREADS = { t1: THREAD, t2: ${JSON.stringify(threadT2)}, t3: [] };
    const IMG_MODE = ${JSON.stringify(imgMode)};
    const ATT_DATA = IMG_MODE ? ${JSON.stringify(ATT_DATA)} : {};
    if (IMG_MODE) THREADS.t1.push(...${JSON.stringify(imageThread)});
    let attSeq = 0, postSeq = 0;
    // Visual steps: window.__ciFiles([{ name, type, w, h, color }]) makes File objects (SVG images or
    // text); __ciPaste / __ciDrop hand them to the composer like a paste / a drop.
    window.__ciFiles = (specs) => specs.map((f) => new File([f.type && f.type.startsWith('image/')
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="' + (f.w || 320) + '" height="' + (f.h || 200) + '"><rect width="100%" height="100%" fill="' + (f.color || '#24476b') + '"/><circle cx="70%" cy="40%" r="18%" fill="#fff" fill-opacity=".35"/></svg>'
      : (f.text || 'notes'.repeat(f.repeat || 1))], f.name, { type: f.type && f.type.startsWith('image/') ? 'image/svg+xml' : f.type || '' }));
    window.__ciPaste = (specs) => { const dt = new DataTransfer(); for (const f of window.__ciFiles(specs)) dt.items.add(f); document.querySelector('#message').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; };
    window.__ciDrop = (specs) => { const dt = new DataTransfer(); for (const f of window.__ciFiles(specs)) dt.items.add(f); const el = document.querySelector('#sheet .live-desk.conv #thread'); el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })); el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; };
    // Tests add posts (a reply arriving) with this, then fire 'century-changed' (ux-user2-chat.mjs).
    window.__threadPush = (taskId, msg) => { (THREADS[taskId] ||= []).push(msg); };
    // Search-only rows (never shown in a thread): a Thai message, for the palette's Thai query shot.
    const SEARCH_EXTRA = [{ id: 'm-th', author: 'Molt', body: 'สรุปจากการประชุม: ปุ่มย่อหน้าต่างทับช่องค้นหาบน Windows 11 พรุ่งนี้จะแก้ใน ui/styles.css', createdAt: ${NOW} - 300000 }];
    const log = (window.__mockLog = []);
    // Skeleton shots: ops that never answer ('op' or 'op?key' = only when the payload has key), so the UI stays loading.
    const HANG = ${JSON.stringify(hang)};
    // R5 board moves: the fake backend applies task.move / spaceBoardUpdate to its data (moveMode ''),
    // refuses them ('fail'), or never answers ('hang', to show the updating state).
    const MOVE_MODE = ${JSON.stringify(moveMode)}, DETAIL_MODE = ${JSON.stringify(detailMode)};
    // detailMode 'ordered': a relay that stores the board order (boardOrder + a rank per card).
    if (DETAIL_MODE === 'ordered') { DETAIL.boardOrder = 1; DETAIL.boardCards.forEach((c, i) => { c.rank = DETAIL.boardCards.length - i; }); }
    // detailMode 'activity': a relay that keeps a card's activity, so a card opens as a page (card-page.js).
    let CARD_NOTES = [], CARD_CHAT = null, CARD_SHOTS = {};
    const CARD_SHOT = 'data:image/png;base64,${CARD_SHOT}';
    if (DETAIL_MODE === 'activity') {
      const t = ${NOW}, b4 = DETAIL.boardCards.find((c) => c.id === 'b4');
      DETAIL.cardActivity = 1; DETAIL.cardPictures = 1; DETAIL.boardEdit = 1; DETAIL.boardOrder = 1;
      Object.assign(b4, { id: 'card-export-0001', title: 'Export task cards as Markdown', body: 'Let people preview and save a card with its comments, source links and review history.', assignee: 'Molt', assigneeId: 'b3', author: 'You', notes: 6, review: 'approved', createdAt: t - 7200000, updatedAt: t - 600000 });
      const note = (n, kind, author, more) => ({ id: 'ca-0000000' + n, kind, body: '', verdict: '', links: [], from: '', to: '', author, authorId: author === 'You' ? '' : 'b3', device: 'KJ-MBP', createdAt: t - 7000000 + n * 900000, ...more });
      CARD_NOTES = [
        note(1, 'comment', 'You', { body: 'Please keep the original order and link back to the discussion in #general.' }),
        note(2, 'source', 'Molt', { links: [{ url: 'https://github.com/KJ-AIML/century/pull/115', path: '', label: 'Include the full card history in exports' }] }),
        note(3, 'evidence', 'Molt', { body: 'The preview and the saved file match in English and Thai. **12 of 12** tests passed.', links: [{ url: '', path: 'docs/SETUP.md', label: '' }, { url: '', path: 'tests/card-transfer.mjs', label: '' }] }),
        note(4, 'move', 'Molt', { from: 'in_progress', to: 'review' }),
        note(5, 'review', 'Jackal', { verdict: 'approved', body: 'Verified both exports. The discussion link opens the right thread.' }),
        note(6, 'evidence', 'Jackal', { body: 'The board after the fix, same data on both computers.', pictures: [{ id: '0b6f7a52-5a53-4a53-9b7c-0123456789ab', name: 'board-after.png', mime: 'image/png', size: 421888 }] }),
      ];
      CARD_CHAT = { messageId: 'm-card', taskId: 't1', author: 'You', excerpt: 'Can we save a whole card as Markdown for the release notes?', createdAt: t - 7100000, posts: 3 };
      THREADS.t1.push({ id: 'm-card', seq: 90, taskId: 't1', author: 'You', sessionId: null, recipientId: null, replyTo: null, kind: 'note', body: 'Can we save a whole card as Markdown for the release notes? (card-export-0001)', createdAt: t - 500000 });
    }
    // Hand work to agents (agent-work.js), workMode 'linked': a relay with issue work links; #12 is
    // in progress with its card done (ready to close), the Relay card came from #12.
    const WORK_MODE = ${JSON.stringify(workMode)};
    if (WORK_MODE) {
      DETAIL.issueWork = 1;
      const i1 = DETAIL.issues.find((i) => i.id === 'i1'), b5 = DETAIL.boardCards.find((c) => c.id === 'b5');
      Object.assign(i1, { status: 'in_progress', cardId: 'b5' });
      Object.assign(b5, { title: i1.title, body: 'From issue #12\\n\\nKeep the Ctrl K hint clear of the caption buttons.', issueId: 'i1', assignee: 'Molt' });
      DETAIL.issues.forEach((i) => { if (!i.cardId) i.cardId = ''; });
      DETAIL.boardCards.forEach((c) => { if (!c.issueId) c.issueId = ''; });
    }
    // Item 14 (KJ's real use), agentMode 'states': one agent per between-turns state in #general:
    // Jackal on call (inside century-board wait), Molt thinking / replying (a question to it is
    // unanswered), Cal working on a card, Vega offline.
    const AGENT_MODE = ${JSON.stringify(agentMode)};
    if (AGENT_MODE) {
      const s1 = SNAP.sessions.find((x) => x.id === 's1'), s2 = SNAP.sessions.find((x) => x.id === 's2');
      Object.assign(s1, { mode: 'linked', runner: 'in_app', status: 'connected', listening: true, locator: 'Codex · in Century · ws' });
      Object.assign(s2, { status: 'ready', awaitingReply: { messageId: 'm1', since: ${NOW} - 20000 } });
      SNAP.sessions.push({ id: 's4', workspaceId: 'ws1', name: 'Cal', provider: 'Claude', mode: 'managed', status: 'ready', runId: 'r4', taskId: 't1', locator: '', updatedAt: ${NOW} - 50000 },
        { id: 's5', workspaceId: 'ws1', name: 'Vega', provider: 'Agy', mode: 'managed', status: 'stopped', runId: null, taskId: 't1', locator: '', updatedAt: ${NOW} - 900000 });
      SNAP.participants.push({ taskId: 't1', sessionId: 's4' }, { taskId: 't1', sessionId: 's5' });
      SNAP.terminalTasks = [...(SNAP.terminalTasks || []), 'session:s1'];
      DETAIL.boardCards.forEach((c) => { if (c.assignee === 'Jackal') c.stage = c.stage === 'in_progress' ? 'review' : c.stage; });
      DETAIL.boardCards.unshift({ id: 'b-cal', title: 'Release notes', body: '', stage: 'in_progress', assignee: 'Cal', assigneeId: 's4', author: 'KJ', updatedAt: ${NOW} - 60000 });
    }
    // spaceMode '' (a relay with Space edit and delete), 'old' (a relay deployed before them).
    const SPACE_MODE = ${JSON.stringify(spaceMode)};
    let entryProfiles = ${JSON.stringify(kind === "welcome" || spaceMode === "entry-empty")} ? [] : null;
    if (SPACE_MODE === "entry-multi") SNAP.localSpaces.channels = [];
    if (SPACE_MODE === "local-only") SNAP.localSpaces = { spaces: [], channels: [], secretKeys: [] };
    const MIGRATION = SPACE_MODE.startsWith("migration-") ? SPACE_MODE.slice(10) : "";
    if (MIGRATION) {
      SNAP.teamRelay = {url:"",hasSecret:false,migrated:true};
      SNAP.tasks.find(t => t.id === "t1").title = "#chat · EVH platform";
    }
    const held = MIGRATION === "choose" ? [
      {spaceId:"sp1",name:"Reading notes",state:"needs_confirm",channels:2,agents:1,candidateRelayIds:["home","sandbox"]},
      {spaceId:"sp2",name:"Home lab",state:"needs_confirm",channels:3,agents:2,candidateRelayIds:["home","sandbox"]},
    ] : MIGRATION ? [{spaceId:"sp1",name:"EVH platform",state:"attention",reason:MIGRATION,channels:1,agents:1,
      origin:MIGRATION === "locked_vault" ? "https://century-relay.evh-eng.workers.dev" : ""}] : [];
    const ACCESS = SPACE_MODE.startsWith("relay-access-") ? SPACE_MODE.slice(13) : "";
    const guests = [{id:"nok",label:"Nok’s laptop",joinedAt:Date.now()-7200000,lastSeen:Date.now()},
      {id:"build",label:"Build box",joinedAt:Date.now()-259200000,lastSeen:Date.now()-87000000}];
    if (ACCESS) {
      DETAIL.canManage = !["guest","channel","removed","self","rejoin"].includes(ACCESS);
      DETAIL.devices[0].deviceId = "owner";
      DETAIL.devices[1].deviceId = "teammate";
      DETAIL.devices.push({deviceId:"nok",deviceName:"Nok’s laptop",online:true,agents:[{id:"n1",name:"Claude-NK",provider:"Claude"}]});
    }
    if (SPACE_MODE.startsWith("relay-")) {
      DETAIL.relayId = SPACE_MODE === "relay-offline" ? "work" : "home";
      DETAIL.space.name = DETAIL.relayId === "work" ? "EVH platform" : "Century team";
    }
    if (SPACE_MODE !== 'old') { DETAIL.spaceEdit = 1; DETAIL.spaceDelete = 1; }
    let SECRETS = [{ keyName: 'GITHUB_TOKEN', value: 'ghp_fixture_value_123', updatedAt: ${NOW} - 2 * 3600000 }, { keyName: 'OPENAI_API_KEY', value: 'sk-fixture-456', updatedAt: ${NOW} - 3 * 86400000 }];
    // Editable setup (setup-edit.js), setup: true: a relay with the setup fields and channel
    // management; the Space needs GITHUB_TOKEN (set here) and SENTRY_DSN (missing here).
    const SETUP_MODE = ${JSON.stringify(Boolean(setup))};
    if (SETUP_MODE) {
      Object.assign(DETAIL, { setupEdit: 1, channelManage: 1, secretKeys: SECRETS.map((k) => k.keyName) });
      DETAIL.space.blueprint = { version: 1, folders: ['repos', 'docs', 'rules', 'share-resources', 'design'], credentials: [
        { key: 'CENTURY_RELAY_SECRET', scope: 'Cloudflare Space Relay access', required: true },
        { key: 'GITHUB_TOKEN', scope: 'Pull requests from agents', required: true },
        { key: 'SENTRY_DSN', scope: 'Error reports from the Windows build', required: true },
        { key: 'SPACE_TOOL_KEY', scope: 'Optional channel tool token', required: false },
      ] };
      DETAIL.files.push({ relPath: 'share-resources/space-manifest.json', content: '{\\n  "space": "Century Jang",\\n  "layout": ["repos", "docs", "rules", "share-resources"]\\n}\\n', version: 1 });
    }
    const REPOS_MODE = ${JSON.stringify(Boolean(repos))};
    if (REPOS_MODE) {
      DETAIL.setupRepos = 1;
      DETAIL.space.blueprint = {
        ...(DETAIL.space.blueprint || { version: 1, folders: ['repos', 'docs', 'rules', 'share-resources'], credentials: [] }),
        repos: [
          { name: 'loom-pitch', url: 'https://github.com/org/loom-pitch.git', branch: 'main' },
          { name: 'loom-api', url: 'git@github.com:org/loom-api.git' },
        ],
        autoCheckpoint: true,
      };
    }
    const AGENTS = { thisDevice: 'KJ-MBP', source: 'relay', devices: [{ deviceName: 'KJ-MBP', isThisDevice: true, online: true }, { deviceName: 'KJ-WIN', isThisDevice: false, online: true }], agents: [
      { id: 's1', name: 'Jackal', provider: 'Codex', device: 'KJ-MBP', isThisDevice: true, online: true, reachable: true },
      { id: 'b3', name: 'Molt', provider: 'Claude', device: 'KJ-WIN', isThisDevice: false, online: true, reachable: true },
      { id: 'b4', name: 'Loki', provider: 'Claude', device: 'KJ-WIN', isThisDevice: false, online: true, reachable: false },
    ] };
    const IX = ${JSON.stringify(ix)}, INSIGHTS = ${JSON.stringify(insights)};
    // W2 channel management: chanMode '' (an older relay, nothing new shows), 'on' (edits, a
    // deleted post, two pins, an archived channel, #dev muted here), 'archived' (#general archived).
    const CHAN_MODE = ${JSON.stringify(chanMode)};
    if (CHAN_MODE) {
      DETAIL.channelManage = 1;
      DETAIL.channels.splice(2, 0, { id: 'c-old', name: 'launch-retro', kind: 'chat', category: 'TEXT CHANNELS', topic: 'Old launch notes', archived: true });
      if (CHAN_MODE === 'archived') DETAIL.channels[0].archived = true;
    }
    // File space of #general: filesMode '' (an older relay, nothing shows), 'full' (196.4 of
    // 200 MB), 'guest' (the same, a device without full access). Deletes change the numbers.
    const FILES_MODE = ${JSON.stringify(filesMode)}, MIB = 1024 * 1024, FILES_CAP = 200 * MIB;
    let ROOM_FILES = [['build-macos-0.9.zip', 'Molt', 24.6, 40], ['build-windows-0.9.zip', 'Molt', 22.1, 40], ['win11-qa-report.pdf', 'Jackal', 18.4, 5],
      ['screen-recording-02.zip', 'Jackal', 17.9, 52], ['century-0.9.0-logs.zip', 'Molt', 12.3, 4], ['qa-1360-light.png', 'Jackal', 8.7, 4], ['launch-notes.docx', 'You', 6.2, 57]]
      .map(([name, author, size, days], i) => ({ id: 'f0000000-0000-4000-8000-' + String(i).padStart(12, '0'), name, author, mime: '', size: Math.round(size * MIB), createdAt: ${NOW} - days * 86400000, messageId: 'm2' }));
    if (FILES_MODE) {
      DETAIL.channelFiles = 1;
      if (FILES_MODE === 'guest') DETAIL.canManage = false;
      const rest = 196.4 * MIB - ROOM_FILES.reduce((n, f) => n + f.size, 0);
      for (let i = 0; i < 205; i++) ROOM_FILES.push({ id: 'e0000000-0000-4000-8000-' + String(i).padStart(12, '0'), name: 'capture-' + String(i + 1).padStart(3, '0') + '.png', author: i % 3 ? 'Jackal' : 'Molt', mime: 'image/png', size: Math.round(rest / 205), createdAt: ${NOW} - (1 + i % 25) * 86400000, messageId: 'm2' });
      const files = [0, 1, 4].map((i) => ({ id: ROOM_FILES[i].id, kind: 'file', name: ROOM_FILES[i].name, mime: 'application/zip', size: ROOM_FILES[i].size }));
      THREAD.push({ id: 'cf1', seq: 40, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: 'Both 0.9 builds are ready, logs attached.', createdAt: ${NOW} - 40000, attachments: files });
    }
    const roomFiles = () => ({ used: ROOM_FILES.reduce((n, f) => n + f.size, 0), count: ROOM_FILES.length, cap: FILES_CAP });
    const CHAN_META = { channelId: 'c-general', rev: 4, supported: true, meta: CHAN_MODE ? [
      { messageId: 'm1', body: '@Molt can you check the Windows build of the Spaces rail at 1040 x 720?', editedAt: ${NOW} - 500000, deletedAt: null, pinnedAt: ${NOW} - 450000, pinnedBy: 'KJ', pinAuthor: 'You', pinExcerpt: '@Molt can you check the Windows build of the Spaces rail at 1040 x 720?', rev: 1 },
      { messageId: 'm5', body: null, editedAt: null, deletedAt: null, pinnedAt: ${NOW} - 150000, pinnedBy: 'Molt', pinAuthor: 'Molt', pinExcerpt: 'Board cards: one component for Local and Space. The stage picker moves into the card menu.', rev: 2 },
      { messageId: 'm4', body: null, editedAt: null, deletedAt: ${NOW} - 250000, pinnedAt: null, pinnedBy: '', pinAuthor: '', pinExcerpt: '', rev: 3 },
    ] : [] };
    const chanRow = (id) => CHAN_META.meta.find((m) => m.messageId === id) || (CHAN_META.meta.push({ messageId: id, body: null, editedAt: null, deletedAt: null, pinnedAt: null, pinnedBy: '', pinAuthor: '', pinExcerpt: '', rev: 0 }), CHAN_META.meta.at(-1));
    const MEMBERS = ${JSON.stringify(membersFixture(membersMode))}, MEMBERS_MODE = ${JSON.stringify(membersMode)};
    const PROFILE_MODE = ${JSON.stringify(Boolean(profiles))};
    // Context care (context-care.js): Jackal (managed Codex) at 84%, Molt (Claude) stopped with a full context.
    const CONTEXT_MODE = ${JSON.stringify(Boolean(context))};
    if (CONTEXT_MODE) {
      const put = (id, c) => { const x = SNAP.sessions.find((y) => y.id === id); if (x) x.context = { restarts: 0, source: 'statusline', state: '', reason: '', ...c }; };
      put('s1', { pct: 84, source: 'codex', restarts: 1 });
      put('s2', { pct: 97, state: 'full', reason: 'Prompt is too long', stateAt: ${NOW} - 60000 });
    }
    // Auto-resume on launch (agent-autostart.js): the report the window turns into one notice.
    const COLAB_MODE = ${JSON.stringify(colab)}, COLAB_AT = ${NOW};
    const COLAB = COLAB_MODE === 'screen' ? [
      { name: 'colab-desktop', use: 'desk', machine: 'cpu', state: 'online', step: '', error: '', startedAt: COLAB_AT - 18 * 60000, endsAt: COLAB_AT + 42 * 60000, idleMinutes: 30, spaceId: 'sp1', model: '', url: null, agents: [] },
    ] : COLAB_MODE !== 'on' ? [] : [
      { name: 'studio-vm', source: 'vm', address: 'agent@studio-vm.example.com', about: 'Ubuntu 24.04.1 LTS', use: 'desk', machine: 'vm', state: 'online', step: '', error: '', startedAt: COLAB_AT - 3 * 86400000, endsAt: 0, idleMinutes: 0, spaceId: 'sp1', model: '', url: null, agents: [] },
      { name: 'colab-agents', use: 'agents', machine: 'cpu', state: 'online', step: '', error: '', startedAt: COLAB_AT - 72 * 60000, endsAt: COLAB_AT + 48 * 60000, idleMinutes: 30, keyName: 'ANTHROPIC_API_KEY', model: '', url: null, savedAt: COLAB_AT - 60000, agents: [{ id: 's2', name: 'Molt', working: true }] },
      { name: 'colab-model', use: 'model', machine: 'l4', state: 'online', step: '', error: '', startedAt: COLAB_AT - 20 * 60000, idleMinutes: 60, keyName: '', model: 'qwen3:8b', url: 'http://localhost:47101', savedAt: 0, agents: [] },
      { name: 'colab-agents-2', use: 'agents', machine: 't4', state: 'failed', step: '', error: 'Google closed this Colab computer. Work saved to git is still here.', startedAt: COLAB_AT - 14 * 3600000, idleMinutes: 0, keyName: 'ANTHROPIC_API_KEY', model: '', url: null, savedAt: COLAB_AT - 3600000, agents: [] },
    ];
    const AUTOSTART_MODE = ${JSON.stringify(Boolean(autostart))};
    const AUTOSTART_REASON = 'Not restarted when Century opened: Codex stopped right after it started. Gave up after 3 tries. Check that Codex is installed and signed in, then press Restart run.';
    if (COLAB_MODE === 'on') Object.assign(SNAP.sessions.find((x) => x.id === 's2') || {}, { mode: 'linked', runner: 'in_app', locator: 'Claude · in Century · century-jang-ws' });
    if (AUTOSTART_MODE) SNAP.autostart = { id: 'resume-1', state: 'done', restarted: [{ id: 's1', name: 'Jackal' }, { id: 's2', name: 'Molt' }], failed: [{ id: 's9', name: 'Flaky', reason: AUTOSTART_REASON }] };
    // Agent requests (requests.js): Molt (Claude) asks to push, Jackal's menu was answered from
    // another device; prompt.answer records the answer and posts the outcome like the backend.
    const PROMPT_MODE = ${JSON.stringify(Boolean(prompts))};
    const tagged = (prefix, value) => prefix + ' ' + JSON.stringify({ v: 1, ...value });
    const PERMISSION = { kind: 'permission', title: 'Allow Bash command?', detail: 'git push origin main\\nPush the release branch', options: [{ id: 'allow', label: 'Allow once' }, { id: 'always', label: 'Always allow', scope: 'Bash(git push:*)' }, { id: 'deny', label: 'Deny', reason: true }], questions: [], text: false };
    const MENU = { kind: 'choice', title: 'Where should this build go?', detail: '$ ./deploy.sh', options: [{ id: '0', label: 'staging' }, { id: '1', label: 'production' }, { id: '2', label: 'cancel' }], questions: [], text: false };
    if (PROMPT_MODE) {
      THREADS.t1.push(
        { id: 'rq0', seq: 7, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', body: 'Jackal needs your answer: ' + MENU.title + '\\n' + tagged('century-request:', { id: 'p0', agent: 'Jackal', ...MENU }), createdAt: ${NOW} - 90000 },
        { id: 'rq0s', seq: 8, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', body: 'Answered: staging · by You on KJ-WIN\\n' + tagged('century-request-status:', { id: 'p0', status: 'answered', label: 'staging', by: 'You', device: 'KJ-WIN', at: ${NOW} - 80000 }), createdAt: ${NOW} - 80000 },
        { id: 'rq1', seq: 9, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: 'Molt needs your answer: ' + PERMISSION.title + '\\n' + tagged('century-request:', { id: 'p1', agent: 'Molt', ...PERMISSION }), createdAt: ${NOW} - 30000 });
      SNAP.prompts = [
        { id: 'p0', sessionId: 's1', runId: 'r1', taskId: 't1', messageId: 'rq0', source: 'pty', spec: MENU, status: 'answered', answerLabel: 'staging', answeredBy: 'You', answeredDevice: 'KJ-WIN', answeredAt: ${NOW} - 80000, agent: 'Jackal', provider: 'Codex', workspaceId: 'ws1', createdAt: ${NOW} - 90000 },
        { id: 'p1', sessionId: 's2', runId: 'r1', taskId: 't1', messageId: 'rq1', source: 'claude', spec: PERMISSION, status: 'pending', agent: 'Molt', provider: 'Claude', workspaceId: 'ws1', createdAt: ${NOW} - 30000 },
      ];
    }
    // A first-run trust prompt (terminal/menu.rs Trust): Jackal's Codex waits for the owner to
    // trust its new Space folder; Needs you shows it with a Trust this folder button.
    const TRUST_MODE = ${JSON.stringify(Boolean(trust))};
    const TRUST = { kind: 'choice', title: 'Codex asks to trust this folder', detail: 'Do you trust the contents of this directory?\\n/Users/kj/workspaces/century-jang-ws', options: [{ id: '0', label: 'Yes, continue', trust: true }, { id: '1', label: 'No, quit' }], questions: [], text: false, trust: 'folder', cli: 'Codex' };
    // Codex's hooks prompt too: its own labels and order, nothing primary (Thor, PR #63).
    const HOOKS = { kind: 'choice', title: 'Codex asks to trust its hooks', detail: '3 hooks are new or changed.\\nHooks can run outside the sandbox after you trust them.', options: [{ id: '0', label: 'Review hooks' }, { id: '1', label: 'Trust all and continue', trust: true }, { id: '2', label: "Continue without trusting (hooks won't run)" }], questions: [], text: false, trust: 'hooks', cli: 'Codex' };
    if (TRUST_MODE) SNAP.prompts = [...(SNAP.prompts || []),
      { id: 'p8', sessionId: 's1', runId: 'r1', taskId: 't1', messageId: null, source: 'pty', spec: TRUST, status: 'pending', agent: 'Jackal', provider: 'Codex', workspaceId: 'ws1', createdAt: ${NOW} - 10000 },
      { id: 'p9', sessionId: 's1', runId: 'r1', taskId: 't1', messageId: null, source: 'pty', spec: HOOKS, status: 'pending', agent: 'Jackal', provider: 'Codex', workspaceId: 'ws1', createdAt: ${NOW} - 9000 }];
    // Agents ask (century-board ask): KJ asks Molt for options; Molt asks with a card (p5) and
    // Jackal answers with a plain-text option list (KJ's real example) that gets quick replies.
    const ASK_MODE = ${JSON.stringify(Boolean(ask))};
    const ASK = { kind: 'question', ask: true, title: 'Language · Content · Where to save', detail: '', options: [], text: true, re: 'ak0', questions: [
      { question: 'Which language should the guide be in?', header: 'Language', multiSelect: false, options: [{ label: 'English', description: '' }, { label: 'Thai', description: '' }, { label: 'Both', description: 'Two files, same content' }], recommended: 'Both' },
      { question: 'What should it cover?', header: 'Content', multiSelect: true, options: [{ label: 'Quick start', description: 'Install and sign in' }, { label: 'Full guide', description: '' }, { label: 'Troubleshooting', description: 'Common errors and fixes' }], recommended: 'Troubleshooting' },
      { question: 'Where should I save it?', header: 'Where to save', multiSelect: false, other: false, options: [{ label: 'docs/guide.md', description: 'In the repo' }, { label: 'Desktop', description: '' }], recommended: 'docs/guide.md' },
    ] };
    const ASK_LIST = 'Before I write the guide, pick what you want:\\n\\nA. Language: (1) English (2) Thai (3) both\\nB. Content: (1) quick start only (2) full guide (3) full guide + troubleshooting\\nC. Where to save: (1) docs/guide.md in the repo (2) Desktop\\n\\nMy picks are A3, B3, C1. Reply with e.g. "A3 B3 C1".';
    if (ASK_MODE) {
      THREADS.t1.push(
        { id: 'ak0', seq: 20, taskId: 't1', author: 'You', sessionId: null, recipientId: 's2', replyTo: null, kind: 'question', body: '@Molt write the user guide. Before you reply, give me options to choose.', createdAt: ${NOW} - 70000 },
        { id: 'ak1', seq: 21, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: 'Molt needs your answer: ' + ASK.title + '\\n' + tagged('century-request:', { id: 'p5', agent: 'Molt', ...ASK }), createdAt: ${NOW} - 60000 },
        { id: 'ak2', seq: 22, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', body: ASK_LIST, createdAt: ${NOW} - 50000 },
        { id: 'ak3', seq: 23, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'result', body: 'Done. Files in century-jang-ws/share-resources/tennis-brothers/: tennis-brothers.pdf, story-notes.md, cover.png. Full path: /Users/kj/workspaces/century-jang-ws/share-resources/tennis-brothers/tennis-brothers.pdf', createdAt: ${NOW} - 40000 });
      SNAP.prompts = [...(SNAP.prompts || []),
        { id: 'p5', sessionId: 's2', runId: 'r1', taskId: 't1', messageId: 'ak1', source: 'ask', spec: ASK, status: 'pending', agent: 'Molt', provider: 'Claude', workspaceId: 'ws1', createdAt: ${NOW} - 60000 }];
    }
    // "Run this for me" (run-request.js): Molt asks KJ to sign in ('ask', 'running', 'finished',
    // 'failed') or for a Heli permission ('heli'). run.start and run.stop change its terminal.
    const RUN_MODE = ${JSON.stringify(runs)};
    if (RUN_MODE) {
      const th = ${JSON.stringify(lang)} === 'th', heli = RUN_MODE === 'heli', repo = '/Users/kj/workspaces/century-jang-ws/repos/talvyn-mesh';
      const spec = { kind: 'run', options: [], questions: [], text: false,
        title: heli ? (th ? 'ขอสิทธิ์ push 24 ชั่วโมง' : 'Push for 24 hours') : th ? 'เข้าสู่ระบบ GitHub' : 'Sign in to GitHub',
        detail: heli ? (th ? 'ต้อง push ไฟล์ CI ของ 2 repo ระบบไม่ให้ agent อนุมัติให้ตัวเอง' : 'I need to push the CI file of two repositories. Agents may not approve that for themselves.')
          : th ? 'ต้องใช้สิทธิ์ GitHub เพื่อ push ไฟล์ CI มีแค่คุณที่เข้าสู่ระบบได้' : "I need GitHub access to push the CI file. Only you can sign in, so I can't do this part myself.",
        run: heli ? { cwd: repo, command: ['talvyn-mesh', 'talvyn-crm'].map((r) => "sample-approve --action git.push --resource '/Users/kj/workspaces/century-jang-ws/repos/" + r + "' --minutes 1440").join(' &&\\n'),
          heli: { actions: ['git.push'], folders: [repo, repo.replace('mesh', 'crm')], minutes: 1440 } } : { cwd: repo, command: 'gh auth login --hostname github.com --web' } };
      THREADS.t1.push({ id: 'rn0', seq: 41, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note',
        body: 'Molt asks you to run a command: ' + spec.title + '\\n' + tagged('century-request:', { id: 'p40', agent: 'Molt', ...spec }), createdAt: ${NOW} - 15000 });
      const ended = { finished: { state: 'finished', exit: 0, stopped: false, seconds: 48 }, failed: { state: 'finished', exit: 1, stopped: false, seconds: 3 }, running: { state: 'running', exit: null, stopped: false, seconds: 12 } }[RUN_MODE];
      SNAP.prompts = [...(SNAP.prompts || []), { id: 'p40', sessionId: 's2', runId: 'r1', taskId: 't1', messageId: 'rn0', source: 'run', spec, status: 'pending', agent: 'Molt', provider: 'Claude', workspaceId: 'ws1', createdAt: ${NOW} - 15000, ...(ended ? { terminal: ended } : {}) }];
    }
    // Suggested cards (suggested-cards.js): Molt suggests three for the Space board in #general, or
    // Jackal three for the project on its own card. desktop.cardsAdd answers like the backend.
    const CARDS_MODE = ${JSON.stringify(cards)};
    if (CARDS_MODE) {
      const inSpace = CARDS_MODE === 'space', task = inSpace ? 't1' : 't2', who = inSpace ? { agent: 'Molt', sessionId: 's2', provider: 'Claude' } : { agent: 'Jackal', sessionId: 's1', provider: 'Codex' };
      const list = ${JSON.stringify(lang)} === 'th' ? [
        { title: 'ปิดการดึงข้อมูลเมื่อซ่อนหน้าต่าง', goal: 'แผงสมาชิกหยุดถาม relay ตอนมองไม่เห็น' },
        { title: 'ขยับปุ่มหัวหน้าต่างไม่ให้ทับช่องค้นหา', goal: 'ใช้ได้ที่ความกว้าง 840 พิกเซล', assignee: 'Jackal', assigneeId: 's1' },
        { title: 'เขียนแผงสมาชิกใหม่ทั้งหมด', goal: '', similar: 'เขียนแผงสมาชิกใหม่' },
      ] : [
        { title: 'Stop polling while the window is hidden', goal: 'The members drawer asks the relay nothing when no one can see it' },
        { title: 'Keep the caption buttons off the search field', goal: 'Works at 840 px wide', assignee: 'Jackal', assigneeId: 's1' },
        { title: 'Rewrite the members drawer', goal: '', similar: 'Members drawer in #chat' },
      ];
      const spec = { kind: 'choice', title: 'Suggested: 3 cards', detail: list.map((c, i) => (i + 1) + '. ' + c.title).join('\\n'), options: [{ id: 'reject', label: 'Do not use these cards' }], questions: [], text: false, cards: list };
      THREADS[task].push({ id: 'sc0', seq: 40, taskId: task, author: who.agent, sessionId: who.sessionId, recipientId: null, replyTo: null, kind: 'note',
        body: who.agent + ' suggests 3 cards for the board. Nothing is added until you choose.\\n' + tagged('century-request:', { id: 'p20', agent: who.agent, ...spec }), createdAt: ${NOW} - 20000 });
      SNAP.prompts = [...(SNAP.prompts || []), { id: 'p20', runId: 'r1', taskId: task, messageId: 'sc0', source: 'cards', spec, status: 'pending', workspaceId: 'ws1', createdAt: ${NOW} - 20000, ...who }];
    }
    const answerCards = (p, add) => {
      const row = SNAP.prompts.find((x) => x.messageId === p.messageId), inSpace = row.taskId === 't1';
      const added = [...(row.answer?.added || [])];
      for (const pick of (add ? p.picks : [])) {
        const id = 'made-' + pick.i;
        added.push({ i: pick.i, id, title: pick.title, assignee: pick.assignee });
        if (inSpace) DETAIL.boardCards.push({ id, title: pick.title, body: '', stage: 'open', assignee: pick.assignee, author: 'You', createdAt: Date.now(), updatedAt: Date.now() });
        else SNAP.tasks.push({ id, workspaceId: 'ws1', title: pick.title, goal: '', stage: 'todo', updatedAt: Date.now(), rank: 1 });
      }
      const label = added.length ? 'Added ' + added.length + ' of 3 cards' : 'Not used';
      Object.assign(row, { status: 'answered', answer: { choice: add ? 'add' : 'reject', added }, answerLabel: label, answeredBy: 'You', answeredDevice: 'KJ-MBP', answeredAt: Date.now() });
      THREADS[row.taskId].push({ id: 'cs-' + added.length, seq: 98, taskId: row.taskId, author: row.agent, sessionId: row.sessionId, recipientId: null, replyTo: null, kind: 'note', body: label + '\\n' + tagged('century-request-status:', { id: row.id, status: 'answered', label, by: 'You', device: 'KJ-MBP', at: Date.now(), added }), createdAt: Date.now() });
      return { id: row.id, status: 'answered', added };
    };
    const SETUP_PROPOSAL = ${JSON.stringify(Boolean(setupProposal))};
    const SETUP_SPEC = { kind: 'setup', title: 'Add #design and clone note', detail: 'Pinned brief · Add 1 channel · docs/SETUP.md', spaceId: 'sp1',
      proposal: { summary: 'Add #design and clone note', brief: 'Start in #design.', channels: { add: [{ name: 'design', topic: 'UI' }] },
        files: [{ relPath: 'docs/SETUP.md', content: '# Setup\\nclone github.com/x/y\\n' }] },
      before: { brief: 'Read rules.', channels: [{ id: 'c-general', name: 'general', topic: '' }], files: [{ relPath: 'docs/SETUP.md', content: '# Setup\\nclone nothing\\n' }] },
      options: [{ id: 'apply', label: 'Apply for everyone' }, { id: 'reject', label: 'Reject' }], questions: [], text: false };
    if (SETUP_PROPOSAL) {
      THREADS.t1.push({ id: 'sp0', seq: 30, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note',
        body: 'Molt needs your answer: ' + SETUP_SPEC.title + '\\n' + tagged('century-request:', { id: 'p6', agent: 'Molt', ...SETUP_SPEC }), createdAt: ${NOW} - 20000 });
      SNAP.prompts = [...(SNAP.prompts || []),
        { id: 'p6', sessionId: 's2', runId: 'r1', taskId: 't1', messageId: 'sp0', source: 'setup', spec: SETUP_SPEC, status: 'pending', agent: 'Molt', provider: 'Claude', workspaceId: 'ws1', createdAt: ${NOW} - 20000 }];
    }
    // An agent asks for a computer (ui/requests.js): the card with what it costs.
    if (COLAB_MODE === 'ask') {
      const spec = { kind: 'choice', title: 'Test the Linux build and take pictures of the first screen', detail: 'A computer from Google Colab (CPU), with a screen, for 1 hour.', questions: [], text: false,
        options: [{ id: 'allow', label: 'Allow for 1 hour' }, { id: 'use', label: 'Use colab-desktop instead' }, { id: 'deny', label: "Don't allow" }],
        computer: { machine: 'cpu', minutes: 60, most: 0.1, units: 520.4, instead: 'colab-desktop' } };
      THREADS.t1.push({ id: 'cq0', seq: 32, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note',
        body: 'Jackal wants a computer: ' + spec.title + '\\n' + tagged('century-request:', { id: 'p30', agent: 'Jackal', ...spec }), createdAt: ${NOW} - 20000 });
      SNAP.prompts = [...(SNAP.prompts || []),
        { id: 'p30', sessionId: 's1', runId: 'r1', taskId: 't1', messageId: 'cq0', source: 'computer', spec, status: 'pending', agent: 'Jackal', provider: 'Codex', workspaceId: 'ws1', createdAt: ${NOW} - 20000 }];
    }
    const CHECKPOINT_MODE = ${JSON.stringify(Boolean(checkpoint))};
    if (CHECKPOINT_MODE) {
      const cp = { v: 1, repo: 'loom-pitch', remote: 'https://github.com/org/loom-pitch.git', branch: 'century/cutter-pc', commit: 'a1b2c3d', files: 2, changed: ['slides.md', 'theme.css'], skippedLarge: [], pushed: true, pushError: '', device: 'KJ-WIN', deviceId: 'dev-win', agent: 'Cutter', provider: 'Claude', role: 'Deck builder', sessionId: 's2', at: ${NOW} - 15000 };
      THREADS.t1.push({ id: 'cp1', seq: 35, taskId: 't1', author: 'Cutter', sessionId: 's2', recipientId: null, replyTo: null, kind: 'result',
        body: 'Saved to git · loom-pitch (century/cutter-pc · a1b2c3d) · 2 files\\ncentury-checkpoint: ' + JSON.stringify(cp), createdAt: ${NOW} - 15000 });
    }
    // Turn-taking (ui/turns.js): a post nobody took (the chip), a post routed to Molt that it
    // is handling with Jackal's reply held, an agent chain stopped by the hop limit, and Jackal's
    // question inside Molt's open card (one question per thread).
    // Project memory (ui/memory.js): a suggestion in #general and four notes; the stub keeps what you do.
    const MEMORY = ${JSON.stringify(rich === 'memory')};
    const NOTE = (id, text, by, days, ref, more = {}) => ({ id, text, by, at: ${NOW} - days * 86400000, ref, taskId: '', messageId: '', changed: false, fits: true, ...more });
    const NOTES = { workspaceId: 'ws1', spaceId: null, path: '/Users/kj/workspaces/century-jang-ws/rules/MEMORY.md', exists: MEMORY, max: 60, notes: MEMORY ? [
      NOTE('n1', 'ห้าม push เข้า main ตรง ๆ ต้องเปิด PR เสมอ', 'You', 8, 'rules/AGENTS.md'),
      NOTE('n2', 'ทดสอบบน Windows ที่ความกว้าง 840 ก่อนปิดงาน UI', 'Molt', 6, 'tests/visual/shoot.mjs', { taskId: 't1', messageId: 'm1' }),
      NOTE('n3', 'Relay ถามข้อมูลทุก 4 วินาที', 'Jackal', 11, 'cloud/relay', { changed: true }),
      NOTE('n4', 'ข้อความในแอปต้องมีทั้งไทยและอังกฤษ', 'You', 0.5, '')] : [] };
    if (MEMORY) THREADS.t1.push({ id: 'mm1', seq: 30, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', createdAt: ${NOW} - 1500000,
      body: 'I suggest remembering: การ์ดบอร์ดใช้คอมโพเนนต์เดียวกันทั้ง Local และ Space (ui/board.js)\\ncentury-memory:' + JSON.stringify({ v: 1, id: 'mem1', fact: 'x' }) });
    const memoryChange = (p) => {
      const ask = (SNAP.memory || []).find((x) => x.id === p.id), at = NOTES.notes.findIndex((n) => n.id === p.id);
      if (p.action === 'accept') { NOTES.notes.push(NOTE(ask.id, ask.fact, ask.agent, 0, ask.ref, { taskId: ask.taskId, messageId: ask.messageId })); ask.state = 'saved'; }
      else if (p.action === 'dismiss') ask.state = 'no';
      else if (p.action === 'remove') NOTES.notes.splice(at, 1);
      else if (p.action === 'keep') NOTES.notes[at].changed = false;
      else if (/sk-[a-z0-9]{8}/i.test(p.text)) return Promise.reject('This looks like a password or key. Notes are read by everyone on the project, so leave it out.');
      else { const i = NOTES.notes.findIndex((n) => n.id === p.replaces); const n = NOTE('n' + Date.now(), p.text, 'You', 0, p.ref, { taskId: p.taskId, messageId: p.messageId }); if (i < 0) NOTES.notes.push(n); else NOTES.notes[i] = n; }
      NOTES.exists = true;
      return structuredClone(NOTES);
    };
    const TURNS_MODE = ${JSON.stringify(Boolean(turns))};
    const TURN_Q = (re, joins) => ({ kind: 'question', ask: true, title: 'Target', detail: '', options: [], text: true, re, ...(joins ? { joins } : {}), questions: [
      { question: 'Which platform first?', header: 'Platform', multiSelect: false, options: [{ label: 'macOS', description: '' }, { label: 'Windows', description: '' }], recommended: 'macOS' }] });
    if (TURNS_MODE) {
      DETAIL.channelManage = 1;
      DETAIL.channelTurns = 1;
      DETAIL.channels[0].turns = { mode: 'routed', pipeline: [], hops: 6 };
      const turn = (root, extra) => ({ rootId: root, owner: null, leaseUntil: 0, handling: false, held: [], picked: null, pickedEveryone: false, ...extra });
      THREADS.t1.push(
        { id: 'tk1', seq: 30, taskId: 't1', author: 'You', sessionId: null, recipientId: null, replyTo: null, kind: 'question', body: 'Can someone look at the sidebar spacing on Windows?', createdAt: ${NOW} - 90000,
          route: { v: 1, to: [], by: 'ask' }, turn: turn('tk1') },
        { id: 'tk2', seq: 31, taskId: 't1', author: 'You', sessionId: null, recipientId: null, replyTo: null, kind: 'question', body: 'Write the release notes for 0.9 in docs/releases.md', createdAt: ${NOW} - 80000,
          route: { v: 1, to: ['s2'], by: 'rule' }, turn: turn('tk2', { owner: 's2', handling: true, leaseUntil: ${NOW} + 480000, held: ['tk4'] }) },
        { id: 'tk3', seq: 32, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: 'tk2', kind: 'reply', body: 'On it: drafting from the merged PRs.', createdAt: ${NOW} - 75000 },
        { id: 'tk4', seq: 33, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: 'tk2', kind: 'reply', body: 'I can write them too if you want.', createdAt: ${NOW} - 70000, held: true },
        { id: 'tk5', seq: 34, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: 'Molt needs your answer: Target\\n' + tagged('century-request:', { id: 'p7', agent: 'Molt', ...TURN_Q('tk2') }), createdAt: ${NOW} - 65000 },
        { id: 'tk6', seq: 35, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'note', body: 'Jackal needs your answer: Target\\n' + tagged('century-request:', { id: 'p8', agent: 'Jackal', ...TURN_Q('tk2', 'tk5') }), createdAt: ${NOW} - 64000 },
        { id: 'tk7', seq: 36, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: null, kind: 'question', body: '@Molt over to you for the Windows half.', createdAt: ${NOW} - 30000,
          route: { v: 1, to: [], by: 'hops', hop: 7, limit: 6, wanted: ['s2'] } });
      // KJ's real thread (#54 follow-up): "@Molt …" that Jackal answered first. Molt owns it;
      // Jackal's reply folds; Molt's answer and ask card show in full.
      THREADS.t1.push(
        { id: 'kj1', seq: 40, taskId: 't1', author: 'You', sessionId: null, recipientId: null, replyTo: null, kind: 'question', body: '@Molt ช่วยเขียน README ก่อนเริ่มขอตัวเลือก', createdAt: ${NOW} - 20000,
          turn: turn('kj1', { owner: 's2', handling: false, leaseUntil: ${NOW} + 580000, held: ['kj2'] }) },
        { id: 'kj2', seq: 41, taskId: 't1', author: 'Jackal', sessionId: 's1', recipientId: null, replyTo: 'kj1', kind: 'reply', body: 'I will write the README now.', createdAt: ${NOW} - 18000, held: true },
        { id: 'kj3', seq: 42, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: 'kj1', kind: 'reply', body: 'ก่อนเริ่ม ขอให้เลือกตัวเลือกในการ์ดด้านล่างครับ', createdAt: ${NOW} - 15000 });
      SNAP.prompts = [...(SNAP.prompts || []),
        { id: 'p7', sessionId: 's2', runId: 'r1', taskId: 't1', messageId: 'tk5', source: 'ask', spec: TURN_Q('tk2'), status: 'pending', agent: 'Molt', provider: 'Claude', workspaceId: 'ws1', createdAt: ${NOW} - 65000 },
        { id: 'p8', sessionId: 's1', runId: 'r2', taskId: 't1', messageId: 'tk6', source: 'ask', spec: TURN_Q('tk2', 'tk5'), status: 'pending', agent: 'Jackal', provider: 'Codex', workspaceId: 'ws1', createdAt: ${NOW} - 64000 }];
    }
    const turnRow = (id) => THREADS.t1.find((m) => m.id === id);
    let TURN_ROUTER = { enabled: false, secretKey: '', model: '', threshold: 0.7 };
    const answerPrompt = (p) => {
      const row = (SNAP.prompts || []).find((x) => x.id === p.id);
      if (!row || row.status !== 'pending') return Promise.reject('This request is closed: it was answered in the terminal or the agent moved on.');
      const option = row.spec.options.find((o) => o.id === p.choice);
      const label = row.spec.kind === 'run' ? { done: 'Done', failed: "It didn't work", decline: 'Declined' }[p.choice] : option ? option.label + (p.text ? ': ' + p.text : '')
        : row.spec.ask ? row.spec.questions.map((q) => q.header + ': ' + (p.answers || {})[q.question]).join(' · ')
        : (p.text || Object.values(p.answers || {}).join(' · '));
      Object.assign(row, { status: 'answered', answerLabel: label, answeredBy: 'You', answeredDevice: 'KJ-MBP', answeredAt: Date.now() });
      THREADS[row.taskId].push({ id: 'st-' + row.id, seq: 99, taskId: row.taskId, author: row.agent, sessionId: row.sessionId, recipientId: null, replyTo: null, kind: 'note', body: 'Answered: ' + label + '\\n' + tagged('century-request-status:', { id: row.id, status: 'answered', label, by: 'You', device: 'KJ-MBP', at: Date.now() }), createdAt: Date.now() });
      return row;
    };
    let membersCalls = 0;
    // Ranked rows (Local) also take \`before\` like the real task.move: absent = top of a new
    // column, a card id = above it, null = end. Rows without rank (this Space fixture, an older
    // relay) only change stage.
    const move = (rows, id, stage, before) => {
      if (MOVE_MODE === 'hang') return new Promise(() => {});
      if (MOVE_MODE === 'fail') return Promise.reject('The board did not answer.');
      const row = rows.find((r) => r.id === id);
      if (!row) return Promise.reject('Card not found.');
      const changed = row.stage !== stage;
      if (typeof row.rank === 'number') {
        const col = rows.filter((r) => r.stage === stage && r.id !== id).sort((a, b) => b.rank - a.rank);
        if (before === undefined) { if (changed) row.rank = (col[0] ? col[0].rank : 0) + 1; }
        else if (before === null) row.rank = (col.length ? col[col.length - 1].rank : 2) - 1;
        else {
          const at = col.findIndex((r) => r.id === before);
          if (at < 0) return Promise.reject('The board changed while you were moving this card. Refresh and try again.');
          row.rank = ((at > 0 ? col[at - 1].rank : col[at].rank + 2) + col[at].rank) / 2;
        }
      }
      row.stage = stage;
      if (changed || typeof row.rank !== 'number') row.updatedAt = Date.now();
      return { ok: true, id, stage };
    };
    // W2 notifications: #general (t1) has 3 unread posts, one mentioning you, until it is marked read.
    const NOTIFY = ${JSON.stringify(notify)};
    if (NOTIFY) Document.prototype.hasFocus = () => true;
    // notify: 'named' = posts that name you on two Local cards (ui/named-marks.js).
    const NAMED = NOTIFY === 'named' ? { t2: { workspaceId: 'ws1', mentions: 2, ids: ['n2', 'n3'] }, t3: { workspaceId: 'ws1', mentions: 1, ids: ['z1'] } } : {};
    let unreadT1 = NOTIFY ? { unread: 3, mentions: 1, readSeq: 3, lastSeq: 6, firstUnreadSeq: 4 } : null;
    let REMOTE = { on: false, relays: [], orders: ${JSON.stringify(Boolean(rich))} ? [
      { seq: 3, at: Date.now() - 20 * 60000, device: 'KJ’s phone', op: 'agent.start', name: 'Molt', times: 1 },
      { seq: 2, at: Date.now() - 22 * 60000, device: 'KJ’s phone', op: 'run.start', name: 'Build the release version', times: 1 },
      { seq: 1, at: Date.now() - 96 * 60000, device: 'KJ-WIN', op: 'agent.type', name: 'Jackal', times: 6 }] : [] };
    const handlers = {
      'phone.notify.save': (p) => { if (p.app === 'telegram' && p.chatId === '0') throw 'Notification service rejected the credentials (HTTP 401).'; SNAP.phoneNotify = { ...SNAP.phoneNotify, configured: true, app: p.app || SNAP.phoneNotify.app, enabled: p.enabled !== false, disabledReason: null, lang: p.lang }; return SNAP.phoneNotify; },
      'phone.notify.test': (p) => { if (p.chatId === '0') throw 'Notification service rejected the credentials (HTTP 401).'; return { ok: true, app: p.app }; },
      'desktop.remoteGet': () => REMOTE,
      'desktop.remoteSet': (p) => (REMOTE = { ...REMOTE, on: p.on, relays: p.on ? [{ relayId: 'home', label: 'Personal', state: 'on' }, { relayId: 'work', label: 'Work (EVH)', state: 'old' }] : [] }),
      'phone.notify.delete': () => (SNAP.phoneNotify = { configured: false, app: null, enabled: false }),
      'unread.named': () => ({ tasks: NAMED }),
      'unread.namedSeen': (p) => {
        const row = NAMED[p.taskId], ids = row ? row.ids.filter((id) => !p.messageIds.includes(id)) : [];
        if (ids.length) NAMED[p.taskId] = { ...row, ids, mentions: ids.length }; else delete NAMED[p.taskId];
        return { seen: p.messageIds.length };
      },
      'unread.counts': () => ({ tasks: unreadT1 ? { t1: unreadT1 } : {} }),
      'unread.mark': (p) => { if (unreadT1) unreadT1 = { ...unreadT1, unread: 0, mentions: 0, readSeq: 6, firstUnreadSeq: null }; return { taskId: p.taskId, readSeq: 6 }; },
      'desktop.notify': () => ({ id: 1, shown: true }), 'desktop.badge': (p) => ({ count: p.count }),
      snapshot: (p) => (p && p.boardWorkspace ? { ...SNAP, boardWorkspace: p.boardWorkspace, boardExchanges: [] } : SNAP),
      'desktop.spaceList': p => SPACE_MODE.startsWith("relay-") && !p?.relayId ? { spaces: [] } : LIST,
      'relay.migrationStatus': () => ({spaces:held}),
      'relay.migrationRetry': () => ({spaces:held}),
      'relay.confirmSpace': p => {
        if (p.spaceId !== "sp1" || p.relayId !== "home") throw Error("Unexpected assignment");
        held.splice(0,1);
        DETAIL.relayId = "home";
        return {spaces:held};
      },
      'relay.add': ({label, origin}) => entryProfiles = [{id:"added",label,origin,state:"connected",spaces:[]}],
      'relay.list': () => entryProfiles || [
        {id:"home",label:"Personal",origin:"https://century-relay.kj-home.workers.dev",state:"connected",blocked:true,lastSync:50880000,
         spaces:[{label:"Century team",localSpaceId:DETAIL.relayId==="home"?"sp1":null,channels:5,agents:4},{label:"Home lab",channels:3,agents:2},{label:"Reading notes",channels:2,agents:1}]},
        {id:"work",label:"Work (EVH)",origin:"https://century-relay.evh-eng.workers.dev",state:"unreachable",blocked:true,lastSync:50520000,waiting:4,
         spaces:[{label:"EVH platform",localSpaceId:DETAIL.relayId==="work"?"sp1":null},{label:"EVH on-call"}]},
        {id:"sandbox",label:"Sandbox",origin:"https://century-relay.sandbox.workers.dev",state:"connected",spaces:[]},
      ],
      'relay.remove': p => {
        if (p.id !== "home" || p.force !== true) throw Error("Expected forced removal of the fixture relay");
        const kept = handlers["relay.list"]().filter(r => r.id !== p.id);
        handlers["relay.list"] = () => kept;
        return kept;
      },
      'relay.test': () => ({count:1,names:["Acme rollout"]}),
      // A real code (src-tauri/src/store/relay_profiles/phone.rs) of a relay that does not exist.
      'relay.phoneCode': () => ({size:49,path:"M0 0h7v1h-7zM10 0h3v1h-3zM19 0h3v1h-3zM25 0h5v1h-5zM32 0h1v1h-1zM34 0h1v1h-1zM40 0h1v1h-1zM42 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM10 1h1v1h-1zM12 1h1v1h-1zM17 1h1v1h-1zM19 1h4v1h-4zM24 1h1v1h-1zM28 1h1v1h-1zM30 1h4v1h-4zM35 1h1v1h-1zM37 1h4v1h-4zM42 1h1v1h-1zM48 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM8 2h1v1h-1zM10 2h1v1h-1zM12 2h1v1h-1zM14 2h2v1h-2zM17 2h2v1h-2zM20 2h2v1h-2zM24 2h5v1h-5zM32 2h2v1h-2zM39 2h2v1h-2zM42 2h1v1h-1zM44 2h3v1h-3zM48 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM8 3h3v1h-3zM13 3h5v1h-5zM21 3h3v1h-3zM25 3h3v1h-3zM31 3h1v1h-1zM33 3h5v1h-5zM39 3h1v1h-1zM42 3h1v1h-1zM44 3h3v1h-3zM48 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM8 4h3v1h-3zM12 4h3v1h-3zM17 4h10v1h-10zM30 4h3v1h-3zM37 4h1v1h-1zM42 4h1v1h-1zM44 4h3v1h-3zM48 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM8 5h1v1h-1zM10 5h2v1h-2zM13 5h1v1h-1zM16 5h3v1h-3zM20 5h1v1h-1zM22 5h1v1h-1zM26 5h1v1h-1zM32 5h3v1h-3zM36 5h1v1h-1zM38 5h1v1h-1zM42 5h1v1h-1zM48 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM22 6h1v1h-1zM24 6h1v1h-1zM26 6h1v1h-1zM28 6h1v1h-1zM30 6h1v1h-1zM32 6h1v1h-1zM34 6h1v1h-1zM36 6h1v1h-1zM38 6h1v1h-1zM40 6h1v1h-1zM42 6h7v1h-7zM8 7h3v1h-3zM13 7h1v1h-1zM17 7h4v1h-4zM22 7h1v1h-1zM26 7h7v1h-7zM34 7h1v1h-1zM37 7h2v1h-2zM0 8h1v1h-1zM2 8h5v1h-5zM9 8h2v1h-2zM12 8h1v1h-1zM17 8h2v1h-2zM20 8h8v1h-8zM30 8h2v1h-2zM33 8h5v1h-5zM39 8h1v1h-1zM42 8h5v1h-5zM0 9h1v1h-1zM2 9h3v1h-3zM8 9h1v1h-1zM10 9h2v1h-2zM13 9h2v1h-2zM16 9h1v1h-1zM18 9h2v1h-2zM21 9h2v1h-2zM25 9h1v1h-1zM27 9h1v1h-1zM30 9h3v1h-3zM35 9h1v1h-1zM37 9h1v1h-1zM40 9h1v1h-1zM42 9h1v1h-1zM44 9h1v1h-1zM3 10h6v1h-6zM11 10h1v1h-1zM16 10h1v1h-1zM22 10h2v1h-2zM26 10h1v1h-1zM28 10h1v1h-1zM31 10h5v1h-5zM37 10h5v1h-5zM45 10h1v1h-1zM47 10h2v1h-2zM0 11h2v1h-2zM8 11h1v1h-1zM10 11h1v1h-1zM12 11h2v1h-2zM15 11h2v1h-2zM19 11h1v1h-1zM27 11h2v1h-2zM31 11h2v1h-2zM37 11h1v1h-1zM40 11h1v1h-1zM42 11h1v1h-1zM44 11h1v1h-1zM47 11h1v1h-1zM0 12h3v1h-3zM6 12h4v1h-4zM12 12h2v1h-2zM16 12h1v1h-1zM19 12h1v1h-1zM21 12h4v1h-4zM26 12h1v1h-1zM36 12h1v1h-1zM40 12h1v1h-1zM46 12h3v1h-3zM1 13h2v1h-2zM7 13h1v1h-1zM16 13h1v1h-1zM18 13h1v1h-1zM21 13h1v1h-1zM28 13h1v1h-1zM30 13h1v1h-1zM32 13h1v1h-1zM35 13h1v1h-1zM37 13h1v1h-1zM41 13h5v1h-5zM1 14h1v1h-1zM5 14h3v1h-3zM10 14h3v1h-3zM17 14h3v1h-3zM24 14h1v1h-1zM26 14h2v1h-2zM33 14h2v1h-2zM37 14h5v1h-5zM43 14h6v1h-6zM0 15h1v1h-1zM7 15h1v1h-1zM10 15h1v1h-1zM13 15h1v1h-1zM21 15h1v1h-1zM23 15h1v1h-1zM25 15h2v1h-2zM30 15h2v1h-2zM33 15h1v1h-1zM35 15h2v1h-2zM40 15h1v1h-1zM43 15h3v1h-3zM47 15h1v1h-1zM0 16h3v1h-3zM4 16h3v1h-3zM12 16h2v1h-2zM17 16h1v1h-1zM20 16h1v1h-1zM23 16h2v1h-2zM26 16h2v1h-2zM29 16h2v1h-2zM36 16h2v1h-2zM39 16h2v1h-2zM45 16h2v1h-2zM48 16h1v1h-1zM4 17h1v1h-1zM8 17h1v1h-1zM10 17h2v1h-2zM13 17h1v1h-1zM15 17h2v1h-2zM18 17h2v1h-2zM22 17h4v1h-4zM30 17h2v1h-2zM33 17h1v1h-1zM35 17h2v1h-2zM42 17h1v1h-1zM44 17h1v1h-1zM2 18h1v1h-1zM5 18h2v1h-2zM8 18h1v1h-1zM10 18h2v1h-2zM14 18h1v1h-1zM20 18h2v1h-2zM23 18h5v1h-5zM29 18h2v1h-2zM36 18h2v1h-2zM48 18h1v1h-1zM0 19h1v1h-1zM2 19h2v1h-2zM9 19h2v1h-2zM14 19h1v1h-1zM17 19h1v1h-1zM19 19h3v1h-3zM27 19h2v1h-2zM30 19h1v1h-1zM32 19h1v1h-1zM34 19h2v1h-2zM37 19h3v1h-3zM41 19h1v1h-1zM43 19h2v1h-2zM0 20h1v1h-1zM2 20h1v1h-1zM4 20h3v1h-3zM8 20h2v1h-2zM11 20h1v1h-1zM13 20h1v1h-1zM15 20h1v1h-1zM17 20h1v1h-1zM20 20h3v1h-3zM24 20h2v1h-2zM31 20h1v1h-1zM33 20h4v1h-4zM39 20h3v1h-3zM43 20h1v1h-1zM45 20h4v1h-4zM2 21h4v1h-4zM7 21h1v1h-1zM10 21h1v1h-1zM12 21h3v1h-3zM17 21h3v1h-3zM22 21h1v1h-1zM24 21h1v1h-1zM29 21h2v1h-2zM32 21h1v1h-1zM35 21h3v1h-3zM41 21h3v1h-3zM46 21h2v1h-2zM0 22h1v1h-1zM4 22h6v1h-6zM11 22h8v1h-8zM20 22h7v1h-7zM28 22h8v1h-8zM38 22h7v1h-7zM46 22h3v1h-3zM0 23h1v1h-1zM3 23h2v1h-2zM8 23h1v1h-1zM11 23h1v1h-1zM13 23h3v1h-3zM17 23h1v1h-1zM21 23h2v1h-2zM26 23h4v1h-4zM32 23h1v1h-1zM34 23h1v1h-1zM40 23h1v1h-1zM44 23h1v1h-1zM48 23h1v1h-1zM1 24h1v1h-1zM3 24h2v1h-2zM6 24h1v1h-1zM8 24h1v1h-1zM10 24h2v1h-2zM13 24h1v1h-1zM17 24h1v1h-1zM19 24h4v1h-4zM24 24h1v1h-1zM26 24h1v1h-1zM29 24h3v1h-3zM33 24h1v1h-1zM35 24h2v1h-2zM39 24h2v1h-2zM42 24h1v1h-1zM44 24h1v1h-1zM46 24h3v1h-3zM1 25h1v1h-1zM4 25h1v1h-1zM8 25h1v1h-1zM10 25h4v1h-4zM17 25h3v1h-3zM21 25h2v1h-2zM26 25h1v1h-1zM29 25h2v1h-2zM32 25h1v1h-1zM35 25h3v1h-3zM39 25h2v1h-2zM44 25h2v1h-2zM47 25h1v1h-1zM1 26h1v1h-1zM3 26h7v1h-7zM11 26h2v1h-2zM14 26h1v1h-1zM17 26h1v1h-1zM19 26h1v1h-1zM22 26h6v1h-6zM29 26h1v1h-1zM31 26h2v1h-2zM34 26h2v1h-2zM38 26h8v1h-8zM47 26h2v1h-2zM0 27h1v1h-1zM2 27h1v1h-1zM4 27h1v1h-1zM7 27h1v1h-1zM9 27h4v1h-4zM16 27h2v1h-2zM21 27h1v1h-1zM23 27h1v1h-1zM25 27h1v1h-1zM28 27h2v1h-2zM32 27h1v1h-1zM34 27h2v1h-2zM37 27h1v1h-1zM39 27h1v1h-1zM43 27h1v1h-1zM47 27h1v1h-1zM0 28h3v1h-3zM6 28h2v1h-2zM9 28h1v1h-1zM17 28h1v1h-1zM21 28h6v1h-6zM29 28h2v1h-2zM33 28h1v1h-1zM35 28h3v1h-3zM39 28h2v1h-2zM44 28h1v1h-1zM46 28h1v1h-1zM48 28h1v1h-1zM0 29h2v1h-2zM4 29h2v1h-2zM7 29h2v1h-2zM10 29h1v1h-1zM13 29h3v1h-3zM18 29h5v1h-5zM24 29h1v1h-1zM26 29h6v1h-6zM37 29h1v1h-1zM39 29h2v1h-2zM46 29h1v1h-1zM0 30h1v1h-1zM3 30h1v1h-1zM5 30h4v1h-4zM10 30h1v1h-1zM13 30h1v1h-1zM20 30h1v1h-1zM22 30h4v1h-4zM27 30h1v1h-1zM31 30h1v1h-1zM33 30h2v1h-2zM37 30h2v1h-2zM42 30h1v1h-1zM44 30h2v1h-2zM47 30h2v1h-2zM1 31h1v1h-1zM5 31h1v1h-1zM8 31h5v1h-5zM14 31h1v1h-1zM16 31h2v1h-2zM19 31h2v1h-2zM22 31h1v1h-1zM24 31h1v1h-1zM26 31h2v1h-2zM29 31h1v1h-1zM34 31h1v1h-1zM36 31h3v1h-3zM40 31h2v1h-2zM43 31h1v1h-1zM45 31h1v1h-1zM47 31h1v1h-1zM3 32h1v1h-1zM5 32h5v1h-5zM14 32h5v1h-5zM20 32h1v1h-1zM22 32h2v1h-2zM25 32h2v1h-2zM28 32h1v1h-1zM31 32h5v1h-5zM38 32h3v1h-3zM44 32h3v1h-3zM1 33h3v1h-3zM7 33h3v1h-3zM15 33h1v1h-1zM17 33h1v1h-1zM23 33h2v1h-2zM27 33h3v1h-3zM32 33h1v1h-1zM34 33h1v1h-1zM37 33h6v1h-6zM46 33h2v1h-2zM1 34h3v1h-3zM5 34h3v1h-3zM13 34h1v1h-1zM17 34h1v1h-1zM19 34h5v1h-5zM28 34h1v1h-1zM30 34h4v1h-4zM35 34h1v1h-1zM39 34h1v1h-1zM42 34h1v1h-1zM44 34h5v1h-5zM0 35h4v1h-4zM5 35h1v1h-1zM7 35h1v1h-1zM11 35h4v1h-4zM21 35h1v1h-1zM23 35h1v1h-1zM26 35h3v1h-3zM30 35h1v1h-1zM32 35h2v1h-2zM40 35h1v1h-1zM44 35h1v1h-1zM47 35h2v1h-2zM0 36h3v1h-3zM4 36h1v1h-1zM6 36h3v1h-3zM10 36h1v1h-1zM12 36h2v1h-2zM15 36h4v1h-4zM20 36h1v1h-1zM23 36h1v1h-1zM25 36h1v1h-1zM30 36h1v1h-1zM36 36h2v1h-2zM39 36h2v1h-2zM42 36h1v1h-1zM44 36h1v1h-1zM46 36h3v1h-3zM3 37h3v1h-3zM7 37h2v1h-2zM10 37h6v1h-6zM18 37h1v1h-1zM21 37h1v1h-1zM23 37h4v1h-4zM28 37h4v1h-4zM35 37h3v1h-3zM45 37h1v1h-1zM47 37h1v1h-1zM1 38h1v1h-1zM5 38h2v1h-2zM12 38h4v1h-4zM20 38h1v1h-1zM22 38h1v1h-1zM25 38h1v1h-1zM28 38h1v1h-1zM32 38h3v1h-3zM37 38h6v1h-6zM45 38h4v1h-4zM1 39h3v1h-3zM8 39h2v1h-2zM11 39h1v1h-1zM16 39h1v1h-1zM18 39h1v1h-1zM20 39h3v1h-3zM24 39h1v1h-1zM26 39h3v1h-3zM30 39h1v1h-1zM32 39h3v1h-3zM37 39h2v1h-2zM40 39h2v1h-2zM43 39h1v1h-1zM48 39h1v1h-1zM0 40h3v1h-3zM6 40h1v1h-1zM8 40h1v1h-1zM13 40h2v1h-2zM17 40h1v1h-1zM20 40h7v1h-7zM31 40h1v1h-1zM36 40h1v1h-1zM39 40h8v1h-8zM8 41h1v1h-1zM10 41h3v1h-3zM14 41h2v1h-2zM18 41h2v1h-2zM22 41h1v1h-1zM26 41h1v1h-1zM29 41h3v1h-3zM33 41h1v1h-1zM35 41h3v1h-3zM40 41h1v1h-1zM44 41h2v1h-2zM47 41h1v1h-1zM0 42h7v1h-7zM10 42h1v1h-1zM13 42h1v1h-1zM15 42h3v1h-3zM21 42h2v1h-2zM24 42h1v1h-1zM26 42h1v1h-1zM31 42h6v1h-6zM38 42h3v1h-3zM42 42h1v1h-1zM44 42h1v1h-1zM46 42h3v1h-3zM0 43h1v1h-1zM6 43h1v1h-1zM8 43h1v1h-1zM12 43h2v1h-2zM15 43h3v1h-3zM21 43h2v1h-2zM26 43h1v1h-1zM28 43h1v1h-1zM32 43h2v1h-2zM35 43h1v1h-1zM40 43h1v1h-1zM44 43h2v1h-2zM47 43h1v1h-1zM0 44h1v1h-1zM2 44h3v1h-3zM6 44h1v1h-1zM8 44h1v1h-1zM15 44h5v1h-5zM21 44h6v1h-6zM30 44h2v1h-2zM36 44h1v1h-1zM38 44h1v1h-1zM40 44h5v1h-5zM46 44h1v1h-1zM48 44h1v1h-1zM0 45h1v1h-1zM2 45h3v1h-3zM6 45h1v1h-1zM8 45h2v1h-2zM12 45h1v1h-1zM16 45h2v1h-2zM22 45h1v1h-1zM25 45h2v1h-2zM29 45h3v1h-3zM35 45h3v1h-3zM40 45h1v1h-1zM42 45h4v1h-4zM47 45h1v1h-1zM0 46h1v1h-1zM2 46h3v1h-3zM6 46h1v1h-1zM8 46h1v1h-1zM10 46h2v1h-2zM14 46h2v1h-2zM19 46h1v1h-1zM21 46h1v1h-1zM23 46h2v1h-2zM26 46h1v1h-1zM31 46h2v1h-2zM34 46h1v1h-1zM37 46h2v1h-2zM41 46h1v1h-1zM43 46h1v1h-1zM45 46h4v1h-4zM0 47h1v1h-1zM6 47h1v1h-1zM9 47h1v1h-1zM14 47h4v1h-4zM21 47h6v1h-6zM30 47h2v1h-2zM33 47h1v1h-1zM35 47h2v1h-2zM41 47h2v1h-2zM48 47h1v1h-1zM0 48h7v1h-7zM8 48h1v1h-1zM11 48h2v1h-2zM14 48h3v1h-3zM19 48h2v1h-2zM24 48h1v1h-1zM27 48h1v1h-1zM29 48h2v1h-2zM36 48h2v1h-2zM39 48h1v1h-1zM43 48h1v1h-1zM46 48h3v1h-3z"}),
      'relay.devices': () => ({canManage:DETAIL.canManage,devices:guests,deviceId:DETAIL.canManage?null:"nok",thisDeviceId:DETAIL.canManage?"owner":"nok"}),
      'relay.removeDevice': ({spaceId,deviceId}) => {
        if (spaceId!=="sp1" || deviceId!=="nok") throw Error("Wrong device");
        guests.splice(0,1);
        DETAIL.devices = DETAIL.devices.filter(d=>d.deviceId!==deviceId);
        return {removed:true};
      },
      'desktop.spaceInviteDevice': () => ({id:"fixture",label:"Personal",
        origin:"https://century-relay.kj-home.workers.dev",code:"century1:eyJraW5kIjoic3BhY2UtZGV2aWNlIiwi",expiresAt:Date.now()+86400000}),
      'desktop.spaceRevokeDeviceInvite': () => ({revoked:true}),
      'desktop.spaceRedeemDeviceInvite': p => {
        if (p.code !== "century1:fixture-join" || p.spaceId !== "sp1" ||
            p.origin !== "https://century-relay.kj-home.workers.dev") throw Error("Unexpected invite");
        entryProfiles = [{id:"joined",label:"Personal",origin:p.origin,state:"connected",canManage:false,spaces:[]}];
        return {spaceId:"sp1",relayId:"joined"};
      },
      'desktop.spacePreviewDeviceInvite': ({code}) => {
        if (code.endsWith("expired")) throw Error("Device invite expired.");
        return {spaceId:"sp1",name:"Century team",label:"Personal",inviter:"KJ’s MacBook",
          origin:"https://century-relay.kj-home.workers.dev",members:["Laptop","Studio"],agentCount:4,
          channels:["general","design","engineering","board","issues","share-resources"],
          chatChannels:["general","design","engineering"],expiresAt:Date.now()+82800000};
      },
      'desktop.teamRelayInvite': p => { window.__inviteRelay = p.relayId; return {}; },
      'desktop.spaceDetail': (p) => (DETAIL_MODE === 'hang' ? new Promise(() => {}) : DETAIL_MODE === 'fail' ? Promise.reject('Relay unreachable (timed out after 10 s).') : p && p.spaceId === 'sp2' ? DETAIL2 : DETAIL),
      'desktop.spaceReposStatus': () => {
        const list = DETAIL.space?.blueprint?.repos || [];
        return { spaceId: DETAIL.space.id, gitAvailable: true, repos: list.map((r, i) => ({ name: r.name, url: r.url, branch: r.branch || '', state: i === 0 ? 'missing' : 'cloned' })) };
      },
      'desktop.spaceFolderScan': () => ({ path: '/Users/kj/new-ws', display: '~/new-ws', exists: false, empty: true, isRepo: false, workspace: false, folders: [], repos: [], differs: [] }),
      'desktop.spaceRepoClone': (p) => ({ ok: true, gitMissing: false, results: [{ name: p?.name || 'loom-pitch', ok: true, state: 'cloned' }] }),
      'task.move': (p) => move(SNAP.tasks, p.taskId, p.stage, p.before),
      'task.archive': (p) => {
        const from = p.archived ? SNAP.tasks : SNAP.archivedTasks, to = p.archived ? SNAP.archivedTasks : SNAP.tasks;
        const at = from.findIndex((t) => t.id === p.taskId);
        if (at < 0) return Promise.reject('The requested record no longer exists.');
        const [row] = from.splice(at, 1);
        row.archivedAt = p.archived ? Date.now() : null;
        to.unshift(row);
        return row;
      },
      'task.delete': (p) => (p.taskId === 't1'
        ? Promise.reject('This card is linked to a Space channel or team room. Leave the channel instead, or archive the card.')
        : (SNAP.archivedTasks = SNAP.archivedTasks.filter((t) => t.id !== p.taskId), SNAP.tasks = SNAP.tasks.filter((t) => t.id !== p.taskId), { id: p.taskId, deleted: true })),
      'desktop.spaceBoardUpdate': (p) => (p.stage === undefined && p.assignee !== undefined
        ? (Object.assign(DETAIL.boardCards.find((c) => c.id === p.cardId) || {}, { assignee: p.assignee }), { ok: true })
        : move(DETAIL.boardCards, p.cardId, p.stage, p.before)),
      'desktop.spaceAgents': () => AGENTS,
      'desktop.spaceBoardCreate': (p) => { const card = { id: 'b-new-' + DETAIL.boardCards.length, title: p.title, body: p.body, stage: p.stage, assignee: '', author: p.author, updatedAt: Date.now() }; DETAIL.boardCards.push(card); return { card }; },
      'desktop.openLink': () => ({ opened: true }),
      'desktop.spaceCardActivity': () => ({ activity: CARD_NOTES.slice(), more: false, conversation: CARD_CHAT }),
      'desktop.spaceCardNote': (p) => { const item = { from: '', to: '', authorId: '', device: 'KJ-MBP', createdAt: Date.now(), ...p, pictures: (p.pictures || []).map((id) => ({ id, name: 'pasted.png', mime: 'image/png', size: 100 })) }; CARD_NOTES.push(item); const c = DETAIL.boardCards.find((x) => x.id === p.cardId); c.notes += 1; c.updatedAt = Date.now(); return { item, told: null }; },
      'desktop.spaceCardPicture': (p) => { const id = 'new-picture-' + CARD_NOTES.length; CARD_SHOTS[id] = p.dataBase64; return { id, name: p.name, mime: 'image/png', size: 100 }; },
      'desktop.spaceCardPictureGet': (p) => ({ dataUrl: CARD_SHOTS[p.id] || CARD_SHOT }),
      'desktop.spaceCardNoteDelete': (p) => { CARD_NOTES = CARD_NOTES.filter((x) => x.id !== p.noteId); return { ok: true }; },
      // Space management (space-admin.js): this device's keys, edit / leave / delete, local projects.
      'desktop.spaceSecretList': () => ({ keys: SECRETS.map((k) => ({ keyName: k.keyName, updatedAt: k.updatedAt,
        check: k.keyName === 'OPENAI_API_KEY' ? { provider:'Codex',agents:['Jackal','Kite'],outcome:'ok',at:${NOW}-60000 } : undefined })) }),
      'desktop.spaceSecretCheck': () => ({ outcome: 'ok' }),
      'desktop.spaceSecretGet': (p) => { const k = SECRETS.find((x) => x.keyName === p.keyName); return k ? { keyName: k.keyName, value: k.value } : Promise.reject('No secret named ' + p.keyName + ' is saved for this Space on this device.'); },
      'desktop.spaceSecretSet': (p) => { const k = SECRETS.find((x) => x.keyName === p.keyName); if (!p.value) { SECRETS = SECRETS.filter((x) => x !== k); return { keyName: p.keyName, configured: false }; } if (k) Object.assign(k, { value: p.value, updatedAt: Date.now() }); else SECRETS.push({ keyName: p.keyName, value: p.value, updatedAt: Date.now() }); SECRETS.sort((a, b) => a.keyName.localeCompare(b.keyName)); if (SETUP_MODE) DETAIL.secretKeys = SECRETS.map((k) => k.keyName); return { keyName: p.keyName, configured: true }; },
      'desktop.spaceSecretDelete': (p) => { const before = SECRETS.length; SECRETS = SECRETS.filter((x) => x.keyName !== p.keyName); return { deleted: SECRETS.length < before }; },
      'desktop.spaceUpdate': (p) => { if (!DETAIL.spaceEdit) return Promise.reject('This Cloud Relay does not support editing Spaces yet. Update the relay, then try again.'); for (const k of ['name', 'icon', 'color', 'description']) if (p[k] !== undefined) { DETAIL.space[k] = p[k]; const row = LIST.spaces.find((x) => x.id === p.spaceId); if (row) row[k] = p[k]; }
        if (DETAIL.setupEdit) { if (p.pinnedBrief !== undefined) DETAIL.space.pinnedBrief = p.pinnedBrief; if (p.folders) DETAIL.space.blueprint.folders = p.folders; if (p.requiredKeys) DETAIL.space.blueprint.credentials = [DETAIL.space.blueprint.credentials[0], ...p.requiredKeys.map((k) => ({ key: k.key, scope: k.description, required: k.required }))]; }
        if (DETAIL.setupRepos) { if (p.repos) DETAIL.space.blueprint.repos = p.repos; if (p.autoCheckpoint !== undefined) DETAIL.space.blueprint.autoCheckpoint = p.autoCheckpoint; }
        return { ok: true, space: DETAIL.space }; },
      'desktop.spaceCreateChannel': (p) => { const ch = { id: 'c-' + p.name, name: String(p.name).toLowerCase().replace(/[^a-z0-9_\u0e01-\u0e59]+/g, '-'), kind: p.kind || 'chat', category: 'TEXT CHANNELS', topic: p.topic || '', roomId: 'r-' + p.name }; DETAIL.channels.splice(DETAIL.channels.filter((c) => c.kind === 'chat').length, 0, ch); return { channel: ch }; },
      'desktop.spaceFileDelete': (p) => { DETAIL.files = DETAIL.files.filter((f) => f.relPath !== p.relPath); return { ok: true, relPath: p.relPath, localCopy: 'removed' }; },
      'desktop.spaceLeave': (p) => { DETAIL.local = null; DETAIL.localChannels = []; SNAP.localSpaces = { spaces: [], channels: [], secretKeys: [] }; return { left: true, spaceId: p.spaceId, workspaceId: 'ws1', localWsPath: '${ws.path}' }; },
      'desktop.spaceDelete': (p) => (p.confirm !== DETAIL.space.name ? Promise.reject('Type the Space name to confirm.') : (LIST.spaces = LIST.spaces.filter((x) => x.id !== p.spaceId), { ok: true, id: p.spaceId, deleted: true })),
      'project.rename': (p) => { const w = SNAP.workspaces.find((x) => x.id === p.workspaceId); w.name = p.name; return w; },
      'project.reveal': () => true,
      'project.remove': (p) => { const busy = SNAP.sessions.filter((x) => x.workspaceId === p.workspaceId && ['starting', 'working', 'waiting'].includes(x.status)); if (busy.length) return Promise.reject('Stop the running sessions first: ' + busy.map((x) => x.name).join(', ') + '.'); SNAP.workspaces = SNAP.workspaces.filter((x) => x.id !== p.workspaceId); return { removed: true, workspaceId: p.workspaceId, path: '' }; },
      'session.stop': (p) => { const x = SNAP.sessions.find((y) => y.id === p.sessionId); if (x) Object.assign(x, { status: 'idle', runId: null }); return { ok: true }; },
      'desktop.spaceIssueStart': (p) => {
        const i = DETAIL.issues.find((x) => x.id === p.issueId);
        const card = { id: 'b-' + i.id, title: i.title, body: 'From issue #' + i.number, stage: 'in_progress', assignee: i.assignee, issueId: i.id, updatedAt: Date.now() };
        DETAIL.boardCards.unshift(card); i.cardId = card.id; if (i.status === 'open') i.status = DETAIL.issueWork ? 'in_progress' : 'investigating';
        return { card, created: true, issue: i };
      },
      'desktop.spaceIssueAssign': (p) => { const i = DETAIL.issues.find((x) => x.id === p.issueId); i.assignee = p.assignee; return { issue: i, delivered: p.agentId ? { channel: 'general' } : null }; },
      'desktop.spaceHeartbeat': () => ({ ok: true }),
      'desktop.spaceActivity': () => ({ mode: 'legacy', spaces: {} }),
      'desktop.spaceSyncState': () => ({ mode: 'legacy', activity: 'visible', unreachable: false, spaces: {},
        ...(["removed","rejoin"].includes(ACCESS) || (ACCESS==="self" && guests.length===1)
          ? {relays:{home:{revoked:true,unreachable:true}}}:{}) }),
      'desktop.spaceSyncResources': () => (RES_MODE ? SYNC : { localWsPath: '${ws.path}', syncedCount: 2, files: [], unchanged: [], conflicts: [], skipped: [] }),
      'desktop.spaceSyncConflict': (p) => (RES_MODE === 'conflict-fail' ? Promise.reject('Relay unreachable (timed out after 10 s).') : CONFLICTS[p.relPath] ? { relPath: p.relPath, ...CONFLICTS[p.relPath] } : Promise.reject('This file is not on this device or in the Space.')),
      'desktop.spaceSyncResolve': (p) => (RES_MODE === 'resolve-fail' ? Promise.reject('Files must be inside docs/, rules/ or share-resources/.') : { relPath: p.relPath, keep: p.keep, file: { relPath: p.relPath, version: 7 } }),
      'desktop.spaceFileHistory': (p) => { const rows = PAST.filter((v) => v.relPath === p.relPath); if (p.version === undefined) return { relPath: p.relPath, versions: rows.map(({ content, ...v }) => v) }; const one = rows.find((v) => v.version === p.version); return one ? { ...one } : Promise.reject('That version is no longer kept.'); },
      'desktop.spaceFileSave': (p) => { if (RES_MODE === 'history') return histSave(p); if (RES_MODE === 'save-fail') return Promise.reject('Files must be inside docs/, rules/ or share-resources/.'); if (SETUP_MODE) { const f = DETAIL.files.find((x) => x.relPath === p.relPath); if (f) f.content = p.content; else DETAIL.files.push({ relPath: p.relPath, content: p.content, version: 1 }); DETAIL.files.sort((a, b) => a.relPath.localeCompare(b.relPath)); } return { file: { relPath: p.relPath, version: 1 } }; },
      'desktop.spaceIssueCreate': (p) => { const issue = { id: 'i-new', number: 13, title: p.title, body: p.body, status: 'open', priority: p.priority, assignee: p.assignee, device: 'KJ-MBP', author: p.author, createdAt: Date.now(), updatedAt: Date.now() }; DETAIL.issues.unshift(issue); return { issue }; },
      'desktop.spaceIssueUpdate': (p) => { const i = DETAIL.issues.find((x) => x.id === p.issueId); if (i) Object.assign(i, p.status ? { status: p.status } : {}, p.priority ? { priority: p.priority } : {}); return { ok: true }; },
      'desktop.spaceChannelMembers': () => {
        membersCalls += 1;
        if (MEMBERS_MODE === 'hang') return new Promise(() => {});
        if (MEMBERS_MODE === 'fail' || (MEMBERS_MODE === 'fail-after' && membersCalls > 1)) return Promise.reject('Relay unreachable (timed out after 10 s).');
        return MEMBERS;
      },
      'desktop.spaceChannelRemoveMember': (p) => (MEMBERS_MODE === 'remove-fail' ? Promise.reject('This agent is online on another device. Leave the channel from that device instead.') : { removed: true, sessionId: p.sessionId }),
      'desktop.spaceDefaults': () => ({ deviceName: 'KJ-MBP', defaultBase: ${JSON.stringify(longPaths ? (platform === 'windows' ? 'D:\\KJ\\Projects\\clients\\northwind-traders\\engineering\\shared-workspaces\\century' : '~/Library/Application Support/Century/workspaces/clients/northwind-traders/engineering/shared') : '~/Library/Application Support/Century/workspaces')}, platform: ${JSON.stringify(platform === 'windows' ? 'windows' : 'macos')} }),
      // R11 setup step 3: four tools ready, gh missing.
      'desktop.spaceCheckTools': () => ({ tools: [{ name: 'git', ok: true, version: 'git version 2.47.1' }, { name: 'node', ok: true, version: 'v22.11.0' }, { name: 'cargo', ok: true, version: 'cargo 1.83.0' }, { name: 'wrangler', ok: true, version: 'wrangler 3.95.0' }, { name: 'gh', ok: false, version: 'Not found on PATH' }] }),
      'task.thread': (p) => THREADS[p?.taskId] || [],
      'turn.assign': (p) => { const r = turnRow(p.messageId); r.turn = { ...r.turn, picked: p.everyone ? [] : p.to, pickedEveryone: Boolean(p.everyone), owner: p.everyone ? null : p.to[0], handling: !p.everyone, leaseUntil: Date.now() + 600000 }; return { id: 'tm' + Date.now(), turnMarker: { v: 1, id: p.messageId } }; },
      'turn.owner': (p) => { const r = turnRow(p.messageId); r.turn = { ...r.turn, owner: p.sessionId, handling: true, leaseUntil: Date.now() + 600000 }; return { id: 'to' + Date.now(), turnMarker: { v: 1, id: p.messageId, owner: p.sessionId } }; },
      'turn.settings.get': () => ({ ...(DETAIL.channels[0].turns || { mode: 'routed', pipeline: [], hops: 6 }), shared: Boolean(DETAIL.channelTurns), default: !DETAIL.channels[0].turns }),
      'desktop.spaceChannelTurns': (p) => { const ch = DETAIL.channels.find((c) => c.id === p.channelId); if (ch) ch.turns = p.turns; return { turns: p.turns, shared: Boolean(DETAIL.channelTurns) }; },
      'turn.router.get': (p) => ({ ...TURN_ROUTER, spaceId: p.spaceId }),
      'turn.router.set': (p) => { TURN_ROUTER = { enabled: Boolean(p.enabled), secretKey: p.secretKey || '', model: p.model || '', threshold: p.threshold ?? 0.7 }; return { ...TURN_ROUTER, spaceId: p.spaceId }; },
      // Chat attachments (ui/chat-images.js). Names with "slow" never finish uploading (spinner shot).
      'attachment.add': (p) => {
        const name = p.name || String(p.path || '').split(/[\\\\/]/).pop() || 'file';
        const size = p.dataBase64 ? Math.floor(p.dataBase64.length * 3 / 4) : 2048;
        if (IMG_MODE === 'old-relay') return Promise.reject('Update the relay to send images and files.');
        if (/\\.exe$/i.test(name)) return Promise.reject('This file type is not supported.');
        if (size > 25 * 1024 * 1024) return Promise.reject('This file is larger than 25 MB.');
        if (/slow/i.test(name)) return new Promise(() => {});
        const image = /^image\\//.test(p.mime || ''), id = 'up' + ++attSeq;
        if (p.dataBase64) ATT_DATA[id] = 'data:' + (p.mime || 'application/octet-stream') + ';base64,' + p.dataBase64;
        return { id, kind: image ? 'image' : 'file', name, mime: p.mime || '', size, ...(image ? { w: 320, h: 200 } : {}) };
      },
      'attachment.get': (p) => (ATT_DATA[p.id] ? { path: '/cache/attachments/' + p.id, mime: '', w: 0, h: 0, dataUrl: ATT_DATA[p.id] } : Promise.reject('This image is no longer on this device.')),
      'attachment.open': () => true,
      'attachment.reveal': () => true,
      'file.located': (p) => (ASK_MODE && p.messageId === 'ak3' ? ['tennis-brothers.pdf', 'story-notes.md', 'cover.png'].map((name, i) => ({ path: '/Users/kj/workspaces/century-jang-ws/share-resources/tennis-brothers/' + name, name, size: [482133, 6120, 210400][i] })) : []),
      'file.openLocated': () => true,
      'file.previewLocated': () => ({ text: '# Story notes. Two brothers, one racket.' }),
      ...(IMG_MODE || ASK_MODE ? { 'message.post': (p) => { const m = { id: 'mp' + ++postSeq, seq: 100 + postSeq, taskId: p.taskId, author: 'You', sessionId: null, recipientId: p.recipientId || null, replyTo: p.replyTo || null, kind: p.kind || 'reply', body: p.body, createdAt: Date.now(), attachments: p.attachments || [] }; (THREADS[p.taskId] ||= []).push(m); window.__lastPost = p; return m; } } : {}),
      ...(FILES_MODE ? {
        'desktop.spaceChannelFiles': (p) => ({ ...roomFiles(), supported: true, ...(p.summary ? {} : { files: ROOM_FILES.slice() }) }),
        'desktop.spaceChannelFilesDelete': (p) => {
          const gone = ROOM_FILES.filter((f) => p.ids.includes(f.id));
          ROOM_FILES = ROOM_FILES.filter((f) => !p.ids.includes(f.id));
          for (const m of THREAD) m.attachments = m.attachments?.map((a) => (p.ids.includes(a.id) ? { ...a, deletedBy: p.by, deletedAt: ${NOW} } : a));
          return { ok: true, removed: gone.length, freed: gone.reduce((n, f) => n + f.size, 0), deleted: [], ...roomFiles() };
        },
      } : {}),
      'desktop.spaceMessageMeta': () => (CHAN_MODE ? CHAN_META : { channelId: 'c-general', rev: 0, meta: [], supported: false }),
      'desktop.spaceMessageEdit': (p) => { const r = chanRow(p.messageId); Object.assign(r, { body: p.body, editedAt: Date.now(), rev: ++CHAN_META.rev }); return { meta: r }; },
      'desktop.spaceMessageDelete': (p) => { const r = chanRow(p.messageId); Object.assign(r, { body: null, deletedAt: Date.now(), pinnedAt: null, rev: ++CHAN_META.rev }); return { meta: r }; },
      'desktop.spaceMessagePin': (p) => { const r = chanRow(p.messageId); Object.assign(r, { pinnedAt: p.pinned ? Date.now() : null, pinnedBy: p.by || 'KJ', rev: ++CHAN_META.rev }); return { meta: r }; },
      'desktop.spaceChannelUpdate': (p) => { const c = DETAIL.channels.find((x) => x.id === p.channelId); if (p.name !== undefined) c.name = p.name.toLowerCase().replace(/[^a-z0-9_\u0e01-\u0e59]+/g, '-'); if (p.topic !== undefined) c.topic = p.topic; if (p.archived !== undefined) c.archived = p.archived; return { channel: c }; },
      'desktop.spaceChannelOrder': (p) => { DETAIL.channels.sort((a, b) => p.ids.indexOf(a.id) - p.ids.indexOf(b.id)); return { ok: true, ids: p.ids }; },
      'desktop.spaceChannelDelete': (p) => { DETAIL.channels = DETAIL.channels.filter((x) => x.id !== p.channelId); return { ok: true }; },
      // R10: insights '' (empty, every other view), 'local' (This Mac + live quotas) or 'project' (session windows + usage).
      'insights.local': () => (IX ? IX.local : {}), 'quotas.live': () => (IX ? IX.live : CARE ? { fetchedAt: ${NOW}, accounts: [['Claude', 4, 95], ['Codex', 71, 200]].map(([provider, left, min]) => ({ id: 'native:' + provider, provider, label: provider, status: 'ok',
        groups: [{ title: 'Usage', rows: [{ label: '5-hour limit', remainingPercent: left, resetAtMs: ${NOW} + min * 60000 }] }] })) } : {}),
      'desktop.memoryGet': () => ({ ...structuredClone(NOTES), offline: false, differs: false }), 'desktop.memoryChange': memoryChange, 'desktop.memoryOpen': () => ({ ok: true }),
      'desktop.swapPlan': () => ({ cards: [{ id: 't3', title: 'WebSocket hibernation', stage: 'in_progress', steps: 5, stepsDone: 3 }], spaceCards: [], waiting: 0, branch: 'century/molt' }),
      'desktop.nightShift': () => true, 'desktop.nightCard': () => true, 'desktop.nightGo': () => true, 'desktop.routineSave': () => true, 'desktop.routineEnable': () => true, 'desktop.routineDelete': () => true, 'desktop.routineRun': () => true,
      'desktop.stopLineSet': () => true, 'desktop.stopLinePass': () => true,
      'desktop.swapStart': () => ({ id: 'sw1', cards: [], held: true, failed: [], notMoved: 0 }),
      'insights.read': () => (IX && INSIGHTS === 'project' ? IX.project : {}),
      'insights.exportFile': () => ({ saved: false }), 'quotas.pickDir': () => ({}),
      'model.options': () => ({}),
      'terminal.open': (p) => (TERM_MODE === 'fail' ? Promise.reject('ConPTY could not start PowerShell: the folder is not available.') : (termTask['term-' + p.taskId] = p.taskId, { taskId: p.taskId, terminalId: 'term-' + p.taskId })),
      'terminal.read': (p) => {
        const task = termTask[p.terminalId] || '';
        const out = TERM_OUT[task] || TERM_OUT['ws:ws1'];
        if (p.after > 0) return { data: '', next: p.after, exited: TERM_MODE === 'exited', truncated: false };
        return { data: b64(TERM_MODE === 'exited' ? out + TERM_EXIT : out), next: 1, exited: TERM_MODE === 'exited', truncated: false };
      },
      'terminal.write': () => ({ ok: true }), 'terminal.resize': () => ({ ok: true }), 'terminal.close': () => ({ ok: true }),
      // R8 Sessions detail: transcript preview, board inbox, worktree status, model list.
      'session.logs': () => ${JSON.stringify(logs)},
      'session.inbox': (p) => Array.from({ length: ${Number(boardPosts)} }, (_, i) => ({ id: 'bp' + i, seq: 200 + i, taskId: 't1', author: 'You', sessionId: null, recipientId: p.sessionId, replyTo: null, kind: i % 3 ? 'note' : 'question', body: 'Board message ' + (i + 1) + ': please look at the relay test on Windows', createdAt: ${NOW} - i * 900000 })),
      'worktree.status': () => (${JSON.stringify(worktree)}),
      'session.models': () => ({ models: [{ id: 'grok-4', label: 'grok-4' }], efforts: ['low', 'medium', 'high'] }),
      // ⌘K palette: a small substring search over this fixture (the real op is FTS5 trigram).
      'search.query': (p) => searchFixture(p || {}),
      // Agent profiles (agent-profile.js): one profile per session, five built-in templates, Check.
      'agent.profile.get': (p) => agentProfile(p.sessionId),
      'agent.profile.set': (p) => { window.__profileSet = p; const x = SNAP.sessions.find((y) => y.id === p.sessionId); PROFILES[p.sessionId] = { ...agentProfile(p.sessionId), ...p, mcpServers: p.mcpServers || [], tools: p.tools || { allow: [], deny: [] }, auth: p.auth && p.auth.mode === 'apiKey' ? { mode: 'apiKey', secret: p.auth.secret } : { mode: 'subscription', secret: null } }; if (x) { x.role = p.role || undefined; x.hasProfile = true; x.authKey = p.auth && p.auth.mode === 'apiKey' ? p.auth.secret : undefined; } return agentProfile(p.sessionId); },
      'agent.agyAccounts': () => window.__agyAccounts || { installed: false, accounts: [] },
      'agent.templates.list': () => TEMPLATES,
      'agent.templates.save': (p) => { const old = TEMPLATES.find((x) => !x.builtin && (x.id === p.id || (!p.id && x.name.toLowerCase() === String(p.name).toLowerCase()))); const t = { id: old ? old.id : 't-' + TEMPLATES.length, builtin: false, name: p.name, role: p.role || '', persona: p.persona || '', instructions: p.instructions || '', provider: p.provider || '', model: p.model || '', effort: p.effort || '', mcpServers: p.mcpServers || [], tools: p.tools || { allow: [], deny: [] }, source: p.source || (old && old.source) || '', updatedAt: Date.now() }; TEMPLATES = old ? TEMPLATES.map((x) => (x === old ? t : x)) : [...TEMPLATES, t]; return t; },
      // Agent library (agent-library.js): apply a template to a session (instructions add or replace), Keep mine.
      'agent.templates.apply': (p) => { const t = TEMPLATES.find((x) => x.id === p.templateId) || {}; const w = p.lang === 'th' && t.th ? t.th : t; const cur = agentProfile(p.sessionId); const own = (cur.instructions || '').trim(), add = (w.instructions || '').trim(); PROFILES[p.sessionId] = { ...(PROFILES[p.sessionId] || {}), role: w.role || cur.role, persona: w.persona || cur.persona, instructions: p.instructions === 'replace' ? add : !add || own.includes(add) ? own : own ? own + '\\n\\n' + add : add, template: t.id }; const x = SNAP.sessions.find((y) => y.id === p.sessionId); if (x) { x.role = w.role || x.role; x.hasProfile = true; x.template = t.id; delete x.templateDrift; } window.__applied = p; return agentProfile(p.sessionId); },
      'agent.templates.keep': (p) => { const x = SNAP.sessions.find((y) => y.id === p.sessionId); if (x) delete x.templateDrift; return agentProfile(p.sessionId); },
      'agent.templates.delete': (p) => { const before = TEMPLATES.length; TEMPLATES = TEMPLATES.filter((t) => t.builtin || t.id !== p.id); return { id: p.id, deleted: TEMPLATES.length < before }; },
      'agent.api.test': (p) => ({ outcome:p.auth.model === 'chat-model' ? 'chat' : 'ok' }),
      'agent.mcp.check': (p) => ({ ok: true, checked: 'initialize', ms: 120, message: 'Connected to ' + p.name + '-mcp 1.0 in 120 ms.' }),
      'prompt.answer': (p) => { (window.__answers ||= []).push(p); return answerPrompt(p); },
      'run.start': (p) => { (window.__runs ||= []).push(p); if (window.__runFail) throw window.__runFail; SNAP.prompts.find((x) => x.id === p.id).terminal = { state: 'running', exit: null, stopped: false, seconds: 0 }; return { taskId: 'run:' + p.id, terminalId: 'term-run:' + p.id }; },
      'run.stop': (p) => { SNAP.prompts.find((x) => x.id === p.id).terminal = { state: 'finished', exit: null, stopped: true, seconds: 5 }; return true; },
      'desktop.cardsAdd': (p) => answerCards(p, true),
      'desktop.cardsDismiss': (p) => answerCards(p, false),
      'desktop.spaceSetupApply': (p) => answerPrompt({ ...p, choice: 'apply' }),
      'desktop.spaceSetupReject': (p) => answerPrompt({ ...p, choice: 'reject' }),
      // Context care: Restart with summary.
      'session.context.restart': (p) => { const x = SNAP.sessions.find((y) => y.id === p.sessionId); if (x) x.context = { ...(x.context || {}), state: '', reason: '', pct: null, restarts: ((x.context || {}).restarts || 0) + 1 }; return { sessionId: p.sessionId, restarted: true }; },
      'prompt.relay': (p) => ({ id: p.messageId, status: 'sent' }),
      // Colab computers (colab.js), 'on' or 'off' (no command line tool). Never the real tool.
      ...(COLAB_MODE ? {
        'colab.state': () => ({ available: COLAB_MODE !== 'off', why: COLAB_MODE !== 'off' ? null : "Install Google's Colab command line tool (google-colab-cli), sign in with it once, then try again.", units: COLAB_MODE !== 'off' ? 537.11 : null, computers: COLAB, vm: true, sshKeys: ['id_ed25519', 'work'] }),
        'colab.start': (p) => { const c = { name: p.use === 'model' ? 'colab-model-2' : p.use === 'desk' ? 'colab-desktop' : 'colab-agents-2', step: 'Asking Google for a computer…', error: '', state: 'starting', startedAt: Date.now(), savedAt: 0, agents: [], url: null, ...p }; COLAB.push(c); window.__colabStart = p; return c; },
        'colab.vm': (p) => { (window.__vms ||= []).push(p); if (window.__vmFail) throw window.__vmFail; if (!p.accept) return { fingerprint: 'SHA256:4f0Zk7Qw1yT9' };
          COLAB.push({ name: 'vm', source: 'vm', address: p.address, about: '', use: p.use, machine: 'vm', state: 'starting', step: 'Connecting…', error: '', startedAt: Date.now(), endsAt: 0, spaceId: p.spaceId, model: '', url: null, agents: [] }); return { name: 'vm' }; },
        'colab.stop': (p) => { (window.__colabStops ||= []).push(p); if (window.__colabUnsaved && !p.force) throw "Its work could not be saved. Molt: no space left"; if (window.__keysStay && !p.force) throw "The API keys on that computer could not be removed. That computer is not connected."; COLAB.splice(COLAB.findIndex((c) => c.name === p.name), 1); return { keysLeft: !!window.__keysStay }; },
        // Its screen: a drawn desktop, one new picture for each thing the owner does on it.
        ...(() => {
          const w = (window.__screen = { n: 1, mine: false, by: 'Jackal', acts: [], calls: [] });
          const draw = () => {
            const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 800 }), g = c.getContext('2d');
            const box = (color, x, y, a, b) => { g.fillStyle = color; g.fillRect(x, y, a, b); };
            box('#2b3440', 0, 0, 1280, 800); box('#f4f4f5', 60, 50, 1160, 640); box('#d9d9de', 60, 50, 1160, 48); box('#ffffff', 220, 60, 700, 28); box('#1c2026', 0, 750, 1280, 50);
            box('#3b82f6', 20, 760, 30, 30); box('#e0a83a', 64, 760, 30, 30); box('#fb6a4a', 520, 420, 160, 44);
            g.fillStyle = '#18181b'; g.font = '30px sans-serif'; g.fillText('Linux desktop · ' + w.acts.length, 420, 300);
            return c.toDataURL('image/jpeg', 0.8).split(',')[1];
          };
          return {
            'colab.look': async (p) => { w.calls.push(p); if (w.fail) throw w.fail; await new Promise((r) => setTimeout(r, 60)); return { n: w.n, jpg: p.after < w.n ? draw() : null, problem: '', over: false, mine: w.mine, by: w.mine ? null : w.by }; },
            'colab.hold': async (p) => { if (w.slow) await new Promise((r) => setTimeout(r, w.slow)); (w.holds ||= []).push(p.on); w.mine = p.on; w.by = null; return true; },
            'colab.hands': (p) => { if (!w.mine) throw 'Take control of the screen first.'; w.acts.push(...p.acts); w.n++; return true; },
            'colab.files': (p) => (p.path.endsWith('web') ? { path: '/home/desk/web', home: '/home/desk', files: [{ name: 'page.py', folder: false, size: 2048 }], more: false }
              : { path: '/home/desk', home: '/home/desk', files: [{ name: 'web', folder: true, size: 0 }, { name: 'result <b>1</b>.png', folder: false, size: 1572864 }], more: false }),
            'colab.save': (p) => { w.saved = p; return { path: '/tmp/x' }; },
            'colab.send': (p) => { w.sent = p; return null; },
          };
        })(),
        'colab.terminal': (p) => ({ taskId: 'colab:' + p.name, terminalId: 'colab-term' }),
        'agent.computer.set': (p) => { (window.__computerSets ||= []).push(p); if (window.__colabStuck && !p.force) throw 'Its work on colab-agents could not be saved, so it stays there. no space left'; SNAP.sessions.find((x) => x.id === p.sessionId).computer = p.computer; window.__computerSet = p; return { computer: p.computer }; },
      } : {}),
    };
    const SUPPORT = { Claude: { instructions: 'systemPrompt', mcp: true, tools: true, note: '', apiKey: ['ANTHROPIC_API_KEY'] }, Codex: { instructions: 'prompt', mcp: true, tools: false, note: 'Codex has no per-session tool allow list.', apiKey: ['CODEX_API_KEY', 'OPENAI_API_KEY'] }, Grok: { instructions: 'pointer', mcp: false, tools: true, note: 'Grok keeps MCP servers in its own global config (grok mcp).', apiKey: ['XAI_API_KEY'] }, Agy: { instructions: 'pointer', mcp: false, tools: false, note: 'Agy keeps MCP servers in its own global config (agy mcp) and has no tool allow list.', apiKey: ['GEMINI_API_KEY'] }, OpenCode: { instructions: 'configFile', mcp: true, tools: false, note: '' }, Pi: { instructions: 'systemPrompt', mcp: false, tools: true, note: 'Pi reads MCP servers from its own mcp.json files only.' } };
    const PROFILES = PROFILE_MODE ? { s1: { role: 'Dev review', persona: 'Careful senior reviewer. Direct and concise: lead with the verdict, then the findings ranked by severity.', instructions: 'Review changes for correctness, security and missing tests before style. Run the tests you can.', instructionsPrivate: false, template: 'dev-reviewer', tools: { allow: [], deny: [] }, mcpExclusive: false,
      mcpServers: [{ name: 'github', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: [{ var: 'GITHUB_TOKEN', secret: 'GITHUB_TOKEN' }] }, { name: 'docs', transport: 'http', url: 'https://docs.example.com/mcp', bearerSecret: 'DOCS_TOKEN' }] } } : {};
    function agentProfile(id) {
      const x = SNAP.sessions.find((y) => y.id === id) || {};
      const base = { role: '', persona: '', instructions: '', instructionsPrivate: false, template: '', tools: { allow: [], deny: [] }, mcpServers: [], mcpExclusive: false, auth: { mode: 'subscription', secret: null }, agyAccount: '' };
      const prof = { ...base, ...(PROFILES[id] || {}) };
      const keys = SECRETS.map((k) => k.keyName);
      const missing = [...new Set(prof.mcpServers.flatMap((sv) => [...(sv.env || []).map((e) => e.secret), sv.bearerSecret].filter(Boolean)))].filter((k) => !keys.includes(k));
      return { sessionId: id, provider: x.provider, mode: x.mode, workspaceId: x.workspaceId, ...prof, updatedAt: 0, spaceId: 'sp1', secretKeys: keys, missingSecrets: missing, support: SUPPORT[x.provider] || { instructions: 'none', mcp: false, tools: false, note: '' }, editable: !x.roomPeer && x.mode !== 'sample',
        autostart: { enabled: true, eligible: !x.roomPeer && (x.mode === 'managed' || x.runner === 'in_app'), running: true, reason: AUTOSTART_MODE ? AUTOSTART_REASON : '' } };
    }
    let TEMPLATES = [
      { id: 'dev-reviewer', builtin: true, name: 'Dev reviewer', role: 'Dev review', persona: 'Careful senior reviewer. Direct and concise.', instructions: 'Review changes for correctness, security and missing tests before style.', th: { name: 'ผู้รีวิวโค้ด', role: 'รีวิวโค้ด', persona: 'ผู้รีวิวโค้ดรุ่นพี่ที่ละเอียด พูดตรงและกระชับ', instructions: 'ดูความถูกต้อง ความปลอดภัย และเทสต์ที่ขาดก่อนเรื่องสไตล์' } },
      { id: 'infrastructure', builtin: true, name: 'Infrastructure', role: 'Infrastructure', persona: 'Calm platform engineer.', instructions: 'Never change production without the owner.', th: { name: 'โครงสร้างระบบ', role: 'ดูแลระบบ', persona: 'วิศวกรระบบที่ใจเย็น', instructions: 'ห้ามแตะ production จนกว่าเจ้าของจะตอบตกลง' } },
      { id: 'sales', builtin: true, name: 'Sales', role: 'Sales', persona: 'Warm, clear and focused on the customer.', instructions: 'Never promise prices or dates the owner has not confirmed.', th: { name: 'ฝ่ายขาย', role: 'ฝ่ายขาย', persona: 'อบอุ่น ชัดเจน และใส่ใจลูกค้า', instructions: 'อย่าสัญญาราคาหรือวันส่งที่เจ้าของยังไม่ยืนยัน' } },
      { id: 'pm', builtin: true, name: 'PM', role: 'Product manager', persona: 'Organised and outcome-driven.', instructions: 'Keep the checklist current.', th: { name: 'PM', role: 'ผู้จัดการผลิตภัณฑ์', persona: 'เป็นระบบและมองที่ผลลัพธ์', instructions: 'อัปเดตเช็กลิสต์บนการ์ดอยู่เสมอ' } },
      { id: 'researcher', builtin: true, name: 'Researcher', role: 'Researcher', persona: 'Curious and rigorous.', instructions: 'Cite a source for every claim.', th: { name: 'นักวิจัย', role: 'นักวิจัย', persona: 'ช่างสงสัยและรอบคอบ', instructions: 'อ้างแหล่งที่มาทุกครั้ง' } },
    ];
    if (PROFILE_MODE) {
      const s1 = SNAP.sessions.find((x) => x.id === 's1');
      if (s1) Object.assign(s1, { role: 'Dev review', hasProfile: true, template: 'dev-reviewer' });
      DETAIL.agentProfiles = 1;
      for (const d of DETAIL.devices || []) for (const a of d.agents || []) {
        if (a.id === 's1') Object.assign(a, { role: 'Dev review', persona: PROFILES.s1.persona });
        if (a.id === 'b3') Object.assign(a, { role: 'Infrastructure', persona: 'Calm platform engineer. States the risk and the way back before any change.', instructions: 'Never change production without the owner on the card.' });
      }
      for (const d of (MEMBERS && MEMBERS.devices) || []) for (const a of d.agents || []) if (a.name === 'Molt') a.role = 'Infrastructure';
    }
    function searchFixture({ q = '', scope = 'all' }) {
      const words = String(q).toLowerCase().split(/\\s+/).filter(Boolean);
      const hit = (...t) => { const text = t.join(' ').toLowerCase(); return words.length && words.every((w) => text.includes(w)); };
      const snip = (body) => { const flat = String(body).replace(/\\s+/g, ' '); let at = Math.max(0, flat.toLowerCase().indexOf(words[0] || '') - 40); while (at > 0 && /[\\u0E31\\u0E34-\\u0E3A\\u0E47-\\u0E4E]/.test(flat[at])) at--; return (at ? '…' : '') + flat.slice(at, at + 140) + (flat.length > at + 140 ? '…' : ''); };
      const ws = Object.fromEntries(SNAP.workspaces.map((w) => [w.id, w]));
      const task = Object.fromEntries(SNAP.tasks.map((t) => [t.id, t]));
      const out = [];
      const want = (k) => scope === 'all' || (scope === 'messages' && k === 'message') || (scope === 'tasks' && ['task', 'issue', 'card'].includes(k)) || (scope === 'files' && k === 'file');
      if (want('project')) for (const w of SNAP.workspaces) if (!w.sample && hit(w.name)) out.push({ kind: 'project', id: w.id, title: w.name, workspaceId: w.id });
      if (want('task')) for (const t of SNAP.tasks) if (ws[t.workspaceId] && !ws[t.workspaceId].sample && hit(t.title, t.goal)) out.push({ kind: 'task', id: t.id, title: t.title, workspaceId: t.workspaceId, projectName: ws[t.workspaceId].name, stage: t.stage, snippet: snip(t.goal || '') });
      if (want('session')) for (const x of SNAP.sessions) if (ws[x.workspaceId] && !ws[x.workspaceId].sample && hit(x.name)) out.push({ kind: 'session', id: x.id, title: x.name, workspaceId: x.workspaceId, projectName: ws[x.workspaceId].name, provider: x.provider });
      if (want('message')) for (const [tid, rows] of Object.entries({ ...THREADS, t1: [...THREADS.t1, ...SEARCH_EXTRA] })) for (const m of rows) if (task[tid] && hit(m.body)) out.push({ kind: 'message', id: m.id, taskId: tid, title: task[tid].title, author: m.author, projectName: (ws[task[tid].workspaceId] || {}).name, createdAt: m.createdAt, snippet: snip(m.body) });
      if (want('issue')) for (const i of DETAIL.issues || []) if (hit(i.title, i.body)) out.push({ kind: 'issue', id: i.id, title: i.title, spaceId: DETAIL.space.id, spaceName: DETAIL.space.name, channelId: 'c-issues', channelName: 'issues', meta: { number: i.number, status: i.status }, snippet: snip(i.body) });
      if (want('file')) for (const f of DETAIL.files || []) if (hit(f.relPath, f.content)) out.push({ kind: 'file', id: f.relPath, title: f.relPath, spaceId: DETAIL.space.id, spaceName: DETAIL.space.name, channelId: '', snippet: snip(f.content) });
      return { q, scope, results: out.slice(0, 40) };
    }
    const win = { setTheme: async () => {}, isFullscreen: async () => ${fullscreen ? 'true' : 'false'}, isMaximized: async () => false, onResized: async () => () => {}, minimize: async () => {}, close: async () => {}, toggleMaximize: async () => {} };
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => { const op = args?.op; log.push(op); if (HANG.some((x) => { const [name, key] = x.split('?'); return name === op && (!key || (args.payload && args.payload[key] != null)); })) return new Promise(() => {}); const h = handlers[op]; return h ? h(args.payload) : []; } },
      event: { listen: async (name, cb) => { (window.__listeners ||= {})[name] = cb; return () => {}; } },
      window: { getCurrentWindow: () => win },
    };
  })();`;
}
