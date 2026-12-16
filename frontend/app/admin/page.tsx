'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { API_URL } from '../../lib/config';
import type { Stats } from '../../lib/types';
import { Icon } from '../../lib/ui';

type Sample = { t: number; v: number };
const MAX_SAMPLES = 60;

function Value({ value, text }: { value: string | number; text?: boolean }) {
  // key changes with the value, so the pop animation replays on every update
  return <div className={`value ${text ? 'text' : ''}`}><span key={String(value)} className="pop">{value}</span></div>;
}

function Chart({ data }: { data: Sample[] }) {
  const w = 640, h = 180, top = 12;
  const max = Math.max(5, ...data.map((d) => d.v));
  const step = w / (MAX_SAMPLES - 1);
  const pts = data.map((d, i) => [(MAX_SAMPLES - data.length + i) * step, h - (d.v / max) * (h - top)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = pts.length ? `${line} L${pts[pts.length - 1][0]},${h} L${pts[0][0]},${h} Z` : '';
  return (
    <svg viewBox={`0 0 ${w} ${h + 22}`} width="100%" role="img" aria-label="Messages per minute over time">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4f46e5" stopOpacity=".35" /><stop offset="1" stopColor="#4f46e5" stopOpacity="0" /></linearGradient></defs>
      {[0, 0.5, 1].map((f) => <line key={f} x1={0} x2={w} y1={h - f * (h - top)} y2={h - f * (h - top)} stroke="#e2e8f0" strokeDasharray={f ? '4 4' : undefined} />)}
      {area && <path d={area} fill="url(#g)" />}
      {line && <path d={line} fill="none" stroke="#4f46e5" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
      {pts.length > 0 && <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={4.5} fill="#4f46e5" stroke="#fff" strokeWidth={2} />}
      <text x={2} y={h + 16} fontSize="11" fill="#64748b">older</text>
      <text x={w - 2} y={h + 16} fontSize="11" fill="#64748b" textAnchor="end">now · scale 0–{max}/min</text>
    </svg>
  );
}

export default function Dashboard() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [state, setState] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [series, setSeries] = useState<Sample[]>([]);

  useEffect(() => {
    // EventSource = the browser API for Server-Sent Events. It reconnects by itself.
    const es = new EventSource(`${API_URL}/api/stats/stream`);
    es.onopen = () => setState('live');
    es.onerror = () => setState('reconnecting');
    es.addEventListener('stats', (ev) => {
      const s: Stats = JSON.parse((ev as MessageEvent).data);
      setStats(s); setState('live');
      setSeries((prev) => [...prev, { t: Date.now() + Math.random(), v: s.messagesPerMinute }].slice(-MAX_SAMPLES));
    });
    return () => es.close();
  }, []);

  const maxMsgs = Math.max(1, ...(stats?.rooms ?? []).map((r) => r.messages));
  const card = (accent: string, label: string, icon: React.ReactNode, value: string | number, sub: string, text = false) => (
    <div className="stat" style={{ ['--accent' as string]: accent }}>
      <div className="top"><div className="label">{label}</div><div className="ico">{icon}</div></div>
      <Value value={value} text={text} /><div className="sub">{sub}</div>
    </div>
  );

  return (
    <main className="dash">
      <div className="dash-head">
        <h1>Live statistics</h1>
        <span className={`status ${state === 'live' ? 'on' : 'off'}`}>{state === 'live' ? 'Live (SSE)' : state === 'connecting' ? 'Connecting…' : 'Reconnecting…'}</span>
        <span className="spacer" />
        <span className="muted">{stats ? `Updated ${new Date(stats.timestamp).toLocaleTimeString()}` : ''}</span>
      </div>

      <p>To mute, unmute or kick users, <Link href="/chat">open Chat</Link> and join their room with the server admin key. This dashboard shows live statistics.</p>
      <div className="grid4">
        {card('#4f46e5', 'Messages per minute', <Icon.Pulse />, stats?.messagesPerMinute ?? '–', 'last 60 seconds, all rooms')}
        {card('#0ea5e9', 'Largest room', <Icon.Home />, stats?.largestRoom ? `#${stats.largestRoom.name}` : '—', stats?.largestRoom ? `${stats.largestRoom.users} user${stats.largestRoom.users === 1 ? '' : 's'} connected` : 'no one in a room', true)}
        {card('#f59e0b', 'Most active user', <Icon.Trophy />, stats?.mostActiveUser?.name ?? '—', stats?.mostActiveUser ? `${stats.mostActiveUser.messages} messages in the last ${stats.windowMinutes} min` : 'no messages yet', true)}
        {card('#10b981', 'Connected users', <Icon.Users />, stats?.connectedUsers ?? '–', stats ? `${stats.activeRooms} active room${stats.activeRooms === 1 ? '' : 's'} · ${stats.totalMessages} messages total` : '')}
      </div>

      <div className="row2">
        <div className="panel"><h3>Messages per minute over time</h3><Chart data={series} /></div>
        <div className="panel">
          <h3>Rooms</h3>
          <table>
            <thead><tr><th>Room</th><th>Users</th><th style={{ width: '40%' }}>Messages</th></tr></thead>
            <tbody>{(stats?.rooms ?? []).map((r) => (
              <tr key={r.name}><td>#{r.name}</td><td>{r.users}</td><td>{r.messages}<div className="bar"><i style={{ width: `${(r.messages / maxMsgs) * 100}%` }} /></div></td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
