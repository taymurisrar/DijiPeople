import { Module } from '@nestjs/common';
import { SecretEncryptionService } from '../../common/security/secret-encryption.service';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { ProjectsModule } from '../projects/projects.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantSettingsModule } from '../tenant-settings/tenant-settings.module';
import { EmployeeSkillsController } from './employee-skills.controller';
import { EmployeeSkillsService } from './employee-skills.service';
import { SkillsController } from './skills.controller';
import { SkillsService } from './skills.service';
import { SkillRequirementsController } from './skill-requirements.controller';
import { SkillRequirementsService } from './skill-requirements.service';
import { CertificationTypesController } from './certification-types.controller';
import { CertificationsController } from './certifications.controller';
import { CertificationsService } from './certifications.service';
import { CertificationsSweepService } from './certifications-sweep.service';
import { TrainingAssignmentsController } from './training-assignments.controller';
import { TrainingAssignmentsService } from './training-assignments.service';
import { TrainingQuizzesController } from './training-quizzes.controller';
import { TrainingQuizzesService } from './training-quizzes.service';
import { QualificationsController } from './qualifications.controller';
import { QualificationsService } from './qualifications.service';
import { CompetenciesController } from './competencies.controller';
import { CompetenciesService } from './competencies.service';
import { KpiDefinitionsController } from './kpi-definitions.controller';
import { KpiDefinitionsService } from './kpi-definitions.service';
import { KpiAssignmentsController } from './kpi-assignments.controller';
import { KpiAssignmentsService } from './kpi-assignments.service';
import { KpiSourcesController } from './kpi-sources.controller';
import { KpiSourcesService } from './kpi-sources.service';
import { DevelopmentController } from './development.controller';
import { DevelopmentService } from './development.service';
import { TrainingRulesController } from './training-rules.controller';
import { TrainingRulesService } from './training-rules.service';
import { TrainingSweepService } from './training-sweep.service';
import { TrainingCoursesController } from './training-courses.controller';
import { TrainingCoursesService } from './training-courses.service';
import {
  WorkRetainerSetupController,
  WorkRetainersController,
} from './work-retainers.controller';
import { WorkRetainersService } from './work-retainers.service';
import { WorkZoneService } from './work-zone.service';
import { LaborRatesController } from './labor-rates.controller';
import { LaborRatesService } from './labor-rates.service';
import { WorkLaborCostController } from './work-labor-cost.controller';
import { WorkLaborCostService } from './work-labor-cost.service';
import { WorkPlanningController } from './work-planning.controller';
import { WorkPlanningService } from './work-planning.service';
import { WorkUtilizationController } from './work-utilization.controller';
import { WorkUtilizationService } from './work-utilization.service';

/*
 * DP-MASTER WP-15.S1. Authentic utilization (work-management) and confidential labor
 * cost (work-intelligence). Reads work evidence by query; it imports no work module,
 * so it cannot create an import cycle with them.
 */
@Module({
  imports: [
    AuditModule,
    NotificationsModule,
    PrismaModule,
    ProjectsModule,
    TenantSettingsModule,
  ],
  controllers: [
    WorkUtilizationController,
    LaborRatesController,
    WorkLaborCostController,
    WorkPlanningController,
    WorkRetainersController,
    WorkRetainerSetupController,
    EmployeeSkillsController,
    SkillsController,
    SkillRequirementsController,
    TrainingCoursesController,
    TrainingAssignmentsController,
    TrainingQuizzesController,
    QualificationsController,
    DevelopmentController,
    CompetenciesController,
    KpiDefinitionsController,
    KpiAssignmentsController,
    KpiSourcesController,
    TrainingRulesController,
    CertificationTypesController,
    CertificationsController,
  ],
  providers: [
    WorkUtilizationService,
    LaborRatesService,
    WorkLaborCostService,
    WorkPlanningService,
    WorkRetainersService,
    EmployeeSkillsService,
    SkillsService,
    SkillRequirementsService,
    TrainingCoursesService,
    TrainingAssignmentsService,
    TrainingQuizzesService,
    QualificationsService,
    DevelopmentService,
    CompetenciesService,
    KpiDefinitionsService,
    KpiAssignmentsService,
    KpiSourcesService,
    TrainingRulesService,
    TrainingSweepService,
    CertificationsService,
    CertificationsSweepService,
    SecretEncryptionService,
    WorkZoneService,
  ],
  // Digests read the aggregate headline (WP-29.S1).
  exports: [
    WorkUtilizationService,
    WorkPlanningService,
    WorkZoneService,
    QualificationsService,
  ],
})
export class WorkIntelligenceModule {}
