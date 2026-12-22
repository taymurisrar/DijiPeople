import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AnnouncementsService } from './announcements.service';

/*
 * DP-MASTER WP-13.S2. Announces a scheduled notice once its publish time has come. The claim
 * (notifiedAt) and the durable workflow event are written in one transaction by the service, so two
 * instances or two passes announce it once.
 */
@Injectable()
export class AnnouncementsSweepService
  implements OnModuleInit, OnModuleDestroy
{
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly announcements: AnnouncementsService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(
      () => void this.announcements.announceDue(),
      60_000,
    );
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
