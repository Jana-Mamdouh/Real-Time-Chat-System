import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ChatGateway } from './chat/chat.gateway';
import { ChatService } from './chat/chat.service';
import { ChatState } from './chat/chat.state';
import { DatabaseService } from './database/database.service';
import { RestController } from './rest/rest.controller';
import { StatsController } from './stats/stats.controller';
import { StatsService } from './stats/stats.service';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  // One application serves REST + SSE (controllers) and WebSocket (gateway) from the same HTTP server/port.
  controllers: [RestController, StatsController],
  providers: [
    {
      provide: DatabaseService,
      inject: [ConfigService],
      useFactory: async (config: ConfigService) => {
        const db = new DatabaseService(config);
        await db.connect();
        return db;
      },
    },
    ChatState, ChatService, StatsService, ChatGateway],
})
export class AppModule {}
