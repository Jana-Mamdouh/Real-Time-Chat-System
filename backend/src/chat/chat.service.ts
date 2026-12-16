import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService, MessageDoc } from '../database/database.service';
import { ChatMessage } from './types';

@Injectable()
export class ChatService implements OnModuleInit {
  private seq = 0;
  private tail: Promise<unknown> = Promise.resolve();
  readonly historyLimit: number;

  constructor(private readonly db: DatabaseService, config: ConfigService) {
    this.historyLimit = Number(config.get('HISTORY_LIMIT') || 50);
  }

  /** The sequence counter continues from the highest stored id, so ids survive restarts. */
  async onModuleInit() {
    const last = await this.db.messages.findOne().sort({ seq: -1 }).lean();
    this.seq = last?.seq ?? 0;
  }

  private toMessage(d: MessageDoc): ChatMessage {
    return { id: d.seq, room: d.room, user: d.user, text: d.text, createdAt: new Date(d.createdAt).toISOString() };
  }

  /**
   * Assigns the next id and stores the message. Calls are queued so that messages are
   * stored and broadcast in id order (important for the "last received id" recovery cursor).
   */
  create(room: string, user: string, text: string): Promise<ChatMessage> {
    const run = async () => {
      const doc: MessageDoc = { seq: ++this.seq, room, user, text, createdAt: new Date() };
      await this.db.messages.create(doc);
      return this.toMessage(doc);
    };
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => undefined);
    return result;
  }

  /** State recovery: every message of the room that came after `afterId`, oldest first. */
  async getAfter(room: string, afterId: number, limit = 1000): Promise<ChatMessage[]> {
    const docs = await this.db.messages.find({ room, seq: { $gt: afterId } }).sort({ seq: 1 }).limit(limit).lean();
    return docs.map((d) => this.toMessage(d as MessageDoc));
  }

  /** History for a first join: the latest `limit` messages, oldest first. */
  async getRecent(room: string, limit = this.historyLimit): Promise<ChatMessage[]> {
    const docs = await this.db.messages.find({ room }).sort({ seq: -1 }).limit(limit).lean();
    return docs.reverse().map((d) => this.toMessage(d as MessageDoc));
  }

  async distinctRooms(): Promise<string[]> {
    return this.db.messages.distinct('room');
  }
}
