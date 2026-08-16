import { spawn } from 'node:child_process';
import { rmSync, existsSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const PORT = 3399;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = 'data-test';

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

async function main() {
  if (existsSync(DATA_DIR)) rmSync(DATA_DIR, { recursive: true, force: true });

  let server = startServer();
  try {
    await waitServer();
    console.log('✓ 服务器启动');

    const html = await (await fetch(`${BASE}/`)).text();
    assert.ok(html.includes('聊天龟'), '首页应包含“聊天龟”');
    const manifest = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
    assert.equal(manifest.name, '聊天龟');
    assert.equal(manifest.short_name, '聊天龟');
    const icon = await fetch(`${BASE}/icons/icon-192.png`);
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('content-type'), 'image/png');
    console.log('✓ 静态资源与 PWA 清单（中文名“聊天龟”）');

    const alice = makeClient();
    await alice.ready;
    alice.send({ type: 'hello', name: '小明', color: '#0f766e' });
    const welcome = await alice.next('welcome');
    assert.equal(welcome.you.name, '小明');
    assert.ok(welcome.rooms.some((room) => room.id === '大厅'));
    console.log('✓ 昵称登录（默认房间“大厅”）');

    alice.send({ type: 'join', room: '大厅' });
    const joinedA = await alice.next('joined');
    assert.equal(joinedA.room.name, '大厅');
    assert.equal(joinedA.history.length, 0);
    assert.equal(joinedA.users.length, 1);
    await alice.next('presence', (m) => m.users.length === 1);
    console.log('✓ 加入聊天室与在线成员列表');

    const bob = makeClient();
    await bob.ready;
    bob.send({ type: 'hello', name: '小红', color: '#db2777' });
    await bob.next('welcome');
    bob.send({ type: 'join', room: '大厅' });
    const joinedB = await bob.next('joined');
    assert.equal(joinedB.users.length, 2);
    const sysA = await alice.next('system', (m) => m.text.includes('小红 加入了聊天室'));
    const presenceA = await alice.next('presence', (m) => m.users.length === 2);
    assert.equal(presenceA.users.length, 2);
    console.log('✓ 加入广播、系统消息与在线人数同步');

    bob.send({ type: 'message', text: '你好呀 🐢' });
    const msgA = await alice.next('message', (m) => m.message.text === '你好呀 🐢');
    assert.equal(msgA.message.user.name, '小红');
    alice.send({ type: 'message', text: '欢迎来到聊天龟' });
    const msgB = await bob.next('message', (m) => m.message.text === '欢迎来到聊天龟');
    assert.equal(msgB.message.user.name, '小明');
    console.log('✓ 双向实时消息');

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

    await new Promise((resolve) => setTimeout(resolve, 800));
    const data = JSON.parse(readFileSync(`${DATA_DIR}/chat.json`, 'utf8'));
    assert.ok(JSON.stringify(data.messages[created.room.id]).includes('持久化消息 #1'));
    console.log('✓ 消息历史写入磁盘');

    server.kill();
    await once(server, 'exit');

    server = startServer();
    await waitServer();
    const carol = makeClient();
    await carol.ready;
    carol.send({ type: 'hello', name: '小王', color: '#2563eb' });
    await carol.next('welcome');
    carol.send({ type: 'join', room: created.room.id });
    const joinedC = await carol.next('joined');
    assert.ok(joinedC.history.some((m) => m.text === '持久化消息 #1'));
    console.log('✓ 重启后历史记录仍可读取');

    alice.close();
    bob.close();
    carol.close();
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
