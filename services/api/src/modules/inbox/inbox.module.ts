import { Module } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { ApprovalsModule } from '../approvals/approvals.module';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';
import { InboxWorkService } from './inbox-work.service';

@Module({
  imports: [ApprovalsModule],
  controllers: [InboxController],
  providers: [InboxService, InboxWorkService, JwtAuthGuard, PermissionsGuard],
  exports: [InboxService],
})
export class InboxModule {}
