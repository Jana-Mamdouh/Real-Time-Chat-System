import Link from 'next/link';
import { Icon } from '../lib/ui';

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="hero-in">
          <span className="eyebrow">CS425 · Service-Oriented Computing</span>
          <h1>Real-time chat with a live statistics dashboard</h1>
          <p>One NestJS server delivers two protocols at the same time: Socket.IO (WebSocket) for the conversation and Server-Sent Events for live analytics. Messages are stored in MongoDB.</p>
          <div className="chips"><span className="chip">Next.js</span><span className="chip">NestJS</span><span className="chip">MongoDB</span><span className="chip">WebSocket</span><span className="chip">SSE</span></div>
        </div>
      </section>
      <div className="cards">
        <Link href="/chat" className="card link">
          <div className="ic"><Icon.Chat /></div>
          <h2>Chat client</h2>
          <p>Multi-room chat with typing indicators, presence, state recovery, rate limiting and admin tools.</p>
          <span className="tag">WebSocket · Socket.IO</span>
        </Link>
        <Link href="/admin" className="card link">
          <div className="ic green"><Icon.Pulse /></div>
          <h2>Admin dashboard</h2>
          <p>Live statistics across all rooms: messages per minute, largest room, most active user, connected users.</p>
          <span className="tag">SSE · EventSource</span>
        </Link>
      </div>
    </>
  );
}
