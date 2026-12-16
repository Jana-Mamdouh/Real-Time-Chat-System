'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { API_URL } from '../../lib/config';
import type { ChatMessage, PresenceUser, RoomInfo, RoomMember } from '../../lib/types';
import { Avatar, Icon } from '../../lib/ui';

type Item =
  | { key: string; kind: 'msg'; msg: ChatMessage }
  | { key: string; kind: 'notice'; text: string; tone: '' | 'warn' | 'bad' | 'good'; time: string };
type Me = { name: string; room: string; isAdmin: boolean };
type Session = { name: string; room: string; adminKey: string; clientId: string };

const TYPING_IDLE_MS = 2000;   // stop "typing" after 2s without keystrokes
const TYPING_EXPIRE_MS = 4000; // safety: hide a remote indicator if no update arrives

function makeId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
}
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function ChatPage() {
  const socketRef = useRef<Socket | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const lastIdRef = useRef(0);                         // id of the last message received (recovery cursor)
  const seenRef = useRef<Set<number>>(new Set());      // ids already shown (no duplicates)
  const noticeSeq = useRef(0);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const [connected, setConnected] = useState(false);
  const [phase, setPhase] = useState<'join' | 'chat'>('join');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [form, setForm] = useState({ name: '', room: 'general', adminKey: '' });
  const [me, setMe] = useState<Me | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [text, setText] = useState('');
  const [muted, setMuted] = useState(false);
  const [moderating, setModerating] = useState(false);
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [roomUsers, setRoomUsers] = useState<RoomMember[]>([]);
  const [typers, setTypers] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<{ text: string; kind: 'error' | 'info' } | null>(null);

  const addNotice = useCallback((text: string, tone: '' | 'warn' | 'bad' | 'good' = '', time = new Date().toISOString()) => {
    setItems((prev) => [...prev, { key: `n${noticeSeq.current++}`, kind: 'notice', text, tone, time }]);
  }, []);

  const showToast = useCallback((t: string, kind: 'error' | 'info' = 'error') => {
    setToast({ text: t, kind });
    setTimeout(() => setToast((cur) => (cur && cur.text === t ? null : cur)), 4000);
  }, []);

  const addMessages = useCallback((msgs: ChatMessage[]) => {
    const fresh = msgs.filter((m) => !seenRef.current.has(m.id));   // never repeat a message we already have
    if (!fresh.length) return 0;
    fresh.forEach((m) => { seenRef.current.add(m.id); lastIdRef.current = Math.max(lastIdRef.current, m.id); });
    setItems((prev) => [...prev, ...fresh.map((m) => ({ key: `m${m.id}`, kind: 'msg' as const, msg: m }))]);
    return fresh.length;
  }, []);

  const resetConversation = useCallback(() => {
    lastIdRef.current = 0; seenRef.current = new Set(); setItems([]); setTypers({});
  }, []);

  /** (Re)join the room. On a reconnect, lastMessageId makes the server send only what we missed. */
  const emitJoin = useCallback(() => {
    const s = socketRef.current; const sess = sessionRef.current;
    if (!s || !sess) return;
    s.emit('join', { name: sess.name, room: sess.room, adminKey: sess.adminKey, clientId: sess.clientId, lastMessageId: lastIdRef.current },
      (ack: { ok: boolean; error?: string }) => {
        setJoining(false);
        if (!ack?.ok) {            // e.g. name taken, wrong admin key, banned
          sessionRef.current = null; setPhase('join'); setMe(null); setJoinError(ack?.error || 'Could not join.');
        }
      });
  }, []);

  useEffect(() => {
    const s = io(API_URL, { transports: ['websocket'], reconnectionDelay: 500, reconnectionDelayMax: 3000 });
    socketRef.current = s;

    s.on('connect', () => { setConnected(true); if (sessionRef.current) emitJoin(); });
    s.on('disconnect', () => {
      setConnected(false);
      if (sessionRef.current) addNotice('Connection lost. Trying to reconnect…', 'warn');
    });
    s.on('rooms', (r: RoomInfo[]) => setRooms(r));
    s.on('presence', (p: { users: PresenceUser[] }) => setPresence(p.users));
    s.on('roomUsers', (p: { room: string; users: RoomMember[] }) => { if (p.room === sessionRef.current?.room) setRoomUsers(p.users); });
    s.on('joined', (p: Me & { muted: boolean }) => {
      setMe({ name: p.name, room: p.room, isAdmin: p.isAdmin }); setMuted(p.muted); setPhase('chat'); setJoinError('');
    });
    s.on('history', (p: { room: string; messages: ChatMessage[]; recovered: boolean }) => {
      if (p.room !== sessionRef.current?.room) return;
      const added = addMessages(p.messages);
      if (p.recovered) addNotice(added ? `Reconnected: recovered ${added} missed message${added === 1 ? '' : 's'}.` : 'Reconnected: you are up to date.', 'good');
    });
    s.on('message', (m: ChatMessage) => { if (m.room === sessionRef.current?.room) addMessages([m]); });
    s.on('notice', (n: { room: string; kind: string; text: string; time: string }) => {
      if (n.room !== sessionRef.current?.room) return;
      addNotice(n.text, n.kind === 'kick' || n.kind === 'mute' ? 'bad' : n.kind === 'unmute' ? 'good' : '', n.time);
    });
    s.on('typing', (p: { room: string; user: string; isTyping: boolean }) => {
      if (p.room !== sessionRef.current?.room) return;
      setTypers((prev) => {
        const next = { ...prev };
        if (p.isTyping) next[p.user] = Date.now() + TYPING_EXPIRE_MS; else delete next[p.user];
        return next;
      });
    });
    s.on('rateLimited', (p: { message: string }) => showToast(p.message));
    s.on('errorMessage', (p: { code: string; message: string }) => { if (sessionRef.current && p.code !== 'RATE_LIMITED') showToast(p.message); });
    s.on('muteStatus', (p: { room: string; muted: boolean }) => {
      if (p.room === sessionRef.current?.room) { setMuted(p.muted); showToast(p.muted ? 'An admin muted you in this room.' : 'You were unmuted.', p.muted ? 'error' : 'info'); }
    });
    s.on('kicked', (p: { room: string; by: string; banMinutes: number }) => {
      sessionRef.current = null; resetConversation(); setMe(null); setPhase('join');
      setJoining(false); setMuted(false); setRoomUsers([]); setText('');
      setJoinError(`You were kicked from #${p.room} by ${p.by}. You can rejoin it in ${p.banMinutes} min, or join another room.`);
    });

    const sweep = setInterval(() => {
      setTypers((prev) => {
        const now = Date.now(); const keys = Object.keys(prev).filter((k) => prev[k] > now);
        return keys.length === Object.keys(prev).length ? prev : Object.fromEntries(keys.map((k) => [k, prev[k]]));
      });
    }, 1000);

    return () => { clearInterval(sweep); s.removeAllListeners(); s.disconnect(); };
  }, [addMessages, addNotice, emitJoin, resetConversation, showToast]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [items]);

  // ---------------------------------------------------------------- actions
  function startSession(room: string, name = form.name, adminKey = form.adminKey) {
    resetConversation(); setRoomUsers([]); setMuted(false); setJoinError(''); setJoining(true);
    const clientId = sessionRef.current?.clientId || (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('cs425-client-id')) || makeId();
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('cs425-client-id', clientId);
    sessionRef.current = { name: name.trim(), room: room.trim().toLowerCase(), adminKey: adminKey.trim(), clientId };
    if (socketRef.current?.connected) emitJoin(); else { socketRef.current?.connect(); }
  }

  function onJoin(e: FormEvent) { e.preventDefault(); startSession(form.room); }
  function switchRoom(room: string) { if (me && room !== me.room) startSession(room, me.name, sessionRef.current?.adminKey ?? ''); }

  function leaveChat() {
    socketRef.current?.emit('leave'); sessionRef.current = null; resetConversation(); setMe(null); setPhase('join');
  }

  function stopTyping() {
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (isTypingRef.current) { isTypingRef.current = false; socketRef.current?.emit('typing', { isTyping: false }); }
  }
  function onType(v: string) {
    setText(v);
    if (!v) return stopTyping();
    if (!isTypingRef.current) { isTypingRef.current = true; socketRef.current?.emit('typing', { isTyping: true }); }
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(stopTyping, TYPING_IDLE_MS);
  }

  function send(body: string) {
    socketRef.current?.emit('sendMessage', { text: body }, (ack: { ok: boolean; error?: string; code?: string }) => {
      if (!ack?.ok && ack?.code && ack.code !== 'RATE_LIMITED') showToast(ack.error || 'Message not sent.');
    });
  }
  function onSend(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || !connected || muted) return;
    send(text); setText(''); stopTyping();
  }
  function burst() { for (let i = 1; i <= 5; i++) send(`Rapid message ${i}`); }
  function admin(action: 'mute' | 'unmute' | 'kick', target: string) {
    const socket = socketRef.current;
    if (!socket?.connected || !me?.isAdmin || moderating) return;
    setModerating(true);
    socket.timeout(5000).emit(`admin:${action}`, { target }, (err: Error | null, ack?: { ok: boolean; error?: string }) => {
      setModerating(false);
      if (err || !ack?.ok) showToast(ack?.error || 'No confirmation from server. Check connection and try again.');
      else showToast(`${action === 'kick' ? 'Kicked' : action === 'mute' ? 'Muted' : 'Unmuted'} ${target}`, 'info');
    });
  }

  // ---------------------------------------------------------------- render
  const typingNames = Object.keys(typers).filter((n) => n !== me?.name);
  const typingText = typingNames.length === 0 ? '' : typingNames.length === 1 ? `${typingNames[0]} is typing…` : typingNames.length === 2 ? `${typingNames[0]} and ${typingNames[1]} are typing…` : 'Several people are typing…';
  const online = presence.filter((u) => u.status === 'online');
  const offline = presence.filter((u) => u.status === 'offline');
  const Person = ({ name, on, children }: { name: string; on: boolean; children?: React.ReactNode }) => (
    <span className="av-wrap"><Avatar name={name} size={28} dim={!on} /><i className={`dot ${on ? 'on' : ''}`} />{children}</span>
  );

  if (phase === 'join') {
    const roomNames = Array.from(new Set(['general', 'games', 'study', ...rooms.map((r) => r.name)]));
    return (
      <div className="join-wrap">
        <section className="join-art">
          <span className="eyebrow">Live chat</span>
          <h2>Talk in real time, in the room you choose.</h2>
          <p>Rooms, typing indicators, online presence and automatic recovery of messages you missed while offline.</p>
          <ul className="points">
            <li>Messages reach only the people in your room</li>
            <li>Reconnect and continue exactly where you stopped</li>
            <li>History is stored in MongoDB and survives restarts</li>
          </ul>
        </section>
        <section className="join-form">
          <form className="join-card" onSubmit={onJoin}>
            <h1>Join the chat</h1>
            <p className="muted">Pick a name and a room. Open several tabs to try rooms and presence.</p>
            <span className={`status ${connected ? 'on' : 'off'}`}>{connected ? 'Server connected' : 'Connecting to server…'}</span>
            <label htmlFor="name">Display name</label>
            <input id="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Alice" maxLength={20} required />
            <label htmlFor="room">Room</label>
            <select id="room" value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })}>
              {roomNames.map((r) => <option key={r} value={r}>#{r} {rooms.find((x) => x.name === r)?.users ? `(${rooms.find((x) => x.name === r)!.users} online)` : ''}</option>)}
            </select>
            <label htmlFor="key">Admin key (optional)</label>
            <input id="key" type="password" value={form.adminKey} onChange={(e) => setForm({ ...form, adminKey: e.target.value })} placeholder="Leave empty to join as a normal user" autoComplete="off" />
            <div className="hint">Enter the server&apos;s <code>ADMIN_KEY</code> to become an admin (mute / kick).</div>
            {joinError && <div className="error" role="alert">{joinError}</div>}
            <div style={{ marginTop: 22 }}>
              <button className="primary block" type="submit" disabled={!connected || joining || form.name.trim().length < 2}>{joining ? 'Joining…' : 'Join room'}</button>
            </div>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div className="chat">
      <aside className="side">
        <div className="me-card">
          <Avatar name={me?.name || '?'} size={38} />
          <div><b>{me?.name}</b><small>{me?.isAdmin ? 'Administrator' : 'Member'}</small></div>
        </div>
        <h3>Rooms</h3>
        {rooms.map((r) => (
          <button key={r.name} className={`room-btn ${me?.room === r.name ? 'active' : ''}`} onClick={() => switchRoom(r.name)}>
            <Icon.Hash /><span>{r.name}</span><span className="count">{r.users}</span>
          </button>
        ))}
        <h3>In #{me?.room}</h3>
        {roomUsers.map((u) => (
          <div className="person" key={u.name}>
            <Person name={u.name} on />
            <span className="name">{u.name}{u.name === me?.name ? ' (you)' : ''}</span>
            {u.isAdmin && <span className="badge">ADMIN</span>}
            {u.muted && <span className="badge muted">MUTED</span>}
            {me?.isAdmin && !u.isAdmin && u.name !== me.name && (
              <span className="actions">
                {u.muted ? <button className="small" disabled={!connected || joining || moderating} onClick={() => admin('unmute', u.name)}>Unmute</button> : <button className="small" disabled={!connected || joining || moderating} onClick={() => admin('mute', u.name)}>Mute</button>}
                <button className="small danger" disabled={!connected || joining || moderating} onClick={() => admin('kick', u.name)}>Kick</button>
              </span>
            )}
          </div>
        ))}
        <h3>Online ({online.length})</h3>
        {online.map((u) => (
          <div className="person" key={u.name}><Person name={u.name} on /><span className="name">{u.name}</span>{u.isAdmin && <span className="badge">ADMIN</span>}<span className="where">{u.room ? `#${u.room}` : ''}</span></div>
        ))}
        <h3>Offline ({offline.length})</h3>
        {offline.slice(0, 12).map((u) => (
          <div className="person" key={u.name}><Person name={u.name} on={false} /><span className="name muted">{u.name}</span><span className="where">{hhmm(u.lastSeen)}</span></div>
        ))}
        <h3>Test tools</h3>
        <div className="tools">
          {connected ? <button className="small" onClick={() => socketRef.current?.disconnect()}>Go offline</button> : <button className="small primary" onClick={() => socketRef.current?.connect()}>Reconnect</button>}
          <button className="small" onClick={burst} disabled={!connected || muted}>Send 5 rapid messages</button>
        </div>
      </aside>

      <section className="main">
        <div className="main-head">
          <h2><Icon.Hash />{me?.room}</h2>
          <span className="sub">{roomUsers.length} member{roomUsers.length === 1 ? '' : 's'}</span>
          <span className="spacer" />
          <span className={`status ${connected ? 'on' : 'off'}`}>{connected ? 'Connected' : 'Offline'}</span>
          <button className="small" onClick={leaveChat}>Leave</button>
        </div>
        {!connected && <div className="banner off">You are offline. Messages sent by others meanwhile are recovered when you reconnect.</div>}
        {muted && <div className="banner muted">You are muted in this room. You can read messages but not send.</div>}
        <div className="messages">
          {items.length === 0 && <div className="empty"><div className="big">💬</div><b>No messages yet</b>Say hello to #{me?.room}</div>}
          {items.map((it, i) => {
            if (it.kind === 'notice') return <div key={it.key} className={`notice ${it.tone}`}>{it.text}</div>;
            const prev = items[i - 1];
            const cont = prev?.kind === 'msg' && prev.msg.user === it.msg.user && new Date(it.msg.createdAt).getTime() - new Date(prev.msg.createdAt).getTime() < 5 * 60_000;
            const mine = it.msg.user === me?.name;
            return (
              <div key={it.key} className={`row ${mine ? 'me' : ''} ${cont ? 'cont' : ''}`}>
                {mine ? null : cont ? <span className="spacer-av" /> : <Avatar name={it.msg.user} />}
                <div className="bubble">
                  <div className="meta"><span>{it.msg.user}</span><time>{hhmm(it.msg.createdAt)}</time></div>
                  {it.msg.text}
                  <span className="t">{hhmm(it.msg.createdAt)}</span>
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
        <div className="typing" aria-live="polite">{typingText}</div>
        {toast && <div className={`toast ${toast.kind}`} role="alert">{toast.text}</div>}
        <form className="composer" onSubmit={onSend}>
          <input value={text} onChange={(e) => onType(e.target.value)} placeholder={muted ? 'You are muted' : connected ? `Message #${me?.room}` : 'Offline…'} disabled={!connected || muted} maxLength={500} autoFocus />
          <button className="primary" type="submit" aria-label="Send" disabled={!connected || muted || !text.trim()}><Icon.Send />Send</button>
        </form>
      </section>
    </div>
  );
}
