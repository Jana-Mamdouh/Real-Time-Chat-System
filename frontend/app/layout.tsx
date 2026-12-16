import Link from 'next/link';
import './globals.css';
import { Icon } from '../lib/ui';

export const metadata = {
  title: 'CS425 Live Chat',
  description: 'Multi-room live chat (Socket.IO) with an SSE statistics dashboard',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand"><span className="logo"><Icon.Chat /></span>LiveChat<small>CS425</small></Link>
          <nav>
            <Link href="/chat"><Icon.Chat />Chat</Link>
            <Link href="/admin"><Icon.Pulse />Dashboard</Link>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}
