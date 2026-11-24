'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = process.env.PORT || 3456;
const MAX_BODY_BYTES = 256 * 1024;
const ROOM_NAMES = ['lobby', 'sketch', 'night-owl'];
const GET_ROUTES = new Set(['/api/rooms', '/api/state', '/events']);
const POST_ROUTES = new Set(['/api/chat', '/api/draw', '/api/undo', '/api/clear']);
const KNOWN_ROUTES = new Set(['/'].concat([...GET_ROUTES], [...POST_ROUTES]));
const publicDir = path.resolve(__dirname, 'public');

const rooms = new Map(
  ROOM_NAMES.map((room) => [room, { clients: new Set(), messages: [], strokes: [] }]),
);
const clientConnections = new Map();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function normalizeNick(value) {
  if (typeof value !== 'string') return 'anon';
  const nick = value.trim().slice(0, 24);
  return nick || 'anon';
}

function getRoom(roomName) {
  if (typeof roomName !== 'string') return null;
  return rooms.get(roomName) || null;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sendJson(res, statusCode, payload) {
  if (res.destroyed || res.writableEnded) return;

  try {
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  } catch (_error) {
    if (!res.destroyed) res.destroy();
  }
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { ok: false, error: message });
}

function writeFrame(res, frame) {
  if (res.destroyed || res.writableEnded) return false;

  try {
    res.write(frame);
    return true;
  } catch (_error) {
    return false;
  }
}

function eventFrame(eventName, data) {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

function sendEvent(res, eventName, data) {
  return writeFrame(res, eventFrame(eventName, data));
}

function removeClient(connection, notify) {
  if (!connection || connection.closed) return;

  connection.closed = true;
  clearInterval(connection.heartbeat);
  clientConnections.delete(connection.res);

  const state = rooms.get(connection.room);
  if (!state || !state.clients.delete(connection.res)) return;
  if (notify) broadcast(connection.room, 'presence', { room: connection.room, online: state.clients.size });
}

function broadcast(roomName, eventName, data) {
  const state = rooms.get(roomName);
  if (!state) return;

  const frame = eventFrame(eventName, data);
  for (const res of [...state.clients]) {
    if (writeFrame(res, frame)) continue;

    const connection = clientConnections.get(res);
    if (connection) removeClient(connection, true);
    else state.clients.delete(res);
  }
}

function addWithRetention(items, value, limit) {
  items.push(value);
  if (items.length > limit) items.splice(0, items.length - limit);
}

function bodyError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let tooLarge = false;
    let settled = false;

    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const finishReject = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes <= MAX_BODY_BYTES) chunks.push(chunk);
      else tooLarge = true;
    });

    req.on('end', () => {
      if (tooLarge) {
        finishReject(bodyError(413, 'request body too large'));
        return;
      }

      let value;
      try {
        value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (_error) {
        finishReject(bodyError(400, 'invalid JSON'));
        return;
      }
      finishResolve(value);
    });

    req.on('aborted', () => finishReject(bodyError(400, 'request aborted')));
    req.on('error', () => finishReject(bodyError(500, 'could not read request body')));
  });
}

function isJsonContentType(value) {
  if (typeof value !== 'string') return false;
  return value.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

function clampUnit(value) {
  return Math.min(1, Math.max(0, value));
}

function normalizePoints(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2000) return null;

  const points = [];
  for (const point of value) {
    if (
      !isObject(point) ||
      typeof point.x !== 'number' ||
      typeof point.y !== 'number' ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y)
    ) {
      return null;
    }
    points.push({ x: clampUnit(point.x), y: clampUnit(point.y) });
  }
  return points;
}

function validateColor(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function connectSse(req, res, roomName, nick) {
  const state = rooms.get(roomName);
  if (!state) {
    sendError(res, 404, 'unknown room');
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  const connection = { room: roomName, res, closed: false, heartbeat: null };
  clientConnections.set(res, connection);
  state.clients.add(res);

  const cleanup = () => removeClient(connection, true);
  req.on('close', cleanup);
  res.on('close', cleanup);
  connection.heartbeat = setInterval(() => {
    if (!writeFrame(res, ': ping\n\n')) removeClient(connection, true);
  }, 15_000);

  const init = {
    room: roomName,
    clientId: crypto.randomUUID(),
    nick,
    online: state.clients.size,
    messages: state.messages,
    strokes: state.strokes,
  };

  if (!sendEvent(res, 'init', init)) {
    removeClient(connection, true);
    return;
  }
  broadcast(roomName, 'presence', { room: roomName, online: state.clients.size });
}

function resolveStaticPath(pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch (_error) {
    return null;
  }
  if (decodedPath.includes('\0')) return null;

  const filePath = pathname === '/'
    ? path.join(publicDir, 'index.html')
    : path.resolve(publicDir, `.${decodedPath}`);
  const relativePath = path.relative(publicDir, filePath);

  if (
    relativePath === '..' ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    return null;
  }
  return filePath;
}

function serveStatic(pathname, res) {
  const filePath = resolveStaticPath(pathname);
  if (!filePath) {
    sendError(res, 404, 'not found');
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'EISDIR') {
        sendError(res, 404, 'not found');
      } else {
        sendError(res, 500, 'internal server error');
      }
      return;
    }

    if (res.destroyed || res.writableEnded) return;
    const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    try {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(data);
    } catch (_error) {
      if (!res.destroyed) res.destroy();
    }
  });
}

async function handlePost(pathname, req, res) {
  if (!isJsonContentType(req.headers['content-type'])) {
    sendError(res, 400, 'content-type must be application/json');
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    sendError(res, error.statusCode || 500, error.statusCode ? error.message : 'internal server error');
    return;
  }

  if (!isObject(body)) {
    sendError(res, 400, 'request body must be a JSON object');
    return;
  }

  const state = getRoom(body.room);
  if (!state) {
    sendError(res, 404, 'unknown room');
    return;
  }

  if (pathname === '/api/chat') {
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (text.length < 1 || text.length > 500) {
      sendError(res, 400, 'text must be 1-500 characters');
      return;
    }
    if (!validateColor(body.color)) {
      sendError(res, 400, 'color must be a six-digit hex color');
      return;
    }

    const message = {
      id: crypto.randomUUID(),
      room: body.room,
      nick: normalizeNick(body.nick),
      color: body.color,
      text,
      ts: Date.now(),
    };
    addWithRetention(state.messages, message, 100);
    broadcast(body.room, 'chat', message);
    sendJson(res, 201, { ok: true, message });
    return;
  }

  if (pathname === '/api/draw') {
    if (!validateColor(body.color)) {
      sendError(res, 400, 'color must be a six-digit hex color');
      return;
    }
    if (
      typeof body.size !== 'number' ||
      !Number.isFinite(body.size) ||
      body.size < 1 ||
      body.size > 40
    ) {
      sendError(res, 400, 'size must be a finite number from 1 to 40');
      return;
    }
    if (body.tool !== 'pen' && body.tool !== 'eraser') {
      sendError(res, 400, 'tool must be pen or eraser');
      return;
    }
    const points = normalizePoints(body.points);
    if (!points) {
      sendError(res, 400, 'points must contain 1-2000 finite points');
      return;
    }

    const stroke = {
      id: crypto.randomUUID(),
      room: body.room,
      nick: normalizeNick(body.nick),
      color: body.color,
      size: body.size,
      tool: body.tool,
      points,
      ts: Date.now(),
    };
    addWithRetention(state.strokes, stroke, 2000);
    broadcast(body.room, 'stroke', stroke);
    sendJson(res, 201, { ok: true, stroke });
    return;
  }

  if (pathname === '/api/undo') {
    const hasNick = typeof body.nick === 'string' && body.nick.trim() !== '';
    const nick = hasNick ? normalizeNick(body.nick) : null;
    let index = -1;
    for (let i = state.strokes.length - 1; i >= 0; i -= 1) {
      if (!nick || state.strokes[i].nick === nick) {
        index = i;
        break;
      }
    }
    if (index === -1) {
      sendError(res, 404, 'nothing to undo');
      return;
    }

    const [removed] = state.strokes.splice(index, 1);
    broadcast(body.room, 'undo', { room: body.room, strokeId: removed.id });
    sendJson(res, 200, { ok: true, strokeId: removed.id });
    return;
  }

  state.strokes.length = 0;
  broadcast(body.room, 'clear', { room: body.room, by: normalizeNick(body.nick) });
  sendJson(res, 200, { ok: true });
}

async function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_error) {
    sendError(res, 400, 'invalid request URL');
    return;
  }

  const { pathname, searchParams } = url;

  if (req.method === 'GET') {
    if (pathname === '/api/rooms') {
      sendJson(res, 200, { rooms: ROOM_NAMES });
      return;
    }
    if (pathname === '/api/state') {
      const roomName = searchParams.get('room');
      const state = getRoom(roomName);
      if (!state) {
        sendError(res, 404, 'unknown room');
        return;
      }
      sendJson(res, 200, {
        room: roomName,
        online: state.clients.size,
        messages: state.messages,
        strokes: state.strokes,
      });
      return;
    }
    if (pathname === '/events') {
      const roomName = searchParams.get('room');
      const state = getRoom(roomName);
      if (!state) {
        sendError(res, 404, 'unknown room');
        return;
      }
      connectSse(req, res, roomName, normalizeNick(searchParams.get('nick')));
      return;
    }
    if (POST_ROUTES.has(pathname)) {
      sendError(res, 405, 'method not allowed');
      return;
    }
    serveStatic(pathname, res);
    return;
  }

  if (req.method === 'POST') {
    if (POST_ROUTES.has(pathname)) {
      await handlePost(pathname, req, res);
      return;
    }
    if (GET_ROUTES.has(pathname) || pathname === '/') {
      sendError(res, 405, 'method not allowed');
      return;
    }
    sendError(res, 404, 'not found');
    return;
  }

  if (KNOWN_ROUTES.has(pathname)) sendError(res, 405, 'method not allowed');
  else sendError(res, 404, 'not found');
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(() => {
    if (!res.headersSent) sendError(res, 500, 'internal server error');
    else if (!res.writableEnded) res.end();
  });
});

server.listen(PORT, () => {
  console.log(`AnonDraw listening on http://localhost:${PORT}`);
});
