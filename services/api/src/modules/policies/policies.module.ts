import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PolicyAcknowledgementsController } from './acknowledgements/policy-acknowledgements.controller';
import { PolicyAcknowledgementsService } from './acknowledgements/policy-acknowledgements.service';
import { PoliciesController } from './policies.controller';
import { PolicyResolverService } from './policy-resolver.service';
import { PoliciesService } from './policies.service';

@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [PoliciesController, PolicyAcknowledgementsController],
  providers: [
    PoliciesService,
    PolicyResolverService,
    PolicyAcknowledgementsService,
  ],
  exports: [PoliciesService, PolicyResolverService],
})
export class PoliciesModule {}
