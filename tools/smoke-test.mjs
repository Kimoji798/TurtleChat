import { spawn } from 'node:child_process';
import { rmSync, existsSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const PORT = 3399;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = 'data-test';
const ALICE_UID = 'u_testalice1234567890';
const BOB_UID = 'u_testbob123456789012';

function startServer() {
  return spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR },
    stdio: 'ignore',
  });
}

async function waitServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('服务器未能启动');
}

function makeClient() {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const queue = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const index = waiters.findIndex((waiter) => waiter.matches(msg));
    if (index >= 0) {
      const [waiter] = waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(msg);
    } else {
      queue.push(msg);
    }
  });
  const matcher = (type, predicate) => (msg) =>
    msg.type === type && (!predicate || predicate(msg));
  return {
    ws,
    ready: once(ws, 'open'),
    send(payload) { ws.send(JSON.stringify(payload)); },
    next(type, predicate, timeout = 3000) {
      const index = queue.findIndex(matcher(type, predicate));
      if (index >= 0) return Promise.resolve(queue.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { matches: matcher(type, predicate), resolve, timer: null };
        waiter.timer = setTimeout(() => {
          const i = waiters.indexOf(waiter);
          if (i >= 0) waiters.splice(i, 1);
          reject(new Error(`等待消息类型 ${type} 超时`));
        }, timeout);
        waiters.push(waiter);
      });
    },
    close() { ws.close(); },
  };
}

function convOf(dms, peerUid) {
  return dms.find((d) => d.peer.id === peerUid) || null;
}

async function main() {
  if (existsSync(DATA_DIR)) rmSync(DATA_DIR, { recursive: true, force: true });

  let server = startServer();
  try {
    await waitServer();
    console.log('✓ 服务器启动');

    const html = await (await fetch(`${BASE}/`)).text();
    assert.ok(html.includes('聊天龟'), '首页应包含“聊天龟”');
    assert.ok(html.includes('私聊'), '首页应包含私聊入口');
    const manifest = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
    assert.equal(manifest.name, '聊天龟');
    assert.equal(manifest.short_name, '聊天龟');
    const icon = await fetch(`${BASE}/icons/icon-192.png`);
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('content-type'), 'image/png');
    console.log('✓ 静态资源与 PWA 清单（中文名“聊天龟”）');

    const alice = makeClient();
    await alice.ready;
    alice.send({ type: 'hello', name: '小明', color: '#0f766e', id: ALICE_UID });
    const welcome = await alice.next('welcome');
    assert.equal(welcome.you.name, '小明');
    assert.equal(welcome.you.id, ALICE_UID);
    assert.ok(welcome.rooms.some((room) => room.id === '大厅'), '默认房间“大厅”应存在');
    assert.equal(welcome.dms.length, 0);
    assert.equal(welcome.users.length, 1);
    console.log('✓ 昵称登录与持久身份（uid）');

    alice.send({ type: 'join', room: '大厅' });
    const joinedA = await alice.next('joined');
    assert.equal(joinedA.room.name, '大厅');
    assert.equal(joinedA.history.length, 0);
    assert.equal(joinedA.users.length, 1);
    await alice.next('presence', (m) => m.users.length === 1);
    console.log('✓ 加入聊天室与在线成员列表');

    const bob = makeClient();
    await bob.ready;
    bob.send({ type: 'hello', name: '小红', color: '#db2777', id: BOB_UID });
    await bob.next('welcome');
    const users2 = await alice.next('users', (m) => m.users.length === 2);
    assert.ok(users2.users.some((u) => u.id === BOB_UID && u.name === '小红'));
    bob.send({ type: 'join', room: '大厅' });
    const joinedB = await bob.next('joined');
    assert.equal(joinedB.users.length, 2);
    await alice.next('system', (m) => m.text.includes('小红 加入了聊天室'));
    const presenceA = await alice.next('presence', (m) => m.users.length === 2);
    assert.equal(presenceA.users.length, 2);
    await alice.next('rooms', (m) => {
      const room = m.rooms.find((r) => r.id === '大厅');
      return room && room.count === 2;
    });
    console.log('✓ 加入广播、系统消息、在线人数与房间列表同步');

    bob.send({ type: 'message', text: '你好呀 🐢' });
    const msgA = await alice.next('message', (m) => m.message.text === '你好呀 🐢');
    assert.equal(msgA.message.user.name, '小红');
    alice.send({ type: 'message', text: '欢迎来到聊天龟' });
    const msgB = await bob.next('message', (m) => m.message.text === '欢迎来到聊天龟');
    assert.equal(msgB.message.user.name, '小明');
    await bob.next('rooms', (m) => {
      const room = m.rooms.find((r) => r.id === '大厅');
      return room && room.last && room.last.text === '欢迎来到聊天龟';
    }, 5000);
    console.log('✓ 双向实时消息与房间列表消息摘要');

    alice.send({ type: 'createRoom', name: '测试房间' });
    const created = await alice.next('roomCreated');
    assert.equal(created.room.name, '测试房间');
    await bob.next('rooms', (m) => m.rooms.some((room) => room.id === created.room.id));
    console.log('✓ 创建聊天室并同步房间列表');

    alice.send({ type: 'join', room: created.room.id });
    await alice.next('joined', (m) => m.room.id === created.room.id);
    const leaveSys = await bob.next('system', (m) => m.text.includes('小明 离开了聊天室'));
    assert.ok(leaveSys.text.includes('小明'));
    alice.send({ type: 'message', text: '持久化消息 #1' });
    await alice.next('message', (m) => m.message.text === '持久化消息 #1');
    console.log('✓ 切换房间与离开广播');

    alice.send({ type: 'join', room: created.room.id });
    const rejoin = await alice.next('joined', (m) => m.room.id === created.room.id);
    assert.ok(rejoin.history.some((m) => m.text === '持久化消息 #1'));
    console.log('✓ 重复加入同一房间返回当前房间');

    await new Promise((resolve) => setTimeout(resolve, 800));
    const data = JSON.parse(readFileSync(`${DATA_DIR}/chat.json`, 'utf8'));
    assert.ok(JSON.stringify(data.messages[created.room.id]).includes('持久化消息 #1'));
    console.log('✓ 消息历史写入磁盘');

    /* ---------- 私聊 ---------- */

    alice.send({ type: 'dmMessage', text: '还没打开私聊' });
    await alice.next('error', (m) => m.text.includes('请先打开私聊'));
    bob.send({ type: 'dmStart', to: BOB_UID });
    await bob.next('error', (m) => m.text.includes('不能和自己私聊'));
    bob.send({ type: 'dmStart', to: 'u_nobody1234567890' });
    await bob.next('error', (m) => m.text.includes('对方还没有登录过聊天龟'));
    console.log('✓ 私聊错误提示');

    bob.send({ type: 'dmStart', to: ALICE_UID });
    const dmStartedB = await bob.next('dmStarted', (m) => m.peer.id === ALICE_UID);
    assert.equal(dmStartedB.peer.name, '小明');
    assert.equal(dmStartedB.peer.online, true);
    assert.equal(dmStartedB.history.length, 0);
    console.log('✓ 发起私聊（含对方在线状态）');

    bob.send({ type: 'dmMessage', text: '你好，私聊 🐢' });
    await bob.next('dmMessage', (m) => m.message.text === '你好，私聊 🐢');
    await alice.next('dmMessage', (m) => m.message.text === '你好，私聊 🐢');
    const dmsA1 = await alice.next('dms', (m) => {
      const conv = convOf(m.dms, BOB_UID);
      return conv && conv.unread === 1 && conv.last.text === '你好，私聊 🐢';
    });
    assert.equal(convOf(dmsA1.dms, BOB_UID).peer.name, '小红');
    await bob.next('dms', (m) => {
      const conv = convOf(m.dms, ALICE_UID);
      return conv && conv.unread === 0;
    });
    console.log('✓ 私聊消息收发与会话列表（含未读计数）');

    alice.send({ type: 'dmStart', to: BOB_UID });
    const dmStartedA = await alice.next('dmStarted', (m) => m.peer.id === BOB_UID);
    assert.equal(dmStartedA.history.length, 1);
    assert.equal(dmStartedA.history[0].text, '你好，私聊 🐢');
    await alice.next('dms', (m) => {
      const conv = convOf(m.dms, BOB_UID);
      return conv && conv.unread === 0;
    });
    console.log('✓ 打开私聊读取历史并清除未读');

    alice.send({ type: 'dmMessage', text: '收到！' });
    await alice.next('dmMessage', (m) => m.message.text === '收到！');
    await bob.next('dmMessage', (m) => m.message.text === '收到！');
    await bob.next('dms', (m) => {
      const conv = convOf(m.dms, ALICE_UID);
      return conv && conv.last.text === '收到！' && conv.unread === 0;
    });
    console.log('✓ 双向私聊与正在查看时不增加未读');

    alice.send({ type: 'dmClose' });
    bob.send({ type: 'dmMessage', text: '还在吗？' });
    await bob.next('dmMessage', (m) => m.message.text === '还在吗？');
    await alice.next('dmMessage', (m) => m.message.text === '还在吗？');
    await alice.next('dms', (m) => {
      const conv = convOf(m.dms, BOB_UID);
      return conv && conv.unread === 1 && conv.last.text === '还在吗？';
    });
    console.log('✓ 关闭私聊后重新累计未读');

    await new Promise((resolve) => setTimeout(resolve, 800));
    server.kill();
    await once(server, 'exit');

    server = startServer();
    await waitServer();

    const carol = makeClient();
    await carol.ready;
    carol.send({ type: 'hello', name: '小王', color: '#2563eb' });
    const welcomeC = await carol.next('welcome');
    assert.match(welcomeC.you.id, /^u_[A-Za-z0-9_-]{8,64}$/);
    assert.equal(welcomeC.dms.length, 0);
    carol.send({ type: 'join', room: created.room.id });
    const joinedC = await carol.next('joined');
    assert.ok(joinedC.history.some((m) => m.text === '持久化消息 #1'));
    console.log('✓ 重启后房间历史仍可读取，新用户自动生成身份');

    const bob2 = makeClient();
    await bob2.ready;
    bob2.send({ type: 'hello', name: '小红', color: '#db2777', id: BOB_UID });
    const welcomeB2 = await bob2.next('welcome');
    assert.equal(welcomeB2.you.id, BOB_UID);
    const convB2 = convOf(welcomeB2.dms, ALICE_UID);
    assert.ok(convB2, '重启后应保留私聊会话');
    assert.equal(convB2.last.text, '还在吗？');
    assert.equal(convB2.unread, 0);
    bob2.send({ type: 'dmStart', to: ALICE_UID });
    const dmStartedB2 = await bob2.next('dmStarted');
    assert.equal(dmStartedB2.history.length, 3);
    assert.equal(dmStartedB2.history[2].text, '还在吗？');
    console.log('✓ 重启后私聊会话与历史保留');

    const alice2 = makeClient();
    await alice2.ready;
    alice2.send({ type: 'hello', name: '小明', color: '#0f766e', id: ALICE_UID });
    const welcomeA2 = await alice2.next('welcome');
    const convA2 = convOf(welcomeA2.dms, BOB_UID);
    assert.equal(convA2.unread, 1);
    assert.equal(convA2.peer.online, true);
    console.log('✓ 重启后未读计数与在线状态保留');

    alice.close();
    bob.close();
    carol.close();
    bob2.close();
    alice2.close();
    console.log('\n全部测试通过 ✅');
  } finally {
    try { server.kill(); } catch {}
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (existsSync(DATA_DIR)) rmSync(DATA_DIR, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('\n测试失败 ❌');
  console.error(error);
  process.exit(1);
});
