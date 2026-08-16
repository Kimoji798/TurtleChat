'use strict';

/* 聊天龟 —— 前端逻辑（聊天室 + 私聊） */

const COLORS = [
  '#0f766e', '#2563eb', '#7c3aed', '#db2777', '#dc2626',
  '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#4f46e5', '#be185d', '#52525b',
];

const EMOJIS = [
  '😀', '😄', '😂', '🤣', '😊', '😍', '🥰', '😘', '😎', '🤔', '😅', '😭',
  '😤', '👍', '👏', '🙏', '💪', '🐢', '🌊', '🍵', '🧋', '🎉', '✨', '❤️',
  '🔥', '☀️', '🌙', '🍀', '🚀', '🫧',
];

const $ = (id) => document.getElementById(id);

const els = {
  viewLogin: $('view-login'),
  viewRooms: $('view-rooms'),
  viewChat: $('view-chat'),
  connBanner: $('conn-banner'),
  toast: $('toast'),
  overlay: $('overlay'),
  loginForm: $('login-form'),
  nickname: $('nickname'),
  avatarPicker: $('avatar-picker'),
  meLine: $('me-line'),
  roomList: $('room-list'),
  dmList: $('dm-list'),
  userList: $('user-list'),
  createForm: $('create-room-form'),
  newRoomName: $('new-room-name'),
  btnLogout: $('btn-logout'),
  btnInstall: $('btn-install'),
  btnBack: $('btn-back'),
  roomTitle: $('room-title'),
  roomSub: $('room-sub'),
  messages: $('messages'),
  typingIndicator: $('typing-indicator'),
  messageForm: $('message-form'),
  messageInput: $('message-input'),
  btnEmoji: $('btn-emoji'),
  emojiBar: $('emoji-bar'),
  usersPanel: $('users-panel'),
  usersList: $('users-list'),
  btnUsers: $('btn-users'),
  btnBell: $('btn-bell'),
  btnScrollBottom: $('btn-scroll-bottom'),
};

const state = {
  ws: null,
  welcomed: false,
  me: null,          // {id, name, color}
  mode: null,        // 'room' | 'dm' | null（首页）
  room: null,        // 当前所在 / 最近加入的房间
  dmPeer: null,      // {id, name, color, online}
  rooms: [],
  dms: [],
  users: [],
  roomUsers: [],
  pendingRoom: null,
  typing: new Map(),
  lastMsg: null,
  lastDay: null,
  reconnects: 0,
  reconnectTimer: null,
  manualClose: false,
  uid: localStorage.getItem('tc.uid') || '',
  notify: localStorage.getItem('tc.notify') === '1',
  savedName: localStorage.getItem('tc.name') || '',
  colorIdx: Math.min(Number(localStorage.getItem('tc.color')) || 0, COLORS.length - 1),
  unread: 0,
  deferredPrompt: null,
};

/* ---------- 小工具 ---------- */

function toast(text, ms = 2500) {
  els.toast.textContent = text;
  els.toast.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { els.toast.hidden = true; }, ms);
}

function sendWs(payload) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

function setConn(mode) {
  const banner = els.connBanner;
  if (mode === 'connecting') {
    banner.textContent = '正在连接服务器…';
    banner.className = 'conn-banner';
    banner.hidden = false;
  } else if (mode === 'offline') {
    banner.textContent = '连接已断开，正在自动重连…';
    banner.className = 'conn-banner';
    banner.hidden = false;
  } else if (mode === 'online') {
    banner.textContent = '已连接';
    banner.className = 'conn-banner online';
    banner.hidden = false;
    setTimeout(() => {
      if (state.ws && state.ws.readyState === WebSocket.OPEN) banner.hidden = true;
    }, 1500);
  }
}

function fmtTime(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function dayLabel(ts) {
  const now = new Date();
  const today = dayKey(now.getTime());
  const yesterday = dayKey(now.getTime() - 86400000);
  const key = dayKey(ts);
  if (key === today) return '今天';
  if (key === yesterday) return '昨天';
  const d = new Date(ts);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function firstChar(name) {
  return [...String(name || '?')][0] || '?';
}

function sameUser(a, b) {
  if (!a || !b) return false;
  if (a.id && b.id) return a.id === b.id;
  return a.name === b.name;
}

function showView(name) {
  els.viewLogin.hidden = name !== 'login';
  els.viewRooms.hidden = name !== 'rooms';
  els.viewChat.hidden = name !== 'chat';
}

function updateMeLine() {
  if (state.me) els.meLine.textContent = `你好，${state.me.name}`;
}

function ensureUid() {
  if (!state.uid) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
    const rand = new Uint32Array(24);
    crypto.getRandomValues(rand);
    let id = 'u_';
    for (let i = 0; i < 24; i += 1) id += chars[rand[i] % chars.length];
    state.uid = id;
    localStorage.setItem('tc.uid', id);
  }
  return state.uid;
}

/* ---------- 连接 ---------- */

function connect() {
  clearTimeout(state.reconnectTimer);
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
  if (!state.me) return;
  setConn('connecting');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  state.ws = ws;

  ws.addEventListener('open', () => {
    sendWs({ type: 'hello', name: state.me.name, color: state.me.color, id: ensureUid() });
  });

  ws.addEventListener('message', (event) => {
    let payload;
    try { payload = JSON.parse(event.data); } catch { return; }
    handle(payload);
  });

  ws.addEventListener('close', () => {
    state.welcomed = false;
    if (state.manualClose) return;
    setConn('offline');
    const delay = Math.min(15000, 1000 * 2 ** state.reconnects);
    state.reconnects += 1;
    state.reconnectTimer = setTimeout(connect, delay);
  });

  ws.addEventListener('error', () => {});
}

function handle(payload) {
  switch (payload.type) {
    case 'welcome': {
      state.welcomed = true;
      state.reconnects = 0;
      setConn('online');
      state.me = payload.you;
      updateMeLine();
      renderRooms(payload.rooms);
      renderDms(payload.dms);
      renderOnlineUsers(payload.users);
      const target = state.pendingRoom || state.room?.id || localStorage.getItem('tc.room') || null;
      state.pendingRoom = null;
      if (target) sendWs({ type: 'join', room: target });
      if (state.mode === 'dm' && state.dmPeer) sendWs({ type: 'dmStart', to: state.dmPeer.id });
      break;
    }
    case 'rooms':
      renderRooms(payload.rooms);
      break;
    case 'joined': {
      state.pendingRoom = null;
      state.mode = 'room';
      state.dmPeer = null;
      state.room = payload.room;
      localStorage.setItem('tc.room', payload.room.id);
      els.roomTitle.textContent = payload.room.name;
      els.btnUsers.hidden = false;
      els.messageInput.placeholder = '说点什么…';
      renderRoomUsers(payload.users);
      renderHistory(payload.history);
      showView('chat');
      els.messageInput.focus();
      break;
    }
    case 'message': {
      const msg = payload.message;
      if (state.mode === 'room' && state.room && msg.room === state.room.id) {
        appendMessage(msg);
      }
      if (document.hidden) {
        notifyMessage(`聊天龟 · ${state.room?.name || '聊天室'}`, `${msg.user?.name || ''}：${msg.text}`);
      }
      break;
    }
    case 'system': {
      if (state.mode === 'room' && state.room && payload.room === state.room.id) appendSystem(payload.text);
      break;
    }
    case 'presence': {
      if (state.mode === 'room' && state.room && payload.room === state.room.id) renderRoomUsers(payload.users);
      break;
    }
    case 'typing': {
      if (state.mode === 'room' && state.me && !sameUser(payload.user, state.me)) showTyping(payload.user, payload.on);
      break;
    }
    case 'roomCreated':
      joinRoom(payload.room.id);
      break;
    case 'dmStarted': {
      state.mode = 'dm';
      state.dmPeer = payload.peer;
      state.pendingRoom = null;
      els.roomTitle.textContent = payload.peer.name;
      els.roomSub.textContent = payload.peer.online ? '在线' : '离线';
      els.btnUsers.hidden = true;
      els.messageInput.placeholder = `私聊 ${payload.peer.name}…`;
      renderHistory(payload.history);
      showView('chat');
      els.messageInput.focus();
      break;
    }
    case 'dmMessage': {
      const msg = payload.message;
      const viewing =
        state.mode === 'dm' && state.dmPeer && state.me &&
        (sameUser(msg.user, state.dmPeer) || sameUser(msg.user, state.me));
      if (viewing) {
        appendMessage(msg);
      } else if (document.hidden) {
        notifyMessage('聊天龟 · 私聊', `${msg.user?.name || ''}：${msg.text}`);
      }
      break;
    }
    case 'dms':
      renderDms(payload.dms);
      break;
    case 'dmTyping': {
      if (state.mode === 'dm' && state.dmPeer && payload.user && payload.user.id === state.dmPeer.id) {
        showTyping(payload.user, payload.on);
      }
      break;
    }
    case 'users':
      renderOnlineUsers(payload.users);
      break;
    case 'error':
      handleError(payload.text);
      break;
  }
}

function handleError(text) {
  if (text === '房间不存在，请刷新房间列表') {
    state.pendingRoom = null;
    localStorage.removeItem('tc.room');
    if (state.mode === 'room') {
      state.mode = null;
      state.room = null;
      showView('rooms');
      renderRooms(state.rooms);
    }
  }
  toast(text);
}

/* ---------- 登录 ---------- */

function renderAvatarPicker() {
  els.avatarPicker.textContent = '';
  COLORS.forEach((color, index) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'avatar-dot' + (index === state.colorIdx ? ' selected' : '');
    dot.style.background = color;
    dot.setAttribute('aria-label', `颜色 ${index + 1}`);
    dot.addEventListener('click', () => {
      state.colorIdx = index;
      els.avatarPicker.querySelectorAll('.avatar-dot').forEach((el, i) => {
        el.classList.toggle('selected', i === index);
      });
    });
    els.avatarPicker.appendChild(dot);
  });
}

function enterApp(name, color) {
  state.me = { name, color };
  localStorage.setItem('tc.name', name);
  localStorage.setItem('tc.color', String(state.colorIdx));
  state.manualClose = false;
  updateMeLine();
  showView('rooms');
  connect();
}

els.loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = els.nickname.value.trim();
  if (!name) return toast('请先填写昵称');
  enterApp(name, COLORS[state.colorIdx]);
});

els.btnLogout.addEventListener('click', () => {
  state.manualClose = true;
  if (state.ws) {
    try { state.ws.close(); } catch {}
  }
  state.ws = null;
  state.welcomed = false;
  state.mode = null;
  state.room = null;
  state.dmPeer = null;
  state.pendingRoom = null;
  state.roomUsers = [];
  state.dms = [];
  localStorage.removeItem('tc.name');
  localStorage.removeItem('tc.room');
  els.nickname.value = '';
  showView('login');
  els.nickname.focus();
});

/* ---------- 聊天室 ---------- */

function renderRooms(rooms) {
  state.rooms = rooms || [];
  els.roomList.textContent = '';
  if (state.rooms.length === 0) {
    const hint = document.createElement('p');
    hint.className = 'empty-hint';
    hint.textContent = '还没有聊天室，来创建第一个吧 🐢';
    els.roomList.appendChild(hint);
    return;
  }
  state.rooms.forEach((room) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'room-card' + (state.mode === 'room' && state.room && state.room.id === room.id ? ' current' : '');
    const main = document.createElement('span');
    main.className = 'room-main';
    const name = document.createElement('span');
    name.className = 'room-name';
    name.textContent = room.name;
    main.appendChild(name);
    const last = document.createElement('span');
    last.className = 'room-last';
    last.textContent = room.last
      ? `${room.last.user || ''}：${room.last.text}`
      : '还没有消息，来打个招呼吧';
    main.appendChild(last);
    const count = document.createElement('span');
    count.className = 'room-count';
    count.textContent = `${room.count} 人在线`;
    card.append(main, count);
    card.addEventListener('click', () => joinRoom(room.id));
    els.roomList.appendChild(card);
  });
}

function joinRoom(roomId) {
  if (!state.me) return;
  if (state.mode === 'room' && state.room && state.room.id === roomId) return;
  if (!state.welcomed) {
    state.pendingRoom = roomId;
    connect();
    return;
  }
  sendWs({ type: 'join', room: roomId });
}

els.createForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = els.newRoomName.value.trim();
  if (!name) return toast('请输入房间名');
  if (!state.welcomed) return toast('尚未连接服务器，请稍候');
  sendWs({ type: 'createRoom', name });
  els.newRoomName.value = '';
});

els.btnBack.addEventListener('click', () => {
  if (state.mode === 'dm') {
    sendWs({ type: 'dmClose' });
    state.mode = null;
    state.dmPeer = null;
    showView('rooms');
    renderDms(state.dms);
    return;
  }
  if (state.mode === 'room') {
    sendWs({ type: 'leave' });
    state.mode = null;
    state.room = null;
    localStorage.removeItem('tc.room');
    showView('rooms');
    renderRooms(state.rooms);
  }
});

/* ---------- 私聊 ---------- */

function startDm(uid) {
  if (!state.me) return;
  if (!state.welcomed) return toast('正在连接服务器，请稍候再试');
  sendWs({ type: 'dmStart', to: uid });
}

function renderDms(dms) {
  state.dms = dms || [];
  els.dmList.textContent = '';
  if (state.dms.length === 0) {
    const hint = document.createElement('p');
    hint.className = 'empty-hint';
    hint.textContent = '还没有私聊，去下面的在线用户里点一个人聊聊吧 🐢';
    els.dmList.appendChild(hint);
    return;
  }
  state.dms.forEach((conv) => {
    const peer = conv.peer;
    const card = document.createElement('button');
    card.type = 'button';
    card.className =
      'dm-card' +
      (state.mode === 'dm' && state.dmPeer && state.dmPeer.id === peer.id ? ' current' : '') +
      (conv.unread > 0 ? ' has-unread' : '');
    const wrap = document.createElement('span');
    wrap.className = 'dm-avatar-wrap';
    const avatar = document.createElement('span');
    avatar.className = 'dm-avatar';
    avatar.style.background = peer.color || '#52525b';
    avatar.textContent = firstChar(peer.name);
    const dot = document.createElement('i');
    dot.className = 'online-dot' + (peer.online ? ' on' : '');
    wrap.append(avatar, dot);
    const main = document.createElement('span');
    main.className = 'dm-main';
    const name = document.createElement('span');
    name.className = 'dm-name';
    name.textContent = peer.name;
    main.appendChild(name);
    const last = document.createElement('span');
    last.className = 'dm-last';
    if (conv.last) {
      const mine = state.me && sameUser(conv.last.user, state.me);
      last.textContent = `${mine ? '我' : conv.last.user?.name || '对方'}：${conv.last.text}`;
    } else {
      last.textContent = '开始私聊吧';
    }
    main.appendChild(last);
    card.append(wrap, main);
    if (conv.unread > 0) {
      const badge = document.createElement('span');
      badge.className = 'unread-badge';
      badge.textContent = conv.unread > 99 ? '99+' : String(conv.unread);
      card.appendChild(badge);
    }
    card.addEventListener('click', () => startDm(peer.id));
    els.dmList.appendChild(card);
  });
}

function renderOnlineUsers(users) {
  state.users = users || [];
  els.userList.textContent = '';
  if (state.users.length === 0) {
    const hint = document.createElement('p');
    hint.className = 'empty-hint';
    hint.textContent = '暂时没有人在线，把链接分享给朋友一起聊吧 🐢';
    els.userList.appendChild(hint);
    return;
  }
  state.users.forEach((user) => {
    const item = document.createElement('button');
    item.type = 'button';
    const self = state.me && user.id === state.me.id;
    item.className = 'user-item' + (self ? ' self' : '');
    const avatar = document.createElement('span');
    avatar.className = 'msg-avatar';
    avatar.style.background = user.color || '#52525b';
    avatar.textContent = firstChar(user.name);
    const name = document.createElement('span');
    name.className = 'user-name';
    name.textContent = user.name;
    item.append(avatar, name);
    const badge = document.createElement('span');
    badge.className = 'user-badge' + (self ? '' : ' dm');
    badge.textContent = self ? '我' : '私聊';
    item.appendChild(badge);
    if (!self) item.addEventListener('click', () => startDm(user.id));
    els.userList.appendChild(item);
  });
}

/* ---------- 消息 ---------- */

function emptyHint() {
  const hint = document.createElement('p');
  hint.className = 'empty-hint';
  hint.textContent = '还没有消息，来打个招呼吧 🐢';
  els.messages.appendChild(hint);
}

function maybeDayDivider(ts) {
  const key = dayKey(ts);
  if (state.lastDay === key) return;
  state.lastDay = key;
  const divider = document.createElement('div');
  divider.className = 'day-divider';
  divider.textContent = dayLabel(ts);
  els.messages.appendChild(divider);
}

function renderHistory(history) {
  els.messages.textContent = '';
  state.lastMsg = null;
  state.lastDay = null;
  state.unread = 0;
  els.btnScrollBottom.hidden = true;
  if (!history || history.length === 0) {
    emptyHint();
    return;
  }
  history.forEach(appendMessage);
  scrollBottom(false);
}

function appendMessage(msg) {
  const own = sameUser(msg.user, state.me);
  const cont =
    !own &&
    state.lastMsg &&
    sameUser(state.lastMsg.user, msg.user) &&
    msg.time - state.lastMsg.time < 120000 &&
    dayKey(msg.time) === dayKey(state.lastMsg.time);

  maybeDayDivider(msg.time);

  const wrap = document.createElement('div');
  wrap.className = 'msg' + (own ? ' own' : '') + (cont ? ' cont' : '');

  if (!cont) {
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.style.background = msg.user?.color || '#52525b';
    avatar.textContent = firstChar(msg.user?.name);
    wrap.appendChild(avatar);
  }

  const main = document.createElement('div');
  main.className = 'msg-main';
  if (!cont) {
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const name = document.createElement('span');
    name.textContent = msg.user?.name || '?';
    const time = document.createElement('span');
    time.textContent = fmtTime(msg.time);
    meta.append(name, time);
    main.appendChild(meta);
  }
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = msg.text;
  main.appendChild(bubble);
  wrap.appendChild(main);
  els.messages.appendChild(wrap);
  state.lastMsg = { user: msg.user, time: msg.time };

  const hint = els.messages.querySelector('.empty-hint');
  if (hint) hint.remove();

  if (own || atBottom()) {
    scrollBottom();
  } else {
    state.unread += 1;
    els.btnScrollBottom.textContent = `↓ ${state.unread} 条新消息`;
    els.btnScrollBottom.hidden = false;
  }
}

function appendSystem(text) {
  state.lastMsg = null;
  const div = document.createElement('div');
  div.className = 'msg-system';
  div.textContent = text;
  els.messages.appendChild(div);
  if (atBottom()) scrollBottom();
}

function atBottom() {
  const el = els.messages;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}

function scrollBottom(smooth = true) {
  els.messages.scrollTo({ top: els.messages.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

els.messages.addEventListener('scroll', () => {
  if (atBottom()) {
    state.unread = 0;
    els.btnScrollBottom.hidden = true;
  }
});

els.btnScrollBottom.addEventListener('click', () => {
  state.unread = 0;
  els.btnScrollBottom.hidden = true;
  scrollBottom();
});

/* ---------- 发送 ---------- */

els.messageForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = els.messageInput.value.trim();
  if (!text) return;
  let ok = false;
  if (state.mode === 'dm') {
    ok = sendWs({ type: 'dmMessage', text });
  } else if (state.mode === 'room' && state.room) {
    ok = sendWs({ type: 'message', text });
  }
  if (!ok) return toast('连接已断开，正在重连…');
  els.messageInput.value = '';
  sendTypingOff();
  els.messageInput.focus();
});

let lastTypingAt = 0;
let typingOffTimer = null;

function sendTypingOff() {
  clearTimeout(typingOffTimer);
  typingOffTimer = null;
  if (state.mode === 'dm') sendWs({ type: 'dmTyping', on: false });
  else if (state.mode === 'room') sendWs({ type: 'typing', on: false });
}

els.messageInput.addEventListener('input', () => {
  const now = Date.now();
  if ((state.mode === 'dm' || state.mode === 'room') && now - lastTypingAt > 1500) {
    sendWs({ type: state.mode === 'dm' ? 'dmTyping' : 'typing', on: true });
    lastTypingAt = now;
  }
  clearTimeout(typingOffTimer);
  typingOffTimer = setTimeout(sendTypingOff, 2500);
});

function showTyping(user, on) {
  const key = user.id || user.name;
  const entry = state.typing.get(key);
  if (entry) clearTimeout(entry.timer);
  if (on) {
    state.typing.set(key, { name: user.name, timer: setTimeout(() => showTyping(user, false), 3500) });
  } else {
    state.typing.delete(key);
  }
  const entries = [...state.typing.values()];
  if (entries.length === 0) {
    els.typingIndicator.hidden = true;
    els.typingIndicator.textContent = '';
    return;
  }
  els.typingIndicator.hidden = false;
  const span = document.createElement('span');
  span.className = 'typing-dots';
  const names = entries.map((e) => e.name);
  const text = names.length > 2 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 人` : names.join('、');
  els.typingIndicator.textContent = '';
  els.typingIndicator.append(`${text} 正在输入`, span);
}

/* ---------- 在线成员面板 ---------- */

function renderRoomUsers(users) {
  state.roomUsers = users || [];
  els.roomSub.textContent = `${state.roomUsers.length} 人在线`;
  els.usersList.textContent = '';
  state.roomUsers.forEach((user) => {
    const li = document.createElement('li');
    const self = state.me && user.id === state.me.id;
    li.className = 'user-item' + (self ? '' : ' clickable');
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.style.background = user.color || '#52525b';
    avatar.textContent = firstChar(user.name);
    const name = document.createElement('span');
    name.className = 'user-name';
    name.textContent = user.name;
    li.append(avatar, name);
    const badge = document.createElement('span');
    badge.className = 'user-badge' + (self ? '' : ' dm');
    badge.textContent = self ? '我' : '私聊';
    li.appendChild(badge);
    if (!self) {
      li.addEventListener('click', () => {
        closeUsersPanel();
        startDm(user.id);
      });
    }
    els.usersList.appendChild(li);
  });
}

const isMobile = () => matchMedia('(max-width: 899px)').matches;

function closeUsersPanel() {
  els.usersPanel.classList.remove('open');
  els.overlay.hidden = true;
  if (!isMobile()) els.usersPanel.hidden = true;
}

els.btnUsers.addEventListener('click', () => {
  if (isMobile()) {
    els.usersPanel.classList.toggle('open');
    els.overlay.hidden = !els.usersPanel.classList.contains('open');
  } else {
    els.usersPanel.hidden = !els.usersPanel.hidden;
  }
});

els.overlay.addEventListener('click', closeUsersPanel);

matchMedia('(max-width: 899px)').addEventListener('change', (event) => {
  if (!event.matches) {
    els.usersPanel.classList.remove('open');
    els.overlay.hidden = true;
  }
});

/* ---------- 表情 ---------- */

els.emojiBar.textContent = '';
EMOJIS.forEach((emoji) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = emoji;
  btn.addEventListener('click', () => insertEmoji(emoji));
  els.emojiBar.appendChild(btn);
});

function insertEmoji(emoji) {
  const input = els.messageInput;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
  input.focus();
  input.setSelectionRange(start + emoji.length, start + emoji.length);
}

els.btnEmoji.addEventListener('click', () => {
  els.emojiBar.hidden = !els.emojiBar.hidden;
  if (!els.emojiBar.hidden) els.messageInput.focus();
});

/* ---------- 通知 ---------- */

function updateBell() {
  els.btnBell.classList.toggle('bell-on', state.notify);
}

function notifyMessage(title, body) {
  if (!state.notify) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const notification = new Notification(title, {
    body,
    icon: '/icons/icon-192.png',
    tag: 'turtlechat',
    silent: true,
  });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}

els.btnBell.addEventListener('click', async () => {
  if (state.notify) {
    state.notify = false;
    localStorage.setItem('tc.notify', '0');
    updateBell();
    return toast('已关闭新消息通知');
  }
  if (!('Notification' in window)) return toast('当前浏览器不支持通知');
  if (Notification.permission === 'granted') {
    state.notify = true;
    localStorage.setItem('tc.notify', '1');
    updateBell();
    return toast('已开启新消息通知 🔔');
  }
  const result = await Notification.requestPermission();
  state.notify = result === 'granted';
  localStorage.setItem('tc.notify', state.notify ? '1' : '0');
  updateBell();
  toast(state.notify ? '已开启新消息通知 🔔' : '通知未开启');
});

updateBell();

/* ---------- PWA 安装 ---------- */

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  state.deferredPrompt = event;
  els.btnInstall.hidden = false;
});

els.btnInstall.addEventListener('click', async () => {
  if (!state.deferredPrompt) return;
  state.deferredPrompt.prompt();
  await state.deferredPrompt.userChoice;
  state.deferredPrompt = null;
  els.btnInstall.hidden = true;
});

window.addEventListener('appinstalled', () => {
  toast('聊天龟已安装到主屏幕 🎉');
});

/* ---------- 启动 ---------- */

renderAvatarPicker();
if (state.savedName) {
  els.nickname.value = state.savedName;
  enterApp(state.savedName, COLORS[state.colorIdx]);
} else {
  showView('login');
  els.nickname.focus();
}
