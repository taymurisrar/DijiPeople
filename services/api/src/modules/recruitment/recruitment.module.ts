import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantSettingsModule } from '../tenant-settings/tenant-settings.module';
import { ApplicationsController } from './applications.controller';
import { CandidateIdentityResolutionService } from './candidate-identity-resolution.service';
import { CandidatesController } from './candidates.controller';
import { DocumentParsingService } from './document-parsing.service';
import { JobOpeningsController } from './job-openings.controller';
import { RecruitmentPipelinesController } from './recruitment-pipelines.controller';
import { RecruitmentRepository } from './recruitment.repository';
import { RecruitmentScoringService } from './recruitment-scoring.service';
import { RecruitmentService } from './recruitment.service';
import { RequisitionsController } from './requisitions/requisitions.controller';
import { RequisitionsService } from './requisitions/requisitions.service';

@Module({
  imports: [
    JwtModule.register({}),
    TenantSettingsModule,
    NotificationsModule,
    AuditModule,
  ],
  controllers: [
    JobOpeningsController,
    RecruitmentPipelinesController,
    CandidatesController,
    ApplicationsController,
    RequisitionsController,
  ],
  providers: [
    RecruitmentRepository,
    RecruitmentService,
    RequisitionsService,
    RecruitmentScoringService,
    CandidateIdentityResolutionService,
    DocumentParsingService,
    JwtAuthGuard,
    PermissionsGuard,
  ],
  exports: [RecruitmentRepository, RecruitmentService],
})
export class RecruitmentModule {}
