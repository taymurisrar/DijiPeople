import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { DocumentsModule } from '../documents/documents.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SlaModule } from '../sla/sla.module';
import { ServiceCasesController } from './service-cases.controller';
import { ServiceCasesService } from './service-cases.service';
import { ServiceCasesSweepService } from './service-cases-sweep.service';

@Module({
  imports: [
    AuditModule,
    DocumentsModule,
    NotificationsModule,
    PrismaModule,
    SlaModule,
  ],
  controllers: [ServiceCasesController],
  providers: [ServiceCasesService, ServiceCasesSweepService],
  exports: [ServiceCasesService],
})
export class ServiceCasesModule {}
