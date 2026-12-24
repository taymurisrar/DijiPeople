import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AnnouncementsController } from './announcements.controller';
import { AnnouncementsSweepService } from './announcements-sweep.service';
import { AnnouncementsService } from './announcements.service';

@Module({
  imports: [AuditModule, NotificationsModule, PrismaModule],
  controllers: [AnnouncementsController],
  providers: [AnnouncementsService, AnnouncementsSweepService],
})
export class AnnouncementsModule {}
