import './env';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: (config.get<string>('FRONTEND_ORIGIN') || 'http://localhost:3000').split(',') });
  const port = Number(config.get<string>('PORT') || 4000);
  await app.listen(port);
  console.log(`Chat server running at http://localhost:${port}`);
  console.log(`  Socket.IO (WebSocket) : ws://localhost:${port}/socket.io`);
  console.log(`  SSE statistics stream : http://localhost:${port}/api/stats/stream`);
}
bootstrap();
