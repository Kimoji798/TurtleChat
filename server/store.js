import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.DATA_DIR ? process.env.DATA_DIR : join(ROOT, 'data');
const DATA_FILE = join(DATA_DIR, 'chat.json');
const MAX_HISTORY = 200;
const MAX_ROOMS = 60;

function now() {
  return Date.now();
}

function sanitizeName(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 20);
}

function slugify(name) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'room';
}

function dmKey(a, b) {
  return `dm:${[a, b].sort().join(':')}`;
}

export class ChatStore {
  constructor() {
    mkdirSync(DATA_DIR, { recursive: true });
    this.rooms = [];
    this.messages = new Map();
    this.users = new Map();          // uid -> {id, name, color, lastSeen}
    this.conversations = {};         // uid -> { peerUid -> {lastAt, unread} }
    this._saveTimer = null;
    this._load();
    if (this.rooms.length === 0) {
      this.createRoom('大厅');
    }
  }

  _load() {
    try {
      const data = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
      this.rooms = Array.isArray(data.rooms) ? data.rooms : [];
      const msgs = data.messages || {};
      for (const [roomId, list] of Object.entries(msgs)) {
        this.messages.set(roomId, Array.isArray(list) ? list : []);
      }
      const users = data.users || {};
      for (const [uid, user] of Object.entries(users)) {
        if (user && typeof user === 'object') {
          this.users.set(uid, { id: uid, name: user.name, color: user.color, lastSeen: user.lastSeen || 0 });
        }
      }
      this.conversations = data.conversations && typeof data.conversations === 'object' ? data.conversations : {};
    } catch {
      this.rooms = [];
      this.messages = new Map();
      this.users = new Map();
      this.conversations = {};
    }
  }

  _scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.save(), 300);
    this._saveTimer.unref?.();
  }

  save() {
    clearTimeout(this._saveTimer);
    const payload = {
      rooms: this.rooms,
      messages: Object.fromEntries(this.messages),
      users: Object.fromEntries(this.users),
      conversations: this.conversations,
    };
    const tmp = `${DATA_FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(payload));
    renameSync(tmp, DATA_FILE);
  }

  /* ---------- 房间 ---------- */

  listRooms() {
    return this.rooms.map((room) => ({ ...room }));
  }

  getRoom(id) {
    return this.rooms.find((room) => room.id === id) || null;
  }

  createRoom(name) {
    const clean = sanitizeName(name);
    if (!clean) return null;
    const base = slugify(clean);
    let id = base;
    let n = 1;
    while (this.rooms.some((room) => room.id === id)) {
      id = `${base}-${++n}`;
    }
    const room = { id, name: clean, createdAt: now() };
    this.rooms.unshift(room);
    if (this.rooms.length > MAX_ROOMS) this.rooms.length = MAX_ROOMS;
    this._scheduleSave();
    return room;
  }

  history(roomId, limit = 50) {
    const list = this.messages.get(roomId) || [];
    return list.slice(-Math.min(limit, MAX_HISTORY));
  }

  lastMessage(roomId) {
    const list = this.messages.get(roomId) || [];
    return list[list.length - 1] || null;
  }

  addMessage(roomId, message) {
    const list = this.messages.get(roomId) || [];
    list.push({ ...message, id: randomUUID() });
    if (list.length > MAX_HISTORY) list.splice(0, list.length - MAX_HISTORY);
    this.messages.set(roomId, list);
    this._scheduleSave();
    return list[list.length - 1];
  }

  /* ---------- 用户 ---------- */

  upsertUser(id, name, color) {
    const user = this.users.get(id) || { id, lastSeen: 0 };
    user.name = name;
    user.color = color;
    user.lastSeen = now();
    this.users.set(id, user);
    this._scheduleSave();
    return { ...user };
  }

  getUser(id) {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  /* ---------- 私聊会话 ---------- */

  _conversation(uid, peerUid) {
    const perUser = this.conversations[uid] ?? (this.conversations[uid] = {});
    return perUser[peerUid] ?? (perUser[peerUid] = { lastAt: 0, unread: 0 });
  }

  dmHistory(uidA, uidB, limit = 50) {
    const list = this.messages.get(dmKey(uidA, uidB)) || [];
    return list.slice(-Math.min(limit, MAX_HISTORY));
  }

  addDmMessage(uidA, uidB, message) {
    const list = this.messages.get(dmKey(uidA, uidB)) || [];
    list.push({ ...message, id: randomUUID() });
    if (list.length > MAX_HISTORY) list.splice(0, list.length - MAX_HISTORY);
    this.messages.set(dmKey(uidA, uidB), list);
    const ts = message.time;
    for (const uid of [uidA, uidB]) {
      const peerUid = uid === uidA ? uidB : uidA;
      const conv = this._conversation(uid, peerUid);
      conv.lastAt = ts;
    }
    this._scheduleSave();
    return list[list.length - 1];
  }

  incrementUnread(uid, peerUid) {
    const conv = this._conversation(uid, peerUid);
    conv.unread = (conv.unread || 0) + 1;
    this._scheduleSave();
  }

  markDmRead(uid, peerUid) {
    const perUser = this.conversations[uid];
    if (!perUser || !perUser[peerUid]) return;
    if (perUser[peerUid].unread) {
      perUser[peerUid].unread = 0;
      this._scheduleSave();
    }
  }

  listConversations(uid, onlineUids) {
    const perUser = this.conversations[uid] || {};
    return Object.entries(perUser)
      .map(([peerUid, conv]) => {
        const peer = this.getUser(peerUid) || { id: peerUid, name: '未知用户', color: '#52525b' };
        const list = this.messages.get(dmKey(uid, peerUid)) || [];
        return {
          peer: { ...peer, online: onlineUids.has(peerUid) },
          last: list[list.length - 1] || null,
          unread: conv.unread || 0,
          lastAt: conv.lastAt || 0,
        };
      })
      .sort((a, b) => b.lastAt - a.lastAt);
  }
}