import { Controller, Get, MessageEvent, Sse } from '@nestjs/common';
import { Observable, interval, map, merge, startWith, throttleTime } from 'rxjs';
import { StatsService } from './stats.service';

@Controller('stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  /** One-off JSON snapshot (handy for debugging with curl). */
  @Get()
  snapshot() {
    return this.stats.snapshot();
  }

  /**
   * Server-Sent Events: GET /api/stats/stream
   * Pushes a snapshot immediately, every second, and right after chat/presence changes.
   */
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    const ticks$ = interval(1000);
    const changes$ = this.stats.changes$.pipe(throttleTime(200, undefined, { leading: true, trailing: true }));
    return merge(ticks$, changes$).pipe(
      startWith(0),
      map(() => ({ type: 'stats', data: this.stats.snapshot() }) as MessageEvent),
    );
  }
}
