import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import mongoose, { Model, Schema } from 'mongoose';

export type MessageDoc = { seq: number; room: string; user: string; text: string; createdAt: Date };
export type UserDoc = { name: string; lastSeen: Date; lastRoom: string | null };

/**
 * MongoDB connection + collections.
 *   messages : { seq (unique), room, user, text, createdAt }   index { room, seq }
 *   users    : { name (unique, lower-cased), displayName, lastSeen, lastRoom }
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  messages!: Model<MessageDoc>;
  users!: Model<any>;

  constructor(private readonly config: ConfigService) {}

  /** Called by the async provider factory in AppModule, so every dependent provider starts only after MongoDB is ready. */
  async connect() {
    const uri = this.config.get<string>('MONGODB_URI');
    if (!uri) throw new Error('MONGODB_URI is required (copy backend/.env.example to backend/.env).');
    const dbName = this.config.get<string>('MONGODB_DB') || 'cs425_live_chat';
    try {
      await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 8000 });
    } catch (e) {
      this.logger.error(`Cannot connect to MongoDB (${(e as Error).message}). Check MONGODB_URI.`);
      throw e;
    }

    const messageSchema = new Schema<MessageDoc>(
      {
        seq: { type: Number, required: true, unique: true },
        room: { type: String, required: true },
        user: { type: String, required: true },
        text: { type: String, required: true },
        createdAt: { type: Date, required: true },
      },
      { versionKey: false, collection: 'messages' },
    );
    messageSchema.index({ room: 1, seq: 1 });

    const userSchema = new Schema(
      {
        name: { type: String, required: true, unique: true },
        displayName: { type: String, required: true },
        lastSeen: { type: Date, required: true },
        lastRoom: { type: String, default: null },
      },
      { versionKey: false, collection: 'users' },
    );

    this.messages = (mongoose.models.Message as Model<MessageDoc>) || mongoose.model<MessageDoc>('Message', messageSchema);
    this.users = mongoose.models.User || mongoose.model('User', userSchema);
    await Promise.all([this.messages.init(), this.users.init()]);
    this.logger.log(`MongoDB connected (db: ${dbName}) - messages are persisted.`);
  }

  async onModuleDestroy() {
    await mongoose.disconnect();
  }

  get isConnected() {
    return mongoose.connection.readyState === 1;
  }
}
