import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { DailyUpdatesModule } from '../daily-updates/daily-updates.module';
import { WorkIntelligenceModule } from '../work-intelligence/work-intelligence.module';
import { WorkItemsModule } from '../work-items/work-items.module';
import { WorkDashboardsController } from './work-dashboards.controller';
import { WorkDashboardsService } from './work-dashboards.service';

/*
 * DP-MASTER WP-18.S1. Role dashboards (executive, manager, employee): aggregates read
 * through the services the list pages use, under the caller's own scope, each with
 * the filter that reproduces it on the list it drills to. No tables of its own.
 */
@Module({
  imports: [
    ApprovalsModule,
    DailyUpdatesModule,
    PrismaModule,
    WorkIntelligenceModule,
    WorkItemsModule,
  ],
  controllers: [WorkDashboardsController],
  providers: [WorkDashboardsService],
})
export class WorkDashboardsModule {}
