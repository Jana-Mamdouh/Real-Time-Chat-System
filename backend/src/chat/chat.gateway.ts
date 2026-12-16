import { timingSafeEqual } from 'crypto';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit,
  SubscribeMessage, WebSocketGateway, WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { DatabaseService } from '../database/database.service';
import { StatsService } from '../stats/stats.service';
import { ChatService } from './chat.service';
import { ChatState } from './chat.state';
import { RateLimiter } from './rate-limiter';
import { UserRecord } from './types';

type Ack = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
type SocketData = { name?: string; key?: string; room?: string; isAdmin?: boolean; clientId?: string; superseded?: boolean };

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,19}$/;
const ROOM_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const MAX_TEXT = 500;

@WebSocketGateway({
  // The origin list is also applied in main.ts for HTTP; Socket.IO needs it here.
  cors: { origin: (process.env.FRONTEND_ORIGIN || 'http://localhost:3000').split(','), credentials: true },
})
export class ChatGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(ChatGateway.name);
  private readonly limiter: RateLimiter;
  private readonly adminKey: string;
  private readonly banMs: number;

  constructor(
    private readonly state: ChatState,
    private readonly chat: ChatService,
    private readonly stats: StatsService,
    private readonly db: DatabaseService,
    config: ConfigService,
  ) {
    this.limiter = new RateLimiter(
      Number(config.get('RATE_LIMIT_MAX') || 2),
      Number(config.get('RATE_LIMIT_WINDOW_MS') || 1000),
    );
    this.adminKey = config.get<string>('ADMIN_KEY') || '';
    this.banMs = Number(config.get('KICK_BAN_MINUTES') || 10) * 60_000;
    for (const r of String(config.get('DEFAULT_ROOMS') || 'general,games,study').split(',')) {
      const room = r.trim().toLowerCase();
      if (ROOM_RE.test(room)) this.state.getRoom(room);
    }
  }

  /** Load rooms that already have history and the offline roster saved in MongoDB. */
  async afterInit() {
    try {
      for (const room of await this.chat.distinctRooms()) if (ROOM_RE.test(room)) this.state.getRoom(room);
      const saved = await this.db.users.find().sort({ lastSeen: -1 }).limit(100).lean();
      for (const u of saved as any[]) {
        this.state.users.set(u.name, {
          name: u.displayName, status: 'offline', room: null, isAdmin: false,
          lastSeen: new Date(u.lastSeen).toISOString(), socketId: null, clientId: null,
        });
      }
    } catch (e) {
      this.logger.warn(`Could not restore rooms/users: ${(e as Error).message}`);
    }
    if (!this.adminKey) this.logger.warn('ADMIN_KEY is empty: nobody can become admin.');
  }

  // ---------------------------------------------------------------- connection
  handleConnection(client: Socket) {
    client.emit('rooms', this.state.roomList());
    client.emit('presence', this.presencePayload());
  }

  handleDisconnect(client: Socket) {
    const data = client.data as SocketData;
    this.limiter.forget(data.key ?? '');
    if (data.superseded || !data.name || !data.room || !data.key) return;
    this.detach(client, 'left');
    this.markOffline(data.key);
  }

  // ---------------------------------------------------------------- join / leave
  @SubscribeMessage('join')
  async join(@ConnectedSocket() client: Socket, @MessageBody() body: any): Promise<Ack> {
    const name = String(body?.name ?? '').trim();
    const room = String(body?.room ?? 'general').trim().toLowerCase();
    const clientId = typeof body?.clientId === 'string' ? body.clientId.slice(0, 64) : '';
    const adminKey = typeof body?.adminKey === 'string' ? body.adminKey : '';
    const lastId = Number.isFinite(Number(body?.lastMessageId)) ? Math.max(0, Math.floor(Number(body.lastMessageId))) : 0;

    if (!NAME_RE.test(name)) return this.fail(client, 'INVALID_NAME', 'Name must be 2-20 characters (letters, digits, space, _ . -).');
    if (!ROOM_RE.test(room)) return this.fail(client, 'INVALID_ROOM', 'Room must be 1-24 characters: a-z, 0-9, dash.');
    const key = name.toLowerCase();

    let isAdmin = false;
    if (adminKey) {
      if (!this.adminKey || !this.safeEqual(adminKey, this.adminKey)) return this.fail(client, 'INVALID_ADMIN_KEY', 'Wrong admin key.');
      isAdmin = true;
    }

    // Name must be unique among online users. The same browser session (clientId) may take over its own stale socket.
    const existing = this.state.users.get(key);
    if (existing?.status === 'online' && existing.socketId && existing.socketId !== client.id) {
      if (existing.clientId && existing.clientId === clientId) {
        const old = this.server.sockets.sockets.get(existing.socketId);
        if (old) {
          (old.data as SocketData).superseded = true;
          this.detach(old, 'left', true);
          old.disconnect(true);
        }
      } else {
        return this.fail(client, 'NAME_TAKEN', `"${name}" is already online. Choose another name.`);
      }
    }

    const target = this.state.getRoom(room);
    const banUntil = target.bans.get(key);
    if (banUntil && banUntil > Date.now()) {
      const mins = Math.ceil((banUntil - Date.now()) / 60_000);
      return this.fail(client, 'BANNED', `You were kicked from #${room}. You can rejoin in about ${mins} min.`);
    }
    if (banUntil) target.bans.delete(key);

    // Switching rooms: leave the previous one first.
    const data = client.data as SocketData;
    if (data.room && data.key) {
      const previousRoom = data.room;
      this.detach(client, 'left', true);
      this.server.to(previousRoom).emit('roomUsers', { room: previousRoom, users: this.state.roomMembers(previousRoom) });
    }

    data.name = name; data.key = key; data.room = room; data.isAdmin = isAdmin; data.clientId = clientId;
    await client.join(room);
    this.state.addMember(room, { socketId: client.id, name, isAdmin });
    const record: UserRecord = {
      name, status: 'online', room, isAdmin, lastSeen: new Date().toISOString(), socketId: client.id, clientId: clientId || null,
    };
    this.state.users.set(key, record);

    client.emit('joined', { name, room, isAdmin, muted: target.muted.has(key), recovered: lastId > 0 });
    try {
      // State recovery: the client sends the last id it has seen; we return everything after it.
      const messages = lastId > 0 ? await this.chat.getAfter(room, lastId) : await this.chat.getRecent(room);
      client.emit('history', { room, messages, recovered: lastId > 0, after: lastId });
    } catch (e) {
      this.logger.error(`History failed: ${(e as Error).message}`);
      client.emit('errorMessage', { code: 'HISTORY_FAILED', message: 'Could not load message history.' });
    }

    client.to(room).emit('notice', { room, kind: 'join', text: `${name} joined #${room}`, time: new Date().toISOString() });
    this.broadcastAll(room);
    return { ok: true, name, room, isAdmin };
  }

  @SubscribeMessage('leave')
  leave(@ConnectedSocket() client: Socket): Ack {
    const data = client.data as SocketData;
    if (data.room && data.key) {
      this.detach(client, 'left');
      this.markOffline(data.key);
      data.room = undefined; data.name = undefined; data.key = undefined; data.isAdmin = false;
    }
    return { ok: true };
  }

  // ---------------------------------------------------------------- messages
  @SubscribeMessage('sendMessage')
  async sendMessage(@ConnectedSocket() client: Socket, @MessageBody() body: any): Promise<Ack> {
    const data = client.data as SocketData;
    if (!data.name || !data.room || !data.key) return this.fail(client, 'NOT_JOINED', 'Join a room first.');
    const text = String(body?.text ?? '').trim().slice(0, MAX_TEXT);
    if (!text) return { ok: false, code: 'EMPTY', error: 'Empty message.' };

    if (this.state.rooms.get(data.room)?.muted.has(data.key)) {
      return this.fail(client, 'MUTED', 'You are muted in this room by an admin.');
    }

    const retryAfterMs = this.limiter.check(data.key);
    if (retryAfterMs > 0) {
      const payload = {
        code: 'RATE_LIMITED', retryAfterMs, limit: this.limiter['max'], windowMs: this.limiter['windowMs'],
        message: `Rate limit exceeded: max ${this.limiter['max']} messages per ${this.limiter['windowMs'] / 1000}s. Message rejected.`,
      };
      client.emit('rateLimited', payload);
      return { ok: false, code: 'RATE_LIMITED', error: payload.message };
    }

    try {
      const message = await this.chat.create(data.room, data.name, text);
      this.server.to(data.room).emit('message', message);
      client.to(data.room).emit('typing', { room: data.room, user: data.name, isTyping: false });
      this.stats.recordMessage(data.room, data.name);
      return { ok: true, id: message.id };
    } catch (e) {
      this.logger.error(`Persist failed: ${(e as Error).message}`);
      return this.fail(client, 'PERSIST_FAILED', 'Message could not be saved.');
    }
  }

  @SubscribeMessage('typing')
  typing(@ConnectedSocket() client: Socket, @MessageBody() body: any) {
    const data = client.data as SocketData;
    if (!data.name || !data.room || !data.key) return;
    if (this.state.rooms.get(data.room)?.muted.has(data.key)) return;
    client.to(data.room).emit('typing', { room: data.room, user: data.name, isTyping: Boolean(body?.isTyping) });
  }

  // ---------------------------------------------------------------- admin: kick / mute
  @SubscribeMessage('admin:mute')
  mute(@ConnectedSocket() client: Socket, @MessageBody() body: any): Ack { return this.moderate(client, 'mute', body?.target); }
  @SubscribeMessage('admin:unmute')
  unmute(@ConnectedSocket() client: Socket, @MessageBody() body: any): Ack { return this.moderate(client, 'unmute', body?.target); }
  @SubscribeMessage('admin:kick')
  kick(@ConnectedSocket() client: Socket, @MessageBody() body: any): Ack { return this.moderate(client, 'kick', body?.target); }

  private moderate(client: Socket, action: 'mute' | 'unmute' | 'kick', rawTarget: unknown): Ack {
    const data = client.data as SocketData;
    if (!data.isAdmin || !data.room || !data.key || this.state.users.get(data.key)?.socketId !== client.id) return this.fail(client, 'FORBIDDEN', 'Admin permission required.');
    const room = data.room;
    const key = String(rawTarget ?? '').trim().toLowerCase();
    const member = this.state.findMember(room, key);
    if (!member) return this.fail(client, 'NOT_FOUND', 'User is not in this room.');
    if (member.isAdmin) return this.fail(client, 'FORBIDDEN', 'Admins cannot be muted or kicked.');
    const roomState = this.state.getRoom(room);
    const time = new Date().toISOString();
    const targetSocket = this.server.sockets.sockets.get(member.socketId);
    if (!targetSocket || !targetSocket.connected) return this.fail(client, 'NOT_FOUND', 'User is no longer connected.');

    if (action === 'mute' || action === 'unmute') {
      if (action === 'mute') roomState.muted.add(key); else roomState.muted.delete(key);
      const muted = action === 'mute';
      if (muted) this.server.to(room).emit('typing', { room, user: member.name, isTyping: false });
      targetSocket?.emit('muteStatus', { room, muted });
      this.server.to(room).emit('notice', {
        room, kind: action, time,
        text: muted ? `${member.name} was muted by ${data.name}` : `${member.name} was unmuted by ${data.name}`,
      });
      this.server.to(room).emit('roomUsers', { room, users: this.state.roomMembers(room) });
      return { ok: true };
    }

    // kick: remove from the room and ban from rejoining it for KICK_BAN_MINUTES
    roomState.bans.set(key, Date.now() + this.banMs);
    roomState.muted.delete(key);
    if (targetSocket) {
      const td = targetSocket.data as SocketData;
      targetSocket.emit('kicked', { room, by: data.name, banMinutes: this.banMs / 60_000 });
      targetSocket.leave(room);
      this.state.removeMember(room, targetSocket.id);
      this.server.to(room).emit('typing', { room, user: member.name, isTyping: false });
      this.limiter.forget(key);
      td.room = undefined; td.name = undefined; td.key = undefined; td.isAdmin = false;
    }
    const rec = this.state.users.get(key);
    if (rec) { rec.status = 'offline'; rec.room = null; rec.socketId = null; rec.isAdmin = false; rec.lastSeen = time; }
    this.persistUser(key);
    this.server.to(room).emit('notice', { room, kind: 'kick', time, text: `${member.name} was kicked from #${room} by ${data.name}` });
    this.broadcastAll(room);
    return { ok: true };
  }

  // ---------------------------------------------------------------- helpers
  private detach(client: Socket, kind: 'left', silentPresence = false) {
    const data = client.data as SocketData;
    if (!data.room || !data.name) return;
    const room = data.room;
    this.state.removeMember(room, client.id);
    client.leave(room);
    client.to(room).emit('typing', { room, user: data.name, isTyping: false });
    this.server.to(room).emit('notice', { room, kind, text: `${data.name} left #${room}`, time: new Date().toISOString() });
    if (!silentPresence) this.broadcastAll(room);
  }

  private markOffline(key: string) {
    const rec = this.state.users.get(key);
    if (rec) { rec.status = 'offline'; rec.room = null; rec.socketId = null; rec.isAdmin = false; rec.lastSeen = new Date().toISOString(); }
    this.state.trimOffline();
    this.persistUser(key);
    this.broadcastAll();
  }

  private persistUser(key: string) {
    const rec = this.state.users.get(key);
    if (!rec) return;
    this.db.users
      .updateOne({ name: key }, { $set: { displayName: rec.name, lastSeen: new Date(rec.lastSeen), lastRoom: rec.room } }, { upsert: true })
      .catch((e: Error) => this.logger.warn(`Could not save user: ${e.message}`));
  }

  /** Presence is sent to EVERY connected client (online + offline roster); room lists too. */
  private broadcastAll(room?: string) {
    if (room) this.server.to(room).emit('roomUsers', { room, users: this.state.roomMembers(room) });
    this.server.emit('presence', this.presencePayload());
    this.server.emit('rooms', this.state.roomList());
    this.stats.touch();
  }

  private presencePayload() {
    return { users: this.state.presence(), onlineCount: this.state.onlineCount() };
  }

  private fail(client: Socket, code: string, message: string): Ack {
    client.emit('errorMessage', { code, message });
    return { ok: false, code, error: message };
  }

  private safeEqual(a: string, b: string) {
    const ba = Buffer.from(a); const bb = Buffer.from(b);
    return ba.length === bb.length && timingSafeEqual(ba, bb);
  }
}
