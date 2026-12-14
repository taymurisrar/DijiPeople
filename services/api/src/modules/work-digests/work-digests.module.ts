import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DailyUpdatesModule } from '../daily-updates/daily-updates.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectsModule } from '../projects/projects.module';
import { WorkIntelligenceModule } from '../work-intelligence/work-intelligence.module';
import { WorkItemsModule } from '../work-items/work-items.module';
import { WorkDigestContentService } from './work-digest-content.service';
import { WorkDigestRunsService } from './work-digest-runs.service';
import { WorkDigestSubscriptionsService } from './work-digest-subscriptions.service';
import { WorkDigestScheduler } from './work-digest.scheduler';
import { WorkDigestsController } from './work-digests.controller';

/*
 * DP-MASTER WP-29.S1. Stakeholder updates and digests: subscriptions, per-audience
 * content built under the subscriber's own scope, idempotent scheduled delivery
 * through the notifications module, and the approval gate for customer reports.
 */
@Module({
  imports: [
    AuditModule,
    AuthModule,
    DailyUpdatesModule,
    NotificationsModule,
    PrismaModule,
    ProjectsModule,
    WorkIntelligenceModule,
    WorkItemsModule,
  ],
  controllers: [WorkDigestsController],
  providers: [
    WorkDigestContentService,
    WorkDigestSubscriptionsService,
    WorkDigestRunsService,
    // Off unless WORK_DIGEST_ENABLED=true.
    WorkDigestScheduler,
  ],
  exports: [WorkDigestRunsService],
})
export class WorkDigestsModule {}
