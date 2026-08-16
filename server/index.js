import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { ChatStore } from './store.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_TEXT = 1000;
const MAX_NAME = 20;
const FLOOD_LIMIT = 10;
const FLOOD_WINDOW = 3000;
const UID_RE = /^u_[A-Za-z0-9_-]{8,64}$/;

const store = new ChatStore();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const filePath = normalize(join(PUBLIC_DIR, pathname));
  const inside = filePath === PUBLIC_DIR || filePath.startsWith(PUBLIC_DIR + sep);
  if (!inside || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(readFileSync(filePath));
});

const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Map();      // ws -> meta
const roomClients = new Map();  // roomId -> Set<ws>
const COLORS = [
  '#0f766e', '#2563eb', '#7c3aed', '#db2777', '#dc2626',
  '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#4f46e5', '#be185d', '#52525b',
];

function log(...args) {
  console.log(`[${new Date().toLocaleString('zh-CN')}]`, ...args);
}

function cleanText(raw, max) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

function pickColor(seed) {
  let hash = 0;
  for (const ch of String(seed)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

function send(ws, payload) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function onlineUidSet() {
  const set = new Set();
  for (const meta of clients.values()) if (meta.id) set.add(meta.id);
  return set;
}

function onlineUsersPayload() {
  const seen = new Set();
  const users = [];
  for (const meta of clients.values()) {
    if (meta.id && meta.name && !seen.has(meta.id)) {
      seen.add(meta.id);
      users.push({ id: meta.id, name: meta.name, color: meta.color });
    }
  }
  return users;
}

function broadcastUsers() {
  const payload = { type: 'users', users: onlineUsersPayload() };
  for (const ws of clients.keys()) send(ws, payload);
}

function userConnections(uid) {
  const list = [];
  for (const [ws, meta] of clients) if (meta.id === uid) list.push(ws);
  return list;
}

function anyViewingDm(uid, peerUid) {
  for (const meta of clients.values()) {
    if (meta.id === uid && meta.dmPeer === peerUid) return true;
  }
  return false;
}

function clientCount(roomId) {
  const set = roomClients.get(roomId);
  if (!set) return 0;
  const ids = new Set();
  for (const ws of set) {
    const meta = clients.get(ws);
    if (meta?.id) ids.add(meta.id);
  }
  return ids.size;
}

function roomsPayload() {
  return store.listRooms().map((room) => {
    const last = store.lastMessage(room.id);
    return {
      id: room.id,
      name: room.name,
      count: clientCount(room.id),
      last: last ? { text: last.text, time: last.time, user: last.user?.name || '' } : null,
    };
  });
}

function dmsPayload(uid) {
  return store.listConversations(uid, onlineUidSet());
}

function usersIn(roomId) {
  const set = roomClients.get(roomId);
  const seen = new Set();
  const users = [];
  if (set) {
    for (const ws of set) {
      const meta = clients.get(ws);
      if (meta && meta.id && meta.name && !seen.has(meta.id)) {
        seen.add(meta.id);
        users.push({ id: meta.id, name: meta.name, color: meta.color });
      }
    }
  }
  return users;
}

function broadcast(roomId, payload, except) {
  const set = roomClients.get(roomId);
  if (!set) return;
  for (const ws of set) {
    if (ws !== except) send(ws, payload);
  }
}

function broadcastRooms() {
  const payload = { type: 'rooms', rooms: roomsPayload() };
  for (const ws of clients.keys()) send(ws, payload);
}

let roomsBroadcastTimer = null;
function scheduleRoomsBroadcast() {
  if (roomsBroadcastTimer) return;
  roomsBroadcastTimer = setTimeout(() => {
    roomsBroadcastTimer = null;
    broadcastRooms();
  }, 700);
}

function systemMessage(roomId, text, except) {
  broadcast(roomId, { type: 'system', room: roomId, text, time: Date.now() }, except);
}

function presenceUpdate(roomId) {
  broadcast(roomId, { type: 'presence', room: roomId, users: usersIn(roomId) });
}

function sameUidInRoom(roomId, uid, exceptWs) {
  const set = roomClients.get(roomId);
  if (!set) return false;
  for (const ws of set) {
    if (ws !== exceptWs && clients.get(ws)?.id === uid) return true;
  }
  return false;
}

function leaveRoom(ws, meta, reason) {
  if (!meta.roomId) return;
  const roomId = meta.roomId;
  meta.roomId = null;
  const set = roomClients.get(roomId);
  if (set) {
    set.delete(ws);
    if (set.size === 0) roomClients.delete(roomId);
  }
  if (meta.id && meta.name && !sameUidInRoom(roomId, meta.id, ws)) {
    systemMessage(roomId, `${meta.name} ${reason}`, ws);
    presenceUpdate(roomId);
    broadcastRooms();
  }
}

function pushDmsTo(uid) {
  for (const ws of userConnections(uid)) send(ws, { type: 'dms', dms: dmsPayload(uid) });
}

function pushDmsForPeersOf(uid) {
  const touched = new Set();
  for (const [ownerUid, perUser] of Object.entries(store.conversations)) {
    if (ownerUid !== uid && perUser[uid]) touched.add(ownerUid);
  }
  for (const [ws, meta] of clients) {
    if (meta.id && touched.has(meta.id)) send(ws, { type: 'dms', dms: dmsPayload(meta.id) });
  }
}

function floodCheck(meta, ws) {
  const t = Date.now();
  meta.stamps = meta.stamps.filter((s) => t - s < FLOOD_WINDOW);
  if (meta.stamps.length >= FLOOD_LIMIT) {
    send(ws, { type: 'error', text: '发送太快了，请稍等几秒' });
    return false;
  }
  meta.stamps.push(t);
  return true;
}

/* ---------- 协议处理 ---------- */

function handleHello(ws, meta, msg) {
  const name = cleanText(msg.name, MAX_NAME);
  if (!name) return send(ws, { type: 'error', text: '昵称不能为空' });
  let id = cleanText(msg.id, 64);
  if (!UID_RE.test(id)) id = `u_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
  meta.id = id;
  meta.name = name;
  meta.color = COLORS.includes(msg.color) ? msg.color : pickColor(name);
  store.upsertUser(id, name, meta.color);
  send(ws, {
    type: 'welcome',
    you: { id, name: meta.name, color: meta.color },
    rooms: roomsPayload(),
    dms: dmsPayload(id),
    users: onlineUsersPayload(),
  });
  broadcastUsers();
  pushDmsForPeersOf(id);
}

function handleJoin(ws, meta, msg) {
  if (!meta.id) return send(ws, { type: 'error', text: '请先设置昵称' });
  const room = store.getRoom(cleanText(msg.room, 40));
  if (!room) return send(ws, { type: 'error', text: '房间不存在，请刷新房间列表' });
  if (meta.roomId === room.id) {
    send(ws, {
      type: 'joined',
      room: { id: room.id, name: room.name },
      history: store.history(room.id, 50),
      users: usersIn(room.id),
    });
    return;
  }
  meta.dmPeer = null;
  leaveRoom(ws, meta, '离开了聊天室');
  meta.roomId = room.id;
  if (!roomClients.has(room.id)) roomClients.set(room.id, new Set());
  const firstIn = !sameUidInRoom(room.id, meta.id, ws);
  roomClients.get(room.id).add(ws);
  send(ws, {
    type: 'joined',
    room: { id: room.id, name: room.name },
    history: store.history(room.id, 50),
    users: usersIn(room.id),
  });
  if (firstIn) systemMessage(room.id, `${meta.name} 加入了聊天室`, ws);
  presenceUpdate(room.id);
  broadcastRooms();
  log(`${meta.name} 加入房间「${room.name}」`);
}

function handleMessage(ws, meta, msg) {
  if (!meta.id) return send(ws, { type: 'error', text: '请先设置昵称' });
  if (!meta.roomId) return send(ws, { type: 'error', text: '请先加入房间' });
  const text = cleanText(msg.text, MAX_TEXT);
  if (!text) return send(ws, { type: 'error', text: '消息不能为空' });
  if (!floodCheck(meta, ws)) return;
  const stored = store.addMessage(meta.roomId, {
    room: meta.roomId,
    type: 'message',
    user: { id: meta.id, name: meta.name, color: meta.color },
    text,
    time: Date.now(),
  });
  broadcast(meta.roomId, { type: 'message', message: stored });
  scheduleRoomsBroadcast();
}

function handleCreateRoom(ws, meta, msg) {
  if (!meta.id) return send(ws, { type: 'error', text: '请先设置昵称' });
  const room = store.createRoom(msg.name);
  if (!room) return send(ws, { type: 'error', text: '房间名不能为空' });
  send(ws, { type: 'roomCreated', room: { id: room.id, name: room.name } });
  broadcastRooms();
  log(`${meta.name} 创建了房间「${room.name}」`);
}

function handleDmStart(ws, meta, msg) {
  if (!meta.id) return send(ws, { type: 'error', text: '请先设置昵称' });
  const target = cleanText(msg.to, 64);
  if (!UID_RE.test(target)) return send(ws, { type: 'error', text: '对方信息无效' });
  if (target === meta.id) return send(ws, { type: 'error', text: '不能和自己私聊' });
  const peer = store.getUser(target);
  if (!peer) return send(ws, { type: 'error', text: '对方还没有登录过聊天龟' });
  meta.dmPeer = target;
  store.markDmRead(meta.id, target);
  send(ws, {
    type: 'dmStarted',
    peer: { ...peer, online: onlineUidSet().has(target) },
    history: store.dmHistory(meta.id, target, 50),
  });
  pushDmsTo(meta.id);
}

function handleDmMessage(ws, meta, msg) {
  if (!meta.id) return send(ws, { type: 'error', text: '请先设置昵称' });
  if (!meta.dmPeer) return send(ws, { type: 'error', text: '请先打开私聊' });
  const text = cleanText(msg.text, MAX_TEXT);
  if (!text) return send(ws, { type: 'error', text: '消息不能为空' });
  if (!floodCheck(meta, ws)) return;
  const peerUid = meta.dmPeer;
  const stored = store.addDmMessage(meta.id, peerUid, {
    type: 'dm',
    user: { id: meta.id, name: meta.name, color: meta.color },
    text,
    time: Date.now(),
  });
  const payload = { type: 'dmMessage', message: stored };
  const delivered = new Set();
  for (const [conn, connMeta] of clients) {
    if ((connMeta.id === meta.id || connMeta.id === peerUid) && !delivered.has(conn)) {
      delivered.add(conn);
      send(conn, payload);
    }
  }
  if (!anyViewingDm(peerUid, meta.id)) store.incrementUnread(peerUid, meta.id);
  pushDmsTo(meta.id);
  pushDmsTo(peerUid);
}

function handleDmTyping(ws, meta, msg) {
  if (!meta.id || !meta.dmPeer) return;
  const payload = { type: 'dmTyping', user: { id: meta.id, name: meta.name, color: meta.color }, on: !!msg.on };
  for (const conn of userConnections(meta.dmPeer)) {
    if (conn !== ws) send(conn, payload);
  }
}

function handleDmClose(ws, meta) {
  if (meta.dmPeer) {
    meta.dmPeer = null;
    pushDmsTo(meta.id);
  }
}

function handleLeave(ws, meta) {
  leaveRoom(ws, meta, '离开了聊天室');
}

function handleTyping(ws, meta, msg) {
  if (!meta.roomId) return;
  broadcast(meta.roomId, { type: 'typing', user: { id: meta.id, name: meta.name, color: meta.color }, on: !!msg.on }, ws);
}

wss.on('connection', (ws) => {
  const meta = { id: null, name: null, color: null, roomId: null, dmPeer: null, stamps: [] };
  clients.set(ws, meta);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  log(`新连接，当前在线 ${clients.size} 人`);

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send(ws, { type: 'error', text: '消息格式错误' });
    }
    if (!msg || typeof msg.type !== 'string') return;
    switch (msg.type) {
      case 'hello': return handleHello(ws, meta, msg);
      case 'join': return handleJoin(ws, meta, msg);
      case 'message': return handleMessage(ws, meta, msg);
      case 'typing': return handleTyping(ws, meta, msg);
      case 'createRoom': return handleCreateRoom(ws, meta, msg);
      case 'leave': return handleLeave(ws, meta);
      case 'dmStart': return handleDmStart(ws, meta, msg);
      case 'dmMessage': return handleDmMessage(ws, meta, msg);
      case 'dmTyping': return handleDmTyping(ws, meta, msg);
      case 'dmClose': return handleDmClose(ws, meta);
      case 'ping': return send(ws, { type: 'pong' });
    }
  });

  ws.on('close', () => {
    leaveRoom(ws, meta, '离开了聊天室');
    clients.delete(ws);
    broadcastUsers();
    log(`连接断开，当前在线 ${clients.size} 人`);
  });

  ws.on('error', () => {});
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
heartbeat.unref?.();
wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, HOST, () => {
  log(`聊天龟已启动：http://localhost:${PORT}`);
});

function shutdown() {
  log('正在保存数据并关闭…');
  store.save();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref?.();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
