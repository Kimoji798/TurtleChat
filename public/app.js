'use strict';

/* 聊天龟 —— 前端逻辑 */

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
  me: null,
  room: null,
  rooms: [],
  users: [],
  pendingRoom: null,
  typing: new Map(),
  lastMsg: null,
  lastDay: null,
  reconnects: 0,
  reconnectTimer: null,
  manualClose: false,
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

function showView(name) {
  els.viewLogin.hidden = name !== 'login';
  els.viewRooms.hidden = name !== 'rooms';
  els.viewChat.hidden = name !== 'chat';
}

/* ---------- 连接 ---------- */

function connect() {
  clearTimeout(state.reconnectTimer);
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
  setConn('connecting');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  state.ws = ws;

  ws.addEventListener('open', () => {
    sendWs({ type: 'hello', name: state.me.name, color: state.me.color });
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
      els.meLine.textContent = `你好，${state.me.name}`;
      renderRooms(payload.rooms);
      if (state.pendingRoom) {
        const roomId = state.pendingRoom;
        state.pendingRoom = null;
        joinRoom(roomId);
      }
      break;
    }
    case 'rooms':
      renderRooms(payload.rooms);
      break;
    case 'joined': {
      state.room = payload.room;
      els.roomTitle.textContent = payload.room.name;
      showView('chat');
      renderUsers(payload.users);
      renderHistory(payload.history);
      els.messageInput.focus();
      break;
    }
    case 'message': {
      const msg = payload.message;
      if (!state.room || msg.room !== state.room.id) break;
      appendMessage(msg);
      if (document.hidden) notifyMessage(msg);
      break;
    }
    case 'system': {
      if (!state.room || payload.room !== state.room.id) break;
      appendSystem(payload.text);
      break;
    }
    case 'presence':
      if (state.room && payload.room === state.room.id) renderUsers(payload.users);
      break;
    case 'typing':
      if (state.room && state.me && payload.user.name !== state.me.name) showTyping(payload.user, payload.on);
      break;
    case 'roomCreated':
      joinRoom(payload.room.id);
      break;
    case 'error':
      if (payload.text === '房间不存在，请刷新房间列表') {
        state.pendingRoom = null;
        state.room = null;
        showView('rooms');
      }
      toast(payload.text);
      break;
  }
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

els.loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = els.nickname.value.trim();
  if (!name) return toast('请先填写昵称');
  state.me = { name, color: COLORS[state.colorIdx] };
  localStorage.setItem('tc.name', name);
  localStorage.setItem('tc.color', String(state.colorIdx));
  els.meLine.textContent = `你好，${name}`;
  state.manualClose = false;
  showView('rooms');
  connect();
});

els.btnLogout.addEventListener('click', () => {
  state.manualClose = true;
  if (state.ws) state.ws.close();
  state.ws = null;
  state.welcomed = false;
  state.room = null;
  state.pendingRoom = null;
  state.users = [];
  localStorage.removeItem('tc.name');
  localStorage.removeItem('tc.room');
  els.nickname.value = '';
  showView('login');
  els.nickname.focus();
});

/* ---------- 房间 ---------- */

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
    card.className = 'room-card' + (state.room && state.room.id === room.id ? ' current' : '');
    const name = document.createElement('span');
    name.className = 'room-name';
    name.textContent = room.name;
    const meta = document.createElement('span');
    meta.className = 'room-meta';
    meta.textContent = room.id === '大厅' ? '公共聊天室' : '聊天室';
    const count = document.createElement('span');
    count.className = 'room-count';
    count.textContent = `${room.count} 人在线`;
    card.append(name, meta, count);
    card.addEventListener('click', () => joinRoom(room.id));
    els.roomList.appendChild(card);
  });
}

function joinRoom(roomId) {
  if (!state.welcomed) {
    state.pendingRoom = roomId;
    connect();
    return;
  }
  if (sendWs({ type: 'join', room: roomId })) {
    localStorage.setItem('tc.room', roomId);
  }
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
  if (state.room) {
    sendWs({ type: 'leave' });
    state.room = null;
    localStorage.removeItem('tc.room');
  }
  showView('rooms');
  renderRooms(state.rooms);
});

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
  const own = state.me && msg.user.name === state.me.name;
  const cont =
    !own &&
    state.lastMsg &&
    state.lastMsg.user.name === msg.user.name &&
    msg.time - state.lastMsg.time < 120000 &&
    dayKey(msg.time) === dayKey(state.lastMsg.time);

  maybeDayDivider(msg.time);

  const wrap = document.createElement('div');
  wrap.className = 'msg' + (own ? ' own' : '') + (cont ? ' cont' : '');

  if (!cont) {
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.style.background = msg.user.color;
    avatar.textContent = firstChar(msg.user.name);
    wrap.appendChild(avatar);
  }

  const main = document.createElement('div');
  main.className = 'msg-main';
  if (!cont) {
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const name = document.createElement('span');
    name.textContent = msg.user.name;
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
  if (!text || !state.room) return;
  if (!sendWs({ type: 'message', text })) {
    return toast('连接已断开，正在重连…');
  }
  els.messageInput.value = '';
  sendTypingOff();
  els.messageInput.focus();
});

let lastTypingAt = 0;
let typingOffTimer = null;

function sendTypingOff() {
  clearTimeout(typingOffTimer);
  typingOffTimer = null;
  if (state.room) sendWs({ type: 'typing', on: false });
}

els.messageInput.addEventListener('input', () => {
  const now = Date.now();
  if (state.room && now - lastTypingAt > 1500) {
    sendWs({ type: 'typing', on: true });
    lastTypingAt = now;
  }
  clearTimeout(typingOffTimer);
  typingOffTimer = setTimeout(sendTypingOff, 2500);
});

function showTyping(user, on) {
  clearTimeout(state.typing.get(user.name));
  if (on) {
    state.typing.set(user.name, setTimeout(() => showTyping(user, false), 3500));
  } else {
    state.typing.delete(user.name);
  }
  const names = [...state.typing.keys()];
  if (names.length === 0) {
    els.typingIndicator.hidden = true;
    els.typingIndicator.textContent = '';
    return;
  }
  els.typingIndicator.hidden = false;
  const span = document.createElement('span');
  span.className = 'typing-dots';
  const label = names.length > 2 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 人` : names.join('、');
  els.typingIndicator.textContent = '';
  els.typingIndicator.append(`${label} 正在输入`, span);
}

/* ---------- 在线成员 ---------- */

function renderUsers(users) {
  state.users = users || [];
  els.roomSub.textContent = `${state.users.length} 人在线`;
  els.usersList.textContent = '';
  state.users.forEach((user) => {
    const li = document.createElement('li');
    li.className = 'user-item';
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.style.background = user.color;
    avatar.textContent = firstChar(user.name);
    const name = document.createElement('span');
    name.className = 'user-name';
    name.textContent = user.name;
    li.append(avatar, name);
    if (state.me && user.name === state.me.name) {
      const badge = document.createElement('span');
      badge.className = 'user-badge';
      badge.textContent = '我';
      li.appendChild(badge);
    }
    els.usersList.appendChild(li);
  });
}

/* ---------- 成员面板 ---------- */

const isMobile = () => matchMedia('(max-width: 899px)').matches;

els.btnUsers.addEventListener('click', () => {
  if (isMobile()) {
    els.usersPanel.classList.toggle('open');
    els.overlay.hidden = !els.usersPanel.classList.contains('open');
  } else {
    els.usersPanel.hidden = !els.usersPanel.hidden;
  }
});

els.overlay.addEventListener('click', () => {
  els.usersPanel.classList.remove('open');
  els.overlay.hidden = true;
});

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

function notifyMessage(msg) {
  if (!state.notify || !state.room) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const notification = new Notification(`聊天龟 · ${state.room.name}`, {
    body: `${msg.user.name}：${msg.text}`,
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

/* ---------- 心跳 ---------- */

setInterval(() => {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) sendWs({ type: 'ping' });
}, 20000);

/* ---------- Service Worker ---------- */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

/* ---------- 启动 ---------- */

renderAvatarPicker();
updateBell();

if (state.savedName) {
  state.me = { name: state.savedName, color: COLORS[state.colorIdx] };
  els.nickname.value = state.savedName;
  els.meLine.textContent = `你好，${state.me.name}`;
  showView('rooms');
  connect();
  const lastRoom = localStorage.getItem('tc.room');
  if (lastRoom) state.pendingRoom = lastRoom;
} else {
  showView('login');
  els.nickname.focus();
}

