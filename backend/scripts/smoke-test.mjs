// End-to-end checks for the chat server. Usage: node scripts/smoke-test.mjs <phase1|phase2>
// phase1: rooms, typing, rate limit, recovery, presence, admin, SSE.  phase2 (after a server restart): persistence.
import { io } from 'socket.io-client';

const URL = process.env.API_URL || 'http://localhost:4000';
const ADMIN_KEY = process.env.ADMIN_KEY || 'change-me-admin-key';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`); if (!ok) failed++; };

function client(label) {
  const s = io(URL, { transports: ['websocket'], reconnection: false });
  s.log = { message: [], typing: [], rateLimited: [], notice: [], presence: [], history: [], kicked: [], muteStatus: [], errorMessage: [] };
  for (const ev of Object.keys(s.log)) s.on(ev, (p) => s.log[ev].push(p));
  s.label = label;
  return s;
}
const connect = (s) => new Promise((res) => (s.connected ? res() : s.once('connect', res)));
const emit = (s, ev, body) => new Promise((res) => s.emit(ev, body, res));
const join = async (s, name, room, extra = {}) => { await connect(s); return emit(s, 'join', { name, room, clientId: 'cid-' + name, ...extra }); };

async function phase1() {
  const tag = Date.now().toString(36).slice(-4);
  const [alice, bob, carol, admin] = ['Alice', 'Bob', 'Carol', 'Root'].map((n) => client(n + tag));
  const names = { alice: 'Alice' + tag, bob: 'Bob' + tag, carol: 'Carol' + tag, admin: 'Root' + tag };

  // ---- Rooms
  check('join general (alice)', (await join(alice, names.alice, 'general')).ok);
  check('join general (bob)', (await join(bob, names.bob, 'general')).ok);
  check('join games (carol)', (await join(carol, names.carol, 'games')).ok);
  const sent = await emit(alice, 'sendMessage', { text: 'hello room ' + tag });
  await sleep(300);
  check('message reaches same room', bob.log.message.some((m) => m.text === 'hello room ' + tag));
  check('message does NOT reach other room', !carol.log.message.some((m) => m.text === 'hello room ' + tag));
  check('message has numeric id', typeof sent.id === 'number');

  // ---- Typing
  alice.emit('typing', { isTyping: true });
  await sleep(200);
  check('typing relayed to room member', bob.log.typing.some((t) => t.user === names.alice && t.isTyping === true));
  check('typing NOT relayed to other room', !carol.log.typing.some((t) => t.user === names.alice));
  await sleep(1100);
  await emit(alice, 'sendMessage', { text: 'typing done' });
  await sleep(200);
  check('typing cleared after message sent', bob.log.typing.at(-1)?.isTyping === false);

  // ---- Rate limiting (limit: 2 / second)
  await sleep(1100);
  const results = await Promise.all([1, 2, 3, 4, 5].map((i) => emit(bob, 'sendMessage', { text: 'burst ' + i })));
  await sleep(300);
  const accepted = results.filter((r) => r.ok).length;
  check('burst of 5: exactly 2 accepted', accepted === 2, `accepted=${accepted}`);
  check('rejected messages notify the client', bob.log.rateLimited.length === 3, `events=${bob.log.rateLimited.length}`);
  check('rejected messages were not broadcast', alice.log.message.filter((m) => m.text.startsWith('burst')).length === 2);
  await sleep(1100);
  check('allowed again after the window', (await emit(bob, 'sendMessage', { text: 'after window' })).ok);

  // ---- State recovery
  await sleep(300);
  const lastSeen = Math.max(...bob.log.message.map((m) => m.id));
  bob.disconnect();
  await sleep(300);
  const missed = [];
  for (const t of ['missed 1', 'missed 2', 'missed 3']) { missed.push((await emit(alice, 'sendMessage', { text: t })).id); await sleep(600); }
  const bob2 = client('Bob2');
  await join(bob2, names.bob, 'general', { lastMessageId: lastSeen });
  await sleep(400);
  const h = bob2.log.history.at(-1);
  check('recovery returns exactly the missed messages', h && h.recovered && JSON.stringify(h.messages.map((m) => m.id)) === JSON.stringify(missed), h ? `ids=${h.messages.map((m) => m.id)} expected=${missed}` : 'no history');
  check('recovery has no duplicates of already-seen messages', h && h.messages.every((m) => m.id > lastSeen));

  // ---- Presence (online/offline broadcast to everyone)
  const pAlice = alice.log.presence.at(-1);
  const bobEntry = pAlice.users.find((u) => u.name === names.bob);
  check('presence broadcast: reconnected bob is online', bobEntry?.status === 'online');
  check('presence broadcast reaches users in other rooms', carol.log.presence.at(-1).users.some((u) => u.name === names.bob && u.status === 'online'));
  alice.log.presence.length = 0;
  bob2.disconnect();
  await sleep(400);
  const offline = alice.log.presence.at(-1)?.users.find((u) => u.name === names.bob);
  check('presence broadcast: disconnected bob is offline', offline?.status === 'offline');
  const bob3 = client('Bob3');
  await join(bob3, names.bob, 'general');
  await sleep(300);

  // ---- Admin permissions
  check('wrong admin key rejected', (await join(client('x'), 'Mallory' + tag, 'general', { adminKey: 'nope' })).code === 'INVALID_ADMIN_KEY');
  check('admin joins with key', (await join(admin, names.admin, 'general', { adminKey: ADMIN_KEY })).isAdmin === true);
  check('normal user cannot moderate', (await emit(bob3, 'admin:mute', { target: names.alice })).code === 'FORBIDDEN');
  await sleep(200);
  check('admin mutes bob', (await emit(admin, 'admin:mute', { target: names.bob })).ok);
  await sleep(300);
  check('muted user gets muteStatus', bob3.log.muteStatus.at(-1)?.muted === true);
  check('others see the mute (notice)', alice.log.notice.some((n) => n.kind === 'mute' && n.text.includes(names.bob)));
  check('muted user cannot send', (await emit(bob3, 'sendMessage', { text: 'can you hear me' })).code === 'MUTED');
  check('admin unmutes bob', (await emit(admin, 'admin:unmute', { target: names.bob })).ok);
  await sleep(1100);
  check('unmuted user can send again', (await emit(bob3, 'sendMessage', { text: 'back' })).ok);
  check('admin kicks bob', (await emit(admin, 'admin:kick', { target: names.bob })).ok);
  await sleep(300);
  check('kicked user receives kicked event', bob3.log.kicked.length === 1);
  check('others see the kick (notice)', alice.log.notice.some((n) => n.kind === 'kick' && n.text.includes(names.bob)));
  const bobRoomUsers = alice.log.presence.at(-1).users.find((u) => u.name === names.bob);
  check('kicked user is no longer in the room', bobRoomUsers?.room !== 'general');
  const rejoin = client('BobRejoin');
  check('kicked user cannot rejoin that room', (await join(rejoin, names.bob, 'general')).code === 'BANNED');
  check('kicked user can still join another room', (await join(rejoin, names.bob, 'study')).ok);

  // ---- SSE
  const ctl = new AbortController();
  const res = await fetch(URL + '/api/stats/stream', { signal: ctl.signal, headers: { Accept: 'text/event-stream' } });
  check('SSE content-type is text/event-stream', (res.headers.get('content-type') || '').includes('text/event-stream'));
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; const snaps = [];
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2); const line = block.split('\n').find((l) => l.startsWith('data:')); if (line) snaps.push(JSON.parse(line.slice(5))); } } } catch {} })();
  await sleep(1500);
  await emit(carol, 'sendMessage', { text: 'sse check 1' });
  await sleep(1100);
  await emit(carol, 'sendMessage', { text: 'sse check 2' });
  await sleep(1500);
  ctl.abort(); await pump;
  const last = snaps.at(-1);
  check('SSE delivered multiple snapshots', snaps.length >= 3, `count=${snaps.length}`);
  check('SSE has the 4 required statistics', last && 'messagesPerMinute' in last && 'largestRoom' in last && 'mostActiveUser' in last && 'connectedUsers' in last);
  check('SSE connectedUsers matches online users (alice, carol, admin, bob in #study)', last.connectedUsers === 4, `sse=${last.connectedUsers}`);
  check('SSE messagesPerMinute counts accepted messages only', last.messagesPerMinute === last.totalMessages, `mpm=${last.messagesPerMinute} total=${last.totalMessages}`);
  check('SSE largestRoom is general', last.largestRoom?.name === 'general', JSON.stringify(last.largestRoom));
  check('SSE mostActiveUser is alice or bob', ['Alice', 'Bob'].some((n) => last.mostActiveUser?.name.startsWith(n)), JSON.stringify(last.mostActiveUser));

  [alice, bob3, carol, admin, rejoin].forEach((s) => s.disconnect());
  console.log('LAST_MARKER=' + tag);
}

async function phase2() {
  const s = client('Reader');
  await join(s, 'Reader' + Date.now().toString(36).slice(-4), 'general');
  await sleep(500);
  const h = s.log.history.at(-1);
  check('history survives server restart', h && h.messages.some((m) => m.text === 'hello room') || (h && h.messages.length > 0), `messages=${h?.messages.length}`);
  const ids = h.messages.map((m) => m.id);
  check('ids stay increasing after restart', ids.every((v, i) => i === 0 || v > ids[i - 1]));
  const r = await emit(s, 'sendMessage', { text: 'after restart' });
  check('new ids continue after the stored maximum', r.ok && r.id > Math.max(...ids), `new=${r.id} max=${Math.max(...ids)}`);
  s.disconnect();
}

await (process.argv[2] === 'phase2' ? phase2() : phase1());
console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(failed ? 1 : 0);
