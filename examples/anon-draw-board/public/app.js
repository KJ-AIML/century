(() => {
  "use strict";

  const DEFAULT_ROOMS = ["lobby", "sketch", "night-owl"];
  const PALETTE = [
    "#f8fafc",
    "#38bdf8",
    "#a78bfa",
    "#f472b6",
    "#fb7185",
    "#fb923c",
    "#facc15",
    "#4ade80",
  ];
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const MAX_POINTS_PER_STROKE = 2000;
  const MAX_LOCAL_STROKES = 2000;
  const MAX_LOCAL_MESSAGES = 100;
  const EXPORT_BG_COLOR = "#141720";

  const STORAGE_KEYS = {
    nick: "anondraw:nick",
    color: "anondraw:color",
    room: "anondraw:room",
    size: "anondraw:size",
  };

  // DOM References
  const el = {
    roomSwitcher: document.getElementById("room-switcher"),
    connectionPill: document.getElementById("connection-pill"),
    connectionLabel: document.getElementById("connection-label"),
    onlineCount: document.getElementById("online-count"),
    mobileChatToggle: document.getElementById("mobile-chat-toggle"),
    chatSidebar: document.getElementById("chat-sidebar"),

    toolPen: document.getElementById("tool-pen"),
    toolEraser: document.getElementById("tool-eraser"),
    colorSwatches: document.getElementById("color-swatches"),
    customColorInput: document.getElementById("custom-color-input"),
    customColorWrap: document.querySelector(".custom-color"),
    brushSize: document.getElementById("brush-size"),
    brushSizeValue: document.getElementById("brush-size-value"),
    sizePreviewDot: document.getElementById("size-preview-dot"),

    btnUndo: document.getElementById("btn-undo"),
    btnClear: document.getElementById("btn-clear"),
    btnClearLabel: document.getElementById("btn-clear-label"),
    btnExport: document.getElementById("btn-export"),

    canvasStage: document.getElementById("canvas-stage"),
    canvas: document.getElementById("board-canvas"),
    brushCursor: document.getElementById("brush-cursor"),
    hudRoom: document.getElementById("hud-room"),
    hudStrokes: document.getElementById("hud-strokes"),
    toast: document.getElementById("toast"),

    chatRoomTag: document.getElementById("chat-room-tag"),
    identitySwatch: document.getElementById("identity-swatch"),
    nickInput: document.getElementById("nick-input"),
    nickHint: document.getElementById("nick-hint"),
    chatMessages: document.getElementById("chat-messages"),
    chatEmpty: document.getElementById("chat-empty"),
    chatForm: document.getElementById("chat-form"),
    chatInput: document.getElementById("chat-input"),
    chatSend: document.getElementById("chat-send"),
    charCounter: document.getElementById("char-counter"),
  };

  const ctx = el.canvas.getContext("2d");

  // Application State
  const state = {
    rooms: DEFAULT_ROOMS.slice(),
    room: "lobby",
    nick: "anon",
    color: "#38bdf8",
    tool: "pen",
    size: 6,
    online: 0,
    clientId: null,

    strokes: [],
    strokeIds: new Set(),
    messages: [],
    messageIds: new Set(),

    // Drawing state
    activeStroke: null,
    activePointerId: null,
    pendingStrokes: [],
    tempStrokeSeq: 0,

    // Runtime handles
    eventSource: null,
    toastTimer: null,
    clearConfirmTimer: null,
    clearConfirmArmed: false,
    canvasCssWidth: 0,
    canvasCssHeight: 0,
  };

  // --- Utilities ---

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function randomHex(bytesLen) {
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      const buf = new Uint8Array(bytesLen);
      window.crypto.getRandomValues(buf);
      return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
    }
    let out = "";
    for (let i = 0; i < bytesLen * 2; i += 1) {
      out += Math.floor(Math.random() * 16).toString(16);
    }
    return out;
  }

  function generateAnonNick() {
    return "anon-" + randomHex(2);
  }

  function normalizeNick(raw) {
    if (typeof raw !== "string") return "anon";
    const trimmed = raw.trim().slice(0, 24);
    return trimmed.length > 0 ? trimmed : "anon";
  }

  function normalizeColor(raw, fallback) {
    if (typeof raw === "string" && HEX_COLOR_RE.test(raw.trim())) {
      return raw.trim().toLowerCase();
    }
    return fallback;
  }

  function safeStorageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (_) {
      // Ignore storage quota or private mode restrictions
    }
  }

  function formatTime(ts) {
    const date = new Date(Number.isFinite(ts) ? ts : Date.now());
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return hh + ":" + mm;
  }

  function showToast(message, tone) {
    el.toast.textContent = message;
    el.toast.dataset.tone = tone || "info";
    el.toast.classList.add("is-visible");
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
    }
    state.toastTimer = setTimeout(() => {
      el.toast.classList.remove("is-visible");
    }, 2600);
  }

  function setConnectionStatus(status, label) {
    el.connectionPill.dataset.state = status;
    el.connectionLabel.textContent = label;
  }

  function updateOnlineCount(count) {
    const safeCount = Number.isInteger(count) && count >= 0 ? count : 0;
    state.online = safeCount;
    el.onlineCount.textContent = String(safeCount);
  }

  function updateStrokeHud() {
    const n = state.strokes.length;
    el.hudStrokes.textContent = n + (n === 1 ? " stroke" : " strokes");
  }

  // --- API Helpers ---

  async function apiPost(path, payload) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    if (!res.ok) {
      const errMsg = data && typeof data.error === "string"
        ? data.error
        : "Request failed (" + res.status + ")";
      const err = new Error(errMsg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function loadRooms() {
    try {
      const res = await fetch("/api/rooms");
      if (!res.ok) return;
      const data = await res.json();
      if (data && Array.isArray(data.rooms) && data.rooms.length > 0) {
        state.rooms = data.rooms.filter((r) => typeof r === "string" && r.length > 0);
        renderRoomButtons();
      }
    } catch (_) {
      // Keep default rooms from contract
    }
  }

  function renderRoomButtons() {
    el.roomSwitcher.textContent = "";
    for (const room of state.rooms) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "room-btn" + (room === state.room ? " is-active" : "");
      btn.dataset.room = room;
      btn.setAttribute("aria-pressed", room === state.room ? "true" : "false");
      btn.textContent = "#" + room;
      el.roomSwitcher.appendChild(btn);
    }
  }

  // --- Canvas Sizing & Rendering ---

  function resizeCanvas() {
    const width = Math.max(1, el.canvas.clientWidth);
    const height = Math.max(1, el.canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);

    state.canvasCssWidth = width;
    state.canvasCssHeight = height;

    if (el.canvas.width !== targetW || el.canvas.height !== targetH) {
      el.canvas.width = targetW;
      el.canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redrawAll();
    updateBrushCursorStyle();
  }

  function lineWidthForSize(size) {
    const w = el.canvas.clientWidth || state.canvasCssWidth || 1;
    return Math.max(0.5, (size * w) / 1000);
  }

  function drawStrokeOnContext(targetCtx, stroke, width, height) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) {
      return;
    }

    const pts = stroke.points;
    const isEraser = stroke.tool === "eraser";
    const lw = Math.max(0.5, (stroke.size * width) / 1000);

    targetCtx.save();
    targetCtx.lineCap = "round";
    targetCtx.lineJoin = "round";
    targetCtx.lineWidth = lw;

    if (isEraser) {
      targetCtx.globalCompositeOperation = "destination-out";
      targetCtx.strokeStyle = "#000000";
      targetCtx.fillStyle = "#000000";
    } else {
      targetCtx.globalCompositeOperation = "source-over";
      const safeColor = normalizeColor(stroke.color, "#f8fafc");
      targetCtx.strokeStyle = safeColor;
      targetCtx.fillStyle = safeColor;
    }

    if (pts.length === 1) {
      const px = pts[0].x * width;
      const py = pts[0].y * height;
      targetCtx.beginPath();
      targetCtx.arc(px, py, lw / 2, 0, Math.PI * 2);
      targetCtx.fill();
    } else {
      targetCtx.beginPath();
      targetCtx.moveTo(pts[0].x * width, pts[0].y * height);
      for (let i = 1; i < pts.length; i += 1) {
        targetCtx.lineTo(pts[i].x * width, pts[i].y * height);
      }
      targetCtx.stroke();
    }

    targetCtx.globalCompositeOperation = "source-over";
    targetCtx.restore();
  }

  function drawSegmentIncremental(stroke, prevPoint, nextPoint) {
    const width = el.canvas.clientWidth || state.canvasCssWidth || 1;
    const height = el.canvas.clientHeight || state.canvasCssHeight || 1;
    const isEraser = stroke.tool === "eraser";
    const lw = Math.max(0.5, (stroke.size * width) / 1000);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = lw;

    if (isEraser) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "#000000";
      ctx.fillStyle = "#000000";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
    }

    if (!prevPoint) {
      ctx.beginPath();
      ctx.arc(nextPoint.x * width, nextPoint.y * height, lw / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(prevPoint.x * width, prevPoint.y * height);
      ctx.lineTo(nextPoint.x * width, nextPoint.y * height);
      ctx.stroke();
    }

    ctx.globalCompositeOperation = "source-over";
    ctx.restore();
  }

  function redrawAll() {
    const width = el.canvas.clientWidth || state.canvasCssWidth || 1;
    const height = el.canvas.clientHeight || state.canvasCssHeight || 1;

    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    ctx.restore();

    for (let i = 0; i < state.strokes.length; i += 1) {
      drawStrokeOnContext(ctx, state.strokes[i], width, height);
    }

    for (let i = 0; i < state.pendingStrokes.length; i += 1) {
      drawStrokeOnContext(ctx, state.pendingStrokes[i], width, height);
    }

    if (state.activeStroke) {
      drawStrokeOnContext(ctx, state.activeStroke, width, height);
    }
  }

  // --- Stroke Chunking & Submission ---

  function splitPointsIntoChunks(points) {
    if (points.length <= MAX_POINTS_PER_STROKE) {
      return [points];
    }
    const chunks = [];
    const step = MAX_POINTS_PER_STROKE - 1;
    for (let i = 0; i < points.length; i += step) {
      const chunk = points.slice(i, i + MAX_POINTS_PER_STROKE);
      if (chunk.length > 0) {
        chunks.push(chunk);
      }
      if (i + MAX_POINTS_PER_STROKE >= points.length) {
        break;
      }
    }
    return chunks;
  }

  function addCommittedStroke(stroke) {
    if (!stroke || typeof stroke.id !== "string") return false;
    if (state.strokeIds.has(stroke.id)) return false;

    state.strokeIds.add(stroke.id);
    state.strokes.push(stroke);

    while (state.strokes.length > MAX_LOCAL_STROKES) {
      const removed = state.strokes.shift();
      if (removed) state.strokeIds.delete(removed.id);
    }

    updateStrokeHud();
    return true;
  }

  async function submitFinishedStroke(strokeData) {
    const chunks = splitPointsIntoChunks(strokeData.points);
    const roomAtSend = strokeData.room;
    const pendingEntries = chunks.map((pts) => ({
      tempId: ++state.tempStrokeSeq,
      room: roomAtSend,
      nick: strokeData.nick,
      color: strokeData.color,
      size: strokeData.size,
      tool: strokeData.tool,
      points: pts,
    }));

    for (const entry of pendingEntries) {
      state.pendingStrokes.push(entry);
    }

    for (const entry of pendingEntries) {
      try {
        const res = await apiPost("/api/draw", {
          room: entry.room,
          nick: entry.nick,
          color: entry.color,
          size: entry.size,
          tool: entry.tool,
          points: entry.points,
        });

        removePendingStroke(entry.tempId);

        if (state.room === roomAtSend && res && res.stroke) {
          addCommittedStroke(res.stroke);
          redrawAll();
        }
      } catch (err) {
        removePendingStroke(entry.tempId);
        if (state.room === roomAtSend) {
          redrawAll();
          showToast(err.message || "Failed to send stroke", "error");
        }
      }
    }
  }

  function removePendingStroke(tempId) {
    const idx = state.pendingStrokes.findIndex((s) => s.tempId === tempId);
    if (idx !== -1) {
      state.pendingStrokes.splice(idx, 1);
    }
  }

  // --- Pointer Drawing Handlers ---

  function getNormalizedPoint(event) {
    const rect = el.canvas.getBoundingClientRect();
    const width = el.canvas.clientWidth || rect.width || 1;
    const height = el.canvas.clientHeight || rect.height || 1;
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    return {
      x: clamp(px / width, 0, 1),
      y: clamp(py / height, 0, 1),
    };
  }

  function updateBrushCursorPosition(event) {
    const rect = el.canvasStage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    el.brushCursor.style.left = x + "px";
    el.brushCursor.style.top = y + "px";
  }

  function updateBrushCursorStyle() {
    const diameter = Math.max(4, lineWidthForSize(state.size));
    el.brushCursor.style.width = diameter + "px";
    el.brushCursor.style.height = diameter + "px";
    el.brushCursor.classList.toggle("is-eraser", state.tool === "eraser");
    if (state.tool === "eraser") {
      el.brushCursor.style.borderColor = "rgba(255, 255, 255, 0.85)";
    } else {
      el.brushCursor.style.borderColor = state.color;
    }
  }

  function onCanvasPointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (state.activePointerId !== null) return;

    event.preventDefault();
    state.activePointerId = event.pointerId;
    if (typeof el.canvas.setPointerCapture === "function") {
      try {
        el.canvas.setPointerCapture(event.pointerId);
      } catch (_) {
        // Ignore if capture is unsupported
      }
    }

    const pt = getNormalizedPoint(event);
    state.activeStroke = {
      room: state.room,
      nick: state.nick,
      color: state.color,
      size: state.size,
      tool: state.tool,
      points: [pt],
    };

    drawSegmentIncremental(state.activeStroke, null, pt);
  }

  function onCanvasPointerMove(event) {
    if (event.pointerType !== "touch") {
      el.canvasStage.classList.add("has-custom-cursor");
      el.brushCursor.classList.add("is-visible");
      updateBrushCursorPosition(event);
    }

    if (state.activePointerId !== event.pointerId || !state.activeStroke) {
      return;
    }

    event.preventDefault();
    const events = typeof event.getCoalescedEvents === "function"
      ? event.getCoalescedEvents()
      : [event];

    for (const ev of events) {
      const pts = state.activeStroke.points;
      const prev = pts[pts.length - 1];
      const next = getNormalizedPoint(ev);
      const dx = (next.x - prev.x) * (el.canvas.clientWidth || 1);
      const dy = (next.y - prev.y) * (el.canvas.clientHeight || 1);
      if (dx * dx + dy * dy < 0.75) {
        continue;
      }
      pts.push(next);
      drawSegmentIncremental(state.activeStroke, prev, next);
    }
  }

  function finishActiveStroke(event) {
    if (state.activePointerId !== event.pointerId || !state.activeStroke) {
      return;
    }

    if (typeof el.canvas.releasePointerCapture === "function") {
      try {
        el.canvas.releasePointerCapture(event.pointerId);
      } catch (_) {
        // Ignore
      }
    }

    const finished = state.activeStroke;
    state.activeStroke = null;
    state.activePointerId = null;

    if (finished.points.length > 0) {
      submitFinishedStroke(finished);
    }
  }

  function onCanvasPointerLeave() {
    el.brushCursor.classList.remove("is-visible");
    el.canvasStage.classList.remove("has-custom-cursor");
  }

  // --- Chat Rendering & Sending ---

  function createChatNode(msg) {
    const item = document.createElement("div");
    item.className = "chat-item" + (msg.nick === state.nick ? " is-self" : "");
    item.dataset.id = msg.id || "";

    const meta = document.createElement("div");
    meta.className = "chat-item-meta";

    const author = document.createElement("div");
    author.className = "chat-author";

    const dot = document.createElement("span");
    dot.className = "chat-dot";
    dot.style.background = normalizeColor(msg.color, "#94a3b8");

    const nickEl = document.createElement("span");
    nickEl.className = "chat-nick";
    nickEl.textContent = normalizeNick(msg.nick);

    author.appendChild(dot);
    author.appendChild(nickEl);

    const timeEl = document.createElement("time");
    timeEl.className = "chat-time";
    timeEl.textContent = formatTime(msg.ts);

    meta.appendChild(author);
    meta.appendChild(timeEl);

    const textEl = document.createElement("p");
    textEl.className = "chat-text";
    textEl.textContent = typeof msg.text === "string" ? msg.text : "";

    item.appendChild(meta);
    item.appendChild(textEl);
    return item;
  }

  function isChatNearBottom() {
    const box = el.chatMessages;
    return box.scrollHeight - box.scrollTop - box.clientHeight < 64;
  }

  function scrollChatToBottom() {
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  function renderAllMessages() {
    el.chatMessages.textContent = "";
    if (state.messages.length === 0) {
      el.chatMessages.appendChild(el.chatEmpty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < state.messages.length; i += 1) {
      frag.appendChild(createChatNode(state.messages[i]));
    }
    el.chatMessages.appendChild(frag);
    scrollChatToBottom();
  }

  function appendMessage(msg) {
    if (!msg || typeof msg.id !== "string") return;
    if (state.messageIds.has(msg.id)) return;

    const shouldScroll = isChatNearBottom() || msg.nick === state.nick;

    if (state.messages.length === 0 && el.chatEmpty.parentNode === el.chatMessages) {
      el.chatEmpty.remove();
    }

    state.messageIds.add(msg.id);
    state.messages.push(msg);

    while (state.messages.length > MAX_LOCAL_MESSAGES) {
      const removed = state.messages.shift();
      if (removed) {
        state.messageIds.delete(removed.id);
      }
      const firstItem = el.chatMessages.querySelector(".chat-item");
      if (firstItem) firstItem.remove();
    }

    el.chatMessages.appendChild(createChatNode(msg));
    if (shouldScroll) {
      scrollChatToBottom();
    }
  }

  function appendSystemNotice(text) {
    const shouldScroll = isChatNearBottom();
    if (el.chatEmpty.parentNode === el.chatMessages) {
      el.chatEmpty.remove();
    }
    const note = document.createElement("div");
    note.className = "chat-system";
    note.textContent = text;
    el.chatMessages.appendChild(note);
    if (shouldScroll) {
      scrollChatToBottom();
    }
  }

  async function onChatSubmit(event) {
    event.preventDefault();
    const raw = el.chatInput.value;
    const text = raw.trim();
    if (!text) return;
    if (text.length > 500) {
      showToast("Message must be 500 characters or fewer", "error");
      return;
    }

    el.chatSend.disabled = true;
    try {
      await apiPost("/api/chat", {
        room: state.room,
        nick: state.nick,
        color: state.color,
        text,
      });
      el.chatInput.value = "";
      updateCharCounter();
    } catch (err) {
      showToast(err.message || "Could not send message", "error");
    } finally {
      el.chatSend.disabled = false;
      el.chatInput.focus();
    }
  }

  function updateCharCounter() {
    const len = el.chatInput.value.length;
    if (len >= 400) {
      el.charCounter.textContent = len + "/500";
      el.charCounter.classList.toggle("is-near", len >= 470);
    } else {
      el.charCounter.textContent = "";
      el.charCounter.classList.remove("is-near");
    }
  }

  // --- Board Actions ---

  async function handleUndo() {
    try {
      await apiPost("/api/undo", {
        room: state.room,
        nick: state.nick,
      });
    } catch (err) {
      if (err.status === 404) {
        showToast("Nothing of yours to undo in #" + state.room);
      } else {
        showToast(err.message || "Undo failed", "error");
      }
    }
  }

  function resetClearConfirm() {
    state.clearConfirmArmed = false;
    el.btnClear.classList.remove("is-confirming");
    el.btnClearLabel.textContent = "Clear Board";
    if (state.clearConfirmTimer) {
      clearTimeout(state.clearConfirmTimer);
      state.clearConfirmTimer = null;
    }
  }

  async function handleClearClick() {
    if (!state.clearConfirmArmed) {
      state.clearConfirmArmed = true;
      el.btnClear.classList.add("is-confirming");
      el.btnClearLabel.textContent = "Confirm Clear?";
      state.clearConfirmTimer = setTimeout(resetClearConfirm, 3200);
      return;
    }

    resetClearConfirm();
    try {
      await apiPost("/api/clear", {
        room: state.room,
        nick: state.nick,
      });
    } catch (err) {
      showToast(err.message || "Clear board failed", "error");
    }
  }

  function handleExportPng() {
    const out = document.createElement("canvas");
    out.width = el.canvas.width;
    out.height = el.canvas.height;
    const outCtx = out.getContext("2d");

    outCtx.fillStyle = EXPORT_BG_COLOR;
    outCtx.fillRect(0, 0, out.width, out.height);
    outCtx.drawImage(el.canvas, 0, 0);

    const link = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    link.download = "anondraw-" + state.room + "-" + stamp + ".png";
    link.href = out.toDataURL("image/png");
    link.click();
    showToast("Exported PNG for #" + state.room);
  }

  // --- Tool, Color, Size, Nick Controls ---

  function setTool(tool) {
    const next = tool === "eraser" ? "eraser" : "pen";
    state.tool = next;
    el.toolPen.classList.toggle("is-active", next === "pen");
    el.toolPen.setAttribute("aria-pressed", next === "pen" ? "true" : "false");
    el.toolEraser.classList.toggle("is-active", next === "eraser");
    el.toolEraser.setAttribute("aria-pressed", next === "eraser" ? "true" : "false");
    updateBrushCursorStyle();
  }

  function setColor(hex, switchToPen) {
    const valid = normalizeColor(hex, "#38bdf8");
    state.color = valid;
    safeStorageSet(STORAGE_KEYS.color, valid);

    el.customColorInput.value = valid;
    el.identitySwatch.style.background = valid;
    el.sizePreviewDot.style.background = valid;

    let matchedSwatch = false;
    const buttons = el.colorSwatches.querySelectorAll(".swatch");
    buttons.forEach((btn) => {
      const isMatch = (btn.dataset.color || "").toLowerCase() === valid;
      btn.classList.toggle("is-active", isMatch);
      if (isMatch) matchedSwatch = true;
    });
    el.customColorWrap.classList.toggle("is-active", !matchedSwatch);

    if (switchToPen && state.tool === "eraser") {
      setTool("pen");
    } else {
      updateBrushCursorStyle();
    }
  }

  function setBrushSize(rawSize) {
    const size = Math.round(clamp(Number(rawSize), 1, 40));
    state.size = size;
    safeStorageSet(STORAGE_KEYS.size, String(size));

    el.brushSize.value = String(size);
    el.brushSizeValue.textContent = String(size);

    const dotPx = clamp(Math.round(3 + (size / 40) * 14), 3, 17);
    el.sizePreviewDot.style.width = dotPx + "px";
    el.sizePreviewDot.style.height = dotPx + "px";
    updateBrushCursorStyle();
  }

  function commitNickChange() {
    const nextNick = normalizeNick(el.nickInput.value);
    const changed = nextNick !== state.nick;
    state.nick = nextNick;
    el.nickInput.value = nextNick;
    safeStorageSet(STORAGE_KEYS.nick, nextNick);

    if (changed) {
      el.nickHint.textContent = "saved";
      setTimeout(() => {
        el.nickHint.textContent = "you";
      }, 1200);
      connectSSE(state.room);
    }
  }

  // --- SSE Connection & Room Switching ---

  function updateRoomLabels(room) {
    const label = "#" + room;
    el.hudRoom.textContent = label;
    el.chatRoomTag.textContent = label;
    el.chatInput.placeholder = "Message " + label + "… (Enter to send)";

    const buttons = el.roomSwitcher.querySelectorAll(".room-btn");
    buttons.forEach((btn) => {
      const active = btn.dataset.room === room;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function closeSSE() {
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
  }

  function connectSSE(room) {
    closeSSE();
    resetClearConfirm();

    state.room = room;
    safeStorageSet(STORAGE_KEYS.room, room);
    updateRoomLabels(room);
    setConnectionStatus("connecting", "Connecting");

    const url =
      "/events?room=" +
      encodeURIComponent(room) +
      "&nick=" +
      encodeURIComponent(state.nick);

    const es = new EventSource(url);
    state.eventSource = es;

    es.addEventListener("open", () => {
      if (state.eventSource !== es) return;
      setConnectionStatus("live", "Live");
    });

    es.addEventListener("error", () => {
      if (state.eventSource !== es) return;
      if (es.readyState === EventSource.CONNECTING) {
        setConnectionStatus("connecting", "Reconnecting");
      } else {
        setConnectionStatus("error", "Offline");
      }
    });

    es.addEventListener("init", (event) => {
      if (state.eventSource !== es) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!data || data.room !== state.room) return;

      setConnectionStatus("live", "Live");
      state.clientId = data.clientId || null;
      updateOnlineCount(data.online);

      // Replace local state entirely on every init (room switch or reconnect)
      state.strokes = Array.isArray(data.strokes) ? data.strokes.slice(-MAX_LOCAL_STROKES) : [];
      state.strokeIds = new Set(state.strokes.map((s) => s.id));
      state.pendingStrokes = state.pendingStrokes.filter((p) => p.room === state.room);

      state.messages = Array.isArray(data.messages) ? data.messages.slice(-MAX_LOCAL_MESSAGES) : [];
      state.messageIds = new Set(state.messages.map((m) => m.id));

      updateStrokeHud();
      redrawAll();
      renderAllMessages();
    });

    es.addEventListener("presence", (event) => {
      if (state.eventSource !== es) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!data || data.room !== state.room) return;
      updateOnlineCount(data.online);
    });

    es.addEventListener("chat", (event) => {
      if (state.eventSource !== es) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!msg || msg.room !== state.room) return;
      appendMessage(msg);
    });

    es.addEventListener("stroke", (event) => {
      if (state.eventSource !== es) return;
      let stroke;
      try {
        stroke = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!stroke || stroke.room !== state.room) return;

      const added = addCommittedStroke(stroke);
      if (!added) return;

      if (!state.activeStroke && state.pendingStrokes.length === 0) {
        const width = el.canvas.clientWidth || state.canvasCssWidth || 1;
        const height = el.canvas.clientHeight || state.canvasCssHeight || 1;
        drawStrokeOnContext(ctx, stroke, width, height);
      } else {
        redrawAll();
      }
    });

    es.addEventListener("undo", (event) => {
      if (state.eventSource !== es) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!data || data.room !== state.room || !data.strokeId) return;

      if (state.strokeIds.has(data.strokeId)) {
        state.strokeIds.delete(data.strokeId);
        state.strokes = state.strokes.filter((s) => s.id !== data.strokeId);
        updateStrokeHud();
        redrawAll();
      }
    });

    es.addEventListener("clear", (event) => {
      if (state.eventSource !== es) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!data || data.room !== state.room) return;

      state.strokes = [];
      state.strokeIds.clear();
      state.pendingStrokes = [];
      updateStrokeHud();
      redrawAll();

      const by = normalizeNick(data.by);
      showToast("Board cleared by " + by);
      appendSystemNotice("Board cleared by " + by);
    });
  }

  function switchRoom(nextRoom) {
    if (!state.rooms.includes(nextRoom) || nextRoom === state.room) {
      return;
    }
    state.activeStroke = null;
    state.activePointerId = null;
    state.pendingStrokes = [];
    connectSSE(nextRoom);
  }

  // --- Event Binding & Keyboard Shortcuts ---

  function bindEvents() {
    // Room switching
    el.roomSwitcher.addEventListener("click", (event) => {
      const btn = event.target.closest(".room-btn");
      if (!btn || !btn.dataset.room) return;
      switchRoom(btn.dataset.room);
    });

    // Tools
    el.toolPen.addEventListener("click", () => setTool("pen"));
    el.toolEraser.addEventListener("click", () => setTool("eraser"));

    // Color palette & custom color picker
    el.colorSwatches.addEventListener("click", (event) => {
      const swatch = event.target.closest(".swatch");
      if (!swatch || !swatch.dataset.color) return;
      setColor(swatch.dataset.color, true);
    });

    el.customColorInput.addEventListener("input", (event) => {
      setColor(event.target.value, true);
    });

    // Brush size
    el.brushSize.addEventListener("input", (event) => {
      setBrushSize(event.target.value);
    });

    // Board actions
    el.btnUndo.addEventListener("click", handleUndo);
    el.btnClear.addEventListener("click", handleClearClick);
    el.btnExport.addEventListener("click", handleExportPng);

    // Canvas pointer events
    el.canvas.addEventListener("pointerdown", onCanvasPointerDown);
    el.canvas.addEventListener("pointermove", onCanvasPointerMove);
    el.canvas.addEventListener("pointerup", finishActiveStroke);
    el.canvas.addEventListener("pointercancel", finishActiveStroke);
    el.canvas.addEventListener("pointerleave", onCanvasPointerLeave);

    // Nickname editing
    el.nickInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        el.nickInput.blur();
      }
    });
    el.nickInput.addEventListener("blur", commitNickChange);

    // Chat form
    el.chatForm.addEventListener("submit", onChatSubmit);
    el.chatInput.addEventListener("input", updateCharCounter);

    // Mobile chat drawer toggle
    el.mobileChatToggle.addEventListener("click", () => {
      const open = el.chatSidebar.classList.toggle("is-open");
      el.mobileChatToggle.setAttribute("aria-expanded", open ? "true" : "false");
    });

    // Resize observers
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => resizeCanvas());
      ro.observe(el.canvasStage);
    }
    window.addEventListener("resize", resizeCanvas);

    // Studio keyboard shortcuts (ignored when typing in inputs)
    window.addEventListener("keydown", (event) => {
      const tag = event.target && event.target.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || (event.target && event.target.isContentEditable);

      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
        if (!typing) {
          event.preventDefault();
          handleUndo();
        }
        return;
      }

      if (typing || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === "p") {
        setTool("pen");
      } else if (key === "e") {
        setTool("eraser");
      } else if (key === "[") {
        setBrushSize(state.size - 2);
      } else if (key === "]") {
        setBrushSize(state.size + 2);
      }
    });

    window.addEventListener("beforeunload", closeSSE);
  }

  // --- Bootstrap ---

  function init() {
    // Restore or generate nick
    const storedNick = safeStorageGet(STORAGE_KEYS.nick);
    if (storedNick && storedNick.trim().length > 0) {
      state.nick = normalizeNick(storedNick);
    } else {
      state.nick = generateAnonNick();
      safeStorageSet(STORAGE_KEYS.nick, state.nick);
    }
    el.nickInput.value = state.nick;

    // Restore or pick initial color
    const storedColor = safeStorageGet(STORAGE_KEYS.color);
    const defaultColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
    const initialColor = normalizeColor(storedColor, defaultColor);
    setColor(initialColor, false);

    // Restore brush size
    const storedSize = safeStorageGet(STORAGE_KEYS.size);
    setBrushSize(storedSize !== null ? storedSize : 6);

    // Restore room if valid
    const storedRoom = safeStorageGet(STORAGE_KEYS.room);
    if (storedRoom && DEFAULT_ROOMS.includes(storedRoom)) {
      state.room = storedRoom;
    }

    setTool("pen");
    bindEvents();
    resizeCanvas();
    connectSSE(state.room);
    loadRooms();
  }

  init();
})();
