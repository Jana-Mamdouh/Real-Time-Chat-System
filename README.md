# CS425 Live Chat System

Individual assignment for **CS425 – Service-Oriented Computing** (MSA University).

One **NestJS** server serves **two protocols at the same time from the same application and port**:

| Protocol | Used for | Where |
|---|---|---|
| **Socket.IO (WebSocket)** | the live chat (Part 1) | `backend/src/chat/chat.gateway.ts` |
| **SSE (Server-Sent Events)** | the live statistics dashboard (Part 2) | `backend/src/stats/stats.controller.ts` |

The chat client (`/chat`) and the admin dashboard (`/admin`) are **Next.js pages**. Messages are stored in **MongoDB**.

```
Next.js :3000  --- Socket.IO (WebSocket) --->  NestJS :4000  ---> MongoDB
  /chat                                         ChatGateway
  /admin  <--- SSE (EventSource) -------------  StatsController
```

## Features

**Part 1 – WebSocket**
1. **Rooms** – server-side `Map` of rooms; messages go only to the sender's room (`#general`, `#games`, `#study`, or any new name).
2. **Typing indicator** – `typing` events are relayed to the other members of the same room; cleared on send / after 2 s without typing.
3. **State recovery** – on reconnect the client sends `lastMessageId`; the server replies with every message of that room with a greater id (ids are an increasing sequence number). The client also drops duplicates by id.
4. **Rate limiting** – max **2 messages / second per user** (sliding window). Extra messages are rejected and the client gets a `rateLimited` event.
5. **Connection state** – a global user registry (online / offline + last seen) is broadcast to **all** clients on every join / leave / disconnect.
6. **Persistence** – every message is stored in MongoDB (`messages` collection); history is loaded on join and survives restarts. Message ids continue after a restart.
7. **Admin permissions** – an admin can **mute / unmute** and **kick** users (see below).

**Part 2 – SSE dashboard** – `GET /api/stats/stream` pushes: messages per minute, largest room, most active user, connected users (plus per-room numbers). `/admin` renders them with `EventSource`.

## How the admin role is assigned

Moderation is performed on `/chat`, not the SSE statistics dashboard `/admin`. Join the same room as the target using the admin key. Controls are shown next to normal members, and the server confirms or rejects each action.

The server reads `ADMIN_KEY` from `backend/.env`. On the join screen a user types this key in **Admin key (optional)** and becomes an admin; everybody else is a normal user. A wrong key is rejected. Default for local testing: `change-me-admin-key` (from `.env.example`).

* **Mute** – the user stays in the room but cannot send; everyone sees a `MUTED` badge and a notice. Mute is remembered for the room until an admin unmutes.
* **Kick** – the user is removed from the room and **banned from rejoining that room for `KICK_BAN_MINUTES` (default 10)**; they may join other rooms. Everyone in the room sees a notice.
* Admins cannot mute/kick other admins.

## Requirements
* Node.js **22 or newer** and npm
* MongoDB – local (`mongod`, or `docker compose up -d`) **or** MongoDB Atlas

## Run steps

### 1. MongoDB
Option A (Docker): `docker compose up -d` → `mongodb://127.0.0.1:27017`
Option B (Atlas): create a free cluster + database user, allow your IP, and copy the connection string.

### 2. Backend (NestJS) – terminal 1
```bash
cd backend
cp .env.example .env        # Windows: copy .env.example .env
# edit .env: set MONGODB_URI (and ADMIN_KEY if you want your own)
npm install
npm run start:dev           # http://localhost:4000
```
The log must say `MongoDB connected` and show the Socket.IO and SSE URLs. The server refuses to start if MongoDB is unreachable.

### 3. Frontend (Next.js) – terminal 2
```bash
cd frontend
cp .env.local.example .env.local    # Windows: copy .env.local.example .env.local
npm install
npm run dev                         # http://localhost:3000
```
* Chat: <http://localhost:3000/chat>
* Dashboard: <http://localhost:3000/admin>

## Testing with several clients (rooms, presence, recovery, admin)

Use **separate browser tabs** (sessions are per tab) – or one normal + one private window.

1. Tab 1: `/chat` → name `Alice`, room `general`, **Admin key** = your `ADMIN_KEY` → Join.
2. Tab 2: name `Bob`, room `general`. Tab 3: name `Carol`, room `games`. Tab 4: `/admin` (dashboard).
3. **Rooms** – Alice and Bob chat; Carol must not see it. Click a room in the sidebar to switch rooms.
4. **Typing** – type in Bob's box (don't send): Alice sees "Bob is typing…". It disappears on send or after 2 s.
5. **Rate limit** – in Bob's tab press **Send 5 rapid messages**: 2 are delivered, 3 are rejected and a red notice appears.
6. **State recovery** – in Bob's tab press **Go offline**; send 3 messages from Alice; press **Reconnect** in Bob's tab: exactly the 3 missed messages appear ("recovered 3 missed messages"), no duplicates. (Stopping and restarting the backend also triggers an automatic reconnect + recovery.)
7. **Presence** – close Carol's tab: she moves to **Offline** in every other tab; reopen: back to **Online**.
8. **Admin** – in Alice's sidebar use **Mute / Unmute / Kick** next to Bob. Bob sees a banner and a disabled input (mute) or is sent back to the join screen (kick); trying to rejoin `general` is refused, another room works.
9. **Dashboard** – keep chatting in several rooms; `/admin` numbers change without refresh.
10. **Persistence** – stop the backend (Ctrl+C), start it again, join `general`: the history is still there and new messages continue with higher ids.

### Automated check (optional)
With the backend running: `cd backend && npm i && node scripts/smoke-test.mjs phase1` (rooms, typing, rate limit, recovery, presence, admin, SSE). Restart the backend and run `node scripts/smoke-test.mjs phase2` to verify persistence.

## Demo video checklist (≈4–6 min)
Show: ① two users in one room + a third in another room ② typing indicator ③ Send 5 rapid messages (rate limit) ④ Go offline → messages from the other user → Reconnect (recovery) ⑤ presence online/offline ⑥ admin mute, unmute, kick ⑦ restart the backend and reopen the room (persistence) ⑧ `/admin` dashboard updating live while chatting in two rooms.

## Project structure
```
backend/                       NestJS server
  src/main.ts                  bootstrap (prefix /api, CORS)
  src/app.module.ts            registers the gateway (WebSocket) AND controllers (REST + SSE)
  src/chat/chat.gateway.ts     all Socket.IO events: rooms, typing, recovery, rate limit, presence, admin
  src/chat/chat.state.ts       in-memory rooms + user registry
  src/chat/chat.service.ts     MongoDB messages, id sequence, recovery queries
  src/chat/rate-limiter.ts     sliding-window limiter
  src/stats/                   statistics service + SSE controller
  src/rest/rest.controller.ts  REST routes
  src/database/                MongoDB connection + schemas
  scripts/smoke-test.mjs       automated end-to-end check
frontend/                      Next.js (App Router)
  app/chat/page.tsx            chat client
  app/admin/page.tsx           SSE dashboard
docs/                          documentation (DOCX) + screenshots
```

## Notes and limits
* Single server instance: rooms, mutes, bans and statistics are held in memory (messages and the user roster are in MongoDB).
* The admin key is a simple shared secret suitable for this assignment, not a full authentication system.
* "Most active user" = most messages in the last `STATS_ACTIVE_WINDOW_MINUTES` (default 60).

## Troubleshooting
* *Backend exits with a MongoDB error* → check `MONGODB_URI` (Atlas: IP allow-list, URL-encode special characters in the password).
* *Chat page shows "Connecting to server…"* → backend not running, or `NEXT_PUBLIC_API_URL` does not match the backend URL/port.
* *Name already online* → names are unique among online users; pick another one.
