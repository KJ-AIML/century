// Canned data and the fake window.__TAURI__ used by the visual harness (no backend needed).
// Times are fixed so screenshots are reproducible; the page clock is pinned to NOW as well.
export const NOW = Date.UTC(2026, 11, 9, 10, 0, 0);
const now = NOW;

const ws = { id: 'ws1', name: 'century-jang-ws', path: '/Users/kj/workspaces/century-jang-ws', sample: 0, folderless: 0 };
const sessions = [
  { id: 's1', workspaceId: 'ws1', name: 'Jackal', provider: 'Codex', mode: 'managed', status: 'idle', runId: null, taskId: 't1', locator: '', updatedAt: now - 60000, model: 'gpt-5-codex', effort: 'medium' },
  { id: 's2', workspaceId: 'ws1', name: 'Molt', provider: 'Claude', mode: 'managed', status: 'working', runId: 'r1', taskId: 't1', locator: '', updatedAt: now - 30000, model: 'opus', effort: 'high' },
];
const tasks = [
  { id: 't1', workspaceId: 'ws1', title: '#general', goal: 'Team coordination for Century Jang', stage: 'in_progress', updatedAt: now - 20000 },
  { id: 't2', workspaceId: 'ws1', title: 'Fix WebView2 caption overlap', goal: 'Windows title bar buttons overlap search', stage: 'todo', updatedAt: now - 900000 },
  { id: 't3', workspaceId: 'ws1', title: 'Design tokens audit', goal: '', stage: 'review', updatedAt: now - 1900000 },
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
const stages = ['todo', 'in_progress', 'review', 'done'].map((stage, position) => ({ workspaceId: 'ws1', stage, label: stage, position }));

function snapshot(kind) {
  const relay = kind === 'welcome' ? { url: '', hasSecret: false } : { url: 'https://century-relay.example.workers.dev', hasSecret: true };
  const hasWs = kind !== 'welcome';
  return {
    appVersion: '0.9.0',
    workspaces: hasWs ? [ws] : [],
    sessions: hasWs ? sessions : [],
    tasks: hasWs ? tasks : [],
    projectStages: hasWs ? stages : [],
    ideas: [], inputs: [],
    // One pending approval so the title-bar Needs you chip and the Needs you view have content (R1).
    requests: hasWs ? [{ id: 'q1', workspaceId: 'ws1', taskId: 't2', sessionId: 's1', runId: 'r1', label: 'Run npm test in ui/', status: 'pending', createdAt: now - 300000 }] : [],
    participants: hasWs ? [{ taskId: 't1', sessionId: 's1' }, { taskId: 't1', sessionId: 's2' }] : [],
    teamLinks: [], teamRelay: relay, teamRelayRooms: [],
    localSpaces: hasWs ? { spaces: [{ spaceId: 'sp1', slug: 'century-jang', name: 'Century Jang', workspaceId: 'ws1', localWsPath: ws.path, credMode: 'local', onboardedAt: now }], channels: [{ spaceId: 'sp1', channelId: 'c-general', localTaskId: 't1', roomId: 'r', kind: 'chat' }], secretKeys: [] } : { spaces: [], channels: [], secretKeys: [] },
    messages: hasWs ? thread : [],
  };
}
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
    { id: 'i1', number: 12, title: 'Caption buttons overlap search on WebView2', body: 'Windows 11, 1040x720, light theme. The maximize button covers the Ctrl K hint.', status: 'open', priority: 'high', assignee: 'Molt', device: 'KJ-WIN' },
    { id: 'i2', number: 11, title: 'Traffic lights clip brand in fullscreen transition', body: '', status: 'investigating', priority: 'medium', assignee: '', device: 'KJ-MBP' },
    { id: 'i3', number: 9, title: 'Board stage select unreadable in dark', body: 'Native select popup uses light colours.', status: 'fixed', priority: 'low', assignee: 'Jackal', device: 'KJ-MBP' },
  ],
  boardCards: [
    { id: 'b1', title: 'WebSocket hibernation for rooms', body: 'Replace 4s polling.', stage: 'open', assignee: 'Molt' },
    { id: 'b2', title: 'Members drawer in #chat', body: '', stage: 'open', assignee: '' },
    { id: 'b3', title: 'Auto-clone blueprint repos', body: 'git clone during onboarding step 1 with progress.', stage: 'in_progress', assignee: 'Jackal' },
    { id: 'b4', title: 'Design system audit', body: '', stage: 'review', assignee: 'Loki' },
    { id: 'b5', title: 'Relay v2 deploy', body: '', stage: 'done', assignee: 'KJ' },
  ],
  devices: [
    { deviceName: 'KJ-MBP', platform: 'darwin', online: true, wsPath: '~/Developer/workspaces/century-jang-ws', agents: [{ name: 'Jackal', provider: 'Codex' }] },
    { deviceName: 'KJ-WIN', platform: 'win32', online: true, wsPath: 'D:\\KJ\\workspaces\\century-jang-ws', agents: [{ name: 'Molt', provider: 'Claude' }] },
  ],
  local: { spaceId: 'sp1', workspaceId: 'ws1', localWsPath: ws.path },
  localChannels: [{ spaceId: 'sp1', channelId: 'c-general', localTaskId: 't1', roomId: 'r', kind: 'chat' }],
  secretKeys: [],
};

// R9 terminal: what the fake PTY prints per tab (ANSI colours, like the design render).
const E = '\u001b[';
const TERM_OUT = {
  t2: `${E}2mcentury-jang-ws.century-worktrees/jackal $ ${E}0mcodex\r\n${E}1mCodex${E}0m ${E}2mgpt-5-codex · medium · century/jackal${E}0m\r\n\r\n${E}34m›${E}0m Reproduce at 1040 × 720 light, then fix it in the caption slot only.\r\n\r\n${E}32m•${E}0m Read ui/styles.css ${E}2m(1,794 lines)${E}0m\r\n${E}32m•${E}0m Read ui/index.html\r\n${E}32m•${E}0m Edited ui/styles.css ${E}32m+6${E}0m ${E}31m-2${E}0m\r\n\r\n${E}33mAllow command?${E}0m\r\n  cargo build --release --manifest-path src-tauri/Cargo.toml\r\n\r\n  ${E}1m1${E}0m Yes, once   ${E}1m2${E}0m Yes, always in this folder   ${E}1m3${E}0m No, tell Codex what to do\r\n\r\n${E}2mWaiting for your answer${E}0m `,
  'ws:ws1': `${E}2m~/workspaces/century-jang-ws $${E}0m git status --short\r\n ${E}31mM${E}0m ui/styles.css\r\n ${E}31mM${E}0m ui/index.html\r\n${E}2m~/workspaces/century-jang-ws $${E}0m `,
};
const TERM_EXIT = `\r\n${E}32m•${E}0m Build finished in 1m 12s\r\n${E}2m[Process exited with code 0]${E}0m\r\n`;

export function initScript({ kind, theme, platform, view, fullscreen = false, moveMode = '', detailMode = '', termMode = '' }) {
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
    } catch {}
    const SNAP = ${JSON.stringify(termMode ? { ...snapshot(kind), terminalSignals: termMode === 'attention' ? { t2: { state: 'attention' }, 'ws:ws1': { state: 'working' } } : {} } : snapshot(kind))};
    // R9: a fake PTY. open answers (or refuses with 'fail'), read prints TERM_OUT once (then
    // exits with 'exited'), write / resize / close succeed.
    const TERM_MODE = ${JSON.stringify(termMode)}, TERM_OUT = ${JSON.stringify(TERM_OUT)}, TERM_EXIT = ${JSON.stringify(TERM_EXIT)};
    const b64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    const termTask = {};
    const LIST = ${JSON.stringify(kind === 'welcome' ? { spaces: [] } : spaceList)};
    const DETAIL = ${JSON.stringify(detail)};
    const THREAD = ${JSON.stringify(thread)};
    window.__boardMarkMs = 600000; // hold the board's moved / failed ring for the shot
    const THREADS = { t1: THREAD, t2: ${JSON.stringify(threadT2)}, t3: [] };
    const log = (window.__mockLog = []);
    // R5 board moves: the fake backend applies task.move / spaceBoardUpdate to its data (moveMode ''),
    // refuses them ('fail'), or never answers ('hang', to show the updating state).
    const MOVE_MODE = ${JSON.stringify(moveMode)}, DETAIL_MODE = ${JSON.stringify(detailMode)};
    const move = (rows, id, stage) => {
      if (MOVE_MODE === 'hang') return new Promise(() => {});
      if (MOVE_MODE === 'fail') return Promise.reject('The board did not answer.');
      const row = rows.find((r) => r.id === id);
      if (!row) return Promise.reject('Card not found.');
      row.stage = stage; row.updatedAt = Date.now();
      return { ok: true, id, stage };
    };
    const handlers = {
      snapshot: (p) => (p && p.boardWorkspace ? { ...SNAP, boardWorkspace: p.boardWorkspace, boardExchanges: [] } : SNAP),
      'desktop.spaceList': () => LIST,
      'desktop.spaceDetail': () => (DETAIL_MODE === 'hang' ? new Promise(() => {}) : DETAIL_MODE === 'fail' ? Promise.reject('Relay unreachable (timed out after 10 s).') : DETAIL),
      'task.move': (p) => move(SNAP.tasks, p.taskId, p.stage),
      'desktop.spaceBoardUpdate': (p) => move(DETAIL.boardCards, p.cardId, p.stage),
      'desktop.spaceHeartbeat': () => ({ ok: true }),
      'desktop.spaceDefaults': () => ({ defaultBase: '~/Library/Application Support/Century/workspaces', platform: ${JSON.stringify(platform === 'windows' ? 'windows' : 'macos')} }),
      'desktop.spaceCheckTools': () => ({ tools: [] }),
      'task.thread': (p) => THREADS[p?.taskId] || [],
      'insights.local': () => ({}), 'quotas.live': () => ({}), 'insights.read': () => ({}),
      'model.options': () => ({}),
      'terminal.open': (p) => (TERM_MODE === 'fail' ? Promise.reject('ConPTY could not start PowerShell: the folder is not available.') : (termTask['term-' + p.taskId] = p.taskId, { taskId: p.taskId, terminalId: 'term-' + p.taskId })),
      'terminal.read': (p) => {
        const task = termTask[p.terminalId] || '';
        const out = TERM_OUT[task] || TERM_OUT['ws:ws1'];
        if (p.after > 0) return { data: '', next: p.after, exited: TERM_MODE === 'exited', truncated: false };
        return { data: b64(TERM_MODE === 'exited' ? out + TERM_EXIT : out), next: 1, exited: TERM_MODE === 'exited', truncated: false };
      },
      'terminal.write': () => ({ ok: true }), 'terminal.resize': () => ({ ok: true }), 'terminal.close': () => ({ ok: true }),
    };
    const win = { setTheme: async () => {}, isFullscreen: async () => ${fullscreen ? 'true' : 'false'}, isMaximized: async () => false, onResized: async () => () => {}, minimize: async () => {}, close: async () => {}, toggleMaximize: async () => {} };
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => { const op = args?.op; log.push(op); const h = handlers[op]; return h ? h(args.payload) : []; } },
      event: { listen: async () => () => {} },
      window: { getCurrentWindow: () => win },
    };
  })();`;
}
