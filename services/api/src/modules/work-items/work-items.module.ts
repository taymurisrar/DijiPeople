import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectsModule } from '../projects/projects.module';
import { WorkIntelligenceModule } from '../work-intelligence/work-intelligence.module';
import { ProjectLifecycleController } from './project-lifecycle.controller';
import { ProjectTemplatesController } from './project-templates.controller';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { ProjectTemplatesService } from './project-templates.service';
import {
  AccessRequestsController,
  AccessResourcesController,
} from './access-requests.controller';
import { AccessRequestsService } from './access-requests.service';
import { AccessResourcesService } from './access-resources.service';
import { AccessProvisioningCallbackController } from './access-provisioning-callback.controller';
import { AccessProvisioningController } from './access-provisioning.controller';
import { AccessProvisioningRegistry } from './access-provisioning.providers';
import { AccessProvisioningService } from './access-provisioning.service';
import { SecretEncryptionService } from '../../common/security/secret-encryption.service';
import { ClearanceController } from './clearance.controller';
import {
  WorkAssetReportsController,
  WorkAssetSchedulesController,
} from './work-asset-care.controller';
import { WorkAssetCareScheduler } from './work-asset-care.scheduler';
import { WorkAssetCareService } from './work-asset-care.service';
import { ClearanceService } from './clearance.service';
import { WorkBlockersController } from './work-blockers.controller';
import { WorkBlockersService } from './work-blockers.service';
import { WorkAssetHolderService } from './work-asset-holder.service';
import { WorkAssetsController } from './work-assets.controller';
import { WorkAssetsService } from './work-assets.service';
import { WorkDowntimeController } from './work-downtime.controller';
import { WorkDowntimeService } from './work-downtime.service';
import { WorkIncidentsController } from './work-incidents.controller';
import { WorkIncidentsService } from './work-incidents.service';
import { WorkQualityController } from './work-quality.controller';
import { WorkQualityService } from './work-quality.service';
import { WorkDecisionsController } from './work-decisions.controller';
import { WorkDecisionsService } from './work-decisions.service';
import { WorkDiscussionsController } from './work-discussions.controller';
import { WorkDiscussionsService } from './work-discussions.service';
import { WorkDutiesController } from './work-duties.controller';
import { WorkDutiesService } from './work-duties.service';
import { WorkDutyGenerationScheduler } from './work-duty-generation.scheduler';
import { WorkItemsController } from './work-items.controller';
import { WorkItemsService } from './work-items.service';
import { WorkQueuesController } from './work-queues.controller';
import { WorkQueuesService } from './work-queues.service';
import {
  WorkOpenShiftsController,
  WorkRosterController,
  WorkShiftSwapsController,
} from './work-roster.controller';
import { WorkRosterService } from './work-roster.service';

@Module({
  imports: [
    AuditModule,
    NotificationsModule,
    PrismaModule,
    ProjectsModule,
    WorkIntelligenceModule,
  ],
  controllers: [
    WorkItemsController,
    ProjectTemplatesController,
    ProjectLifecycleController,
    WorkQueuesController,
    WorkBlockersController,
    WorkDowntimeController,
    WorkAssetsController,
    AccessResourcesController,
    AccessRequestsController,
    ClearanceController,
    AccessProvisioningController,
    AccessProvisioningCallbackController,
    WorkAssetSchedulesController,
    WorkAssetReportsController,
    WorkQualityController,
    WorkIncidentsController,
    WorkDutiesController,
    WorkDecisionsController,
    WorkDiscussionsController,
    WorkRosterController,
    WorkOpenShiftsController,
    WorkShiftSwapsController,
  ],
  providers: [
    WorkItemsService,
    ProjectTemplatesService,
    ProjectLifecycleService,
    WorkQueuesService,
    WorkBlockersService,
    WorkDowntimeService,
    WorkAssetsService,
    WorkAssetHolderService,
    AccessResourcesService,
    AccessRequestsService,
    ClearanceService,
    AccessProvisioningRegistry,
    AccessProvisioningService,
    // Not global; provided here as AgentModule does, so provider credentials are stored encrypted.
    SecretEncryptionService,
    WorkAssetCareService,
    WorkAssetCareScheduler,
    WorkQualityService,
    WorkIncidentsService,
    WorkDutiesService,
    WorkDecisionsService,
    WorkDiscussionsService,
    WorkRosterService,
    // Off unless WORK_DUTY_GENERATION_ENABLED=true (WP-36.S2).
    WorkDutyGenerationScheduler,
  ],
  exports: [
    WorkItemsService,
    WorkQueuesService,
    WorkBlockersService,
    WorkDutiesService,
    WorkDecisionsService,
    WorkRosterService,
  ],
})
export class WorkItemsModule {}
