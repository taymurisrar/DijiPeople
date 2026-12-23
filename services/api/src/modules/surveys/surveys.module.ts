import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SurveysController } from './surveys.controller';
import { SurveysService } from './surveys.service';

@Module({
  imports: [AuditModule, NotificationsModule, PrismaModule],
  controllers: [SurveysController],
  providers: [SurveysService],
})
export class SurveysModule {}
