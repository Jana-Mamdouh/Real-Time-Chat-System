import { Controller, Get, Param, Query } from '@nestjs/common';
import { ChatService } from '../chat/chat.service';
import { ChatState } from '../chat/chat.state';
import { DatabaseService } from '../database/database.service';

@Controller()
export class RestController {
  constructor(private readonly state: ChatState, private readonly chat: ChatService, private readonly db: DatabaseService) {}

  @Get('health')
  health() {
    return { status: 'ok', mongo: this.db.isConnected ? 'connected' : 'disconnected', uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get('rooms')
  rooms() {
    return this.state.roomList();
  }

  @Get('users')
  users() {
    return { users: this.state.presence(), onlineCount: this.state.onlineCount() };
  }

  /** REST view of the same query the WebSocket "join" uses for state recovery. */
  @Get('rooms/:room/messages')
  messages(@Param('room') room: string, @Query('after') after?: string, @Query('limit') limit?: string) {
    const lastId = Number(after);
    const n = Math.min(Math.max(Number(limit) || 50, 1), 500);
    return Number.isFinite(lastId) && lastId > 0 ? this.chat.getAfter(room.toLowerCase(), lastId, n) : this.chat.getRecent(room.toLowerCase(), n);
  }
}
