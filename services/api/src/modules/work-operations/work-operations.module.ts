import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { TenantSettingsModule } from '../tenant-settings/tenant-settings.module';
import { WorkIntelligenceModule } from '../work-intelligence/work-intelligence.module';
import { WorkItemsModule } from '../work-items/work-items.module';
import {
  WorkOperationsController,
  WorkOperationsForecastController,
} from './work-operations.controller';
import { WorkOperationsService } from './work-operations.service';

/*
 * DP-MASTER WP-18.S2. The executive operations center: process bottlenecks, approval
 * delays, manager accountability, workforce-health alerts, the employee timeline and
 * the delivery forecast. It owns no tables and no formula of its own: every figure is
 * the total of a list service the list pages already use, read under the caller's
 * scope, or the existing utilization and planning figures.
 */
@Module({
  imports: [
    ApprovalsModule,
    PrismaModule,
    TenantSettingsModule,
    WorkIntelligenceModule,
    WorkItemsModule,
  ],
  controllers: [WorkOperationsController, WorkOperationsForecastController],
  providers: [WorkOperationsService],
})
export class WorkOperationsModule {}
