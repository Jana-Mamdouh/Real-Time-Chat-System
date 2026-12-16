import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Subject } from 'rxjs';
import { ChatState } from '../chat/chat.state';

type Event = { t: number; room: string; user: string };

@Injectable()
export class StatsService {
  private events: Event[] = [];
  private total = 0;
  private readonly windowMs: number;
  readonly changes$ = new Subject<void>();

  constructor(private readonly state: ChatState, config: ConfigService) {
    this.windowMs = Number(config.get('STATS_ACTIVE_WINDOW_MINUTES') || 60) * 60_000;
  }

  /** Called by the chat gateway for every accepted chat message. */
  recordMessage(room: string, user: string) {
    this.events.push({ t: Date.now(), room, user });
    this.total++;
    this.changes$.next();
  }

  /** Called when presence / room membership changes. */
  touch() {
    this.changes$.next();
  }

  private prune(now: number) {
    const cutoff = now - this.windowMs;
    let i = 0;
    while (i < this.events.length && this.events[i].t < cutoff) i++;
    if (i > 0) this.events.splice(0, i);
  }

  snapshot() {
    const now = Date.now();
    this.prune(now);

    const lastMinute = this.events.filter((e) => now - e.t < 60_000);
    const perUser = new Map<string, number>();
    const perRoomMsgs = new Map<string, number>();
    for (const e of this.events) {
      perUser.set(e.user, (perUser.get(e.user) ?? 0) + 1);
      perRoomMsgs.set(e.room, (perRoomMsgs.get(e.room) ?? 0) + 1);
    }

    const rooms = this.state.roomList().map((r) => ({
      name: r.name,
      users: r.users,
      messages: perRoomMsgs.get(r.name) ?? 0,
    }));
    const largest = [...rooms]
      .filter((r) => r.users > 0)
      .sort((a, b) => b.users - a.users || b.messages - a.messages || a.name.localeCompare(b.name))[0];
    const top = [...perUser.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];

    return {
      messagesPerMinute: lastMinute.length,
      largestRoom: largest ? { name: largest.name, users: largest.users } : null,
      mostActiveUser: top ? { name: top[0], messages: top[1] } : null,
      connectedUsers: this.state.onlineCount(),
      activeRooms: rooms.filter((r) => r.users > 0).length,
      totalMessages: this.total,
      rooms,
      windowMinutes: this.windowMs / 60_000,
      timestamp: new Date(now).toISOString(),
    };
  }
}
