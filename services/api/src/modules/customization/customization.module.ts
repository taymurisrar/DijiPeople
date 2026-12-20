import { Module } from '@nestjs/common';

import { PrismaModule } from '../../common/prisma/prisma.module';
import { SecretEncryptionService } from '../../common/security/secret-encryption.service';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { TenantSettingsModule } from '../tenant-settings/tenant-settings.module';
import { WorkProfilesModule } from '../work-profiles/work-profiles.module';
import { CustomizationController } from './customization.controller';
import { CustomizationRuntimeController } from './customization-runtime.controller';
import { CustomizationAccessGuard } from './customization-access.guard';
import { CustomizationService } from './customization.service';
import { ModuleReconciliationService } from './module-reconciliation.service';
import { PackageAlmController } from './package-alm.controller';
import { PackageAlmService } from './package-alm.service';
import { PackagePortableReader } from './package-portable.reader';
import { IndustryWizardController } from './industry-wizard/industry-wizard.controller';
import { IndustryWizardService } from './industry-wizard/industry-wizard.service';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    AuditModule,
    WorkProfilesModule,
    TenantSettingsModule,
  ],
  controllers: [
    CustomizationController,
    CustomizationRuntimeController,
    PackageAlmController,
    IndustryWizardController,
  ],
  providers: [
    CustomizationService,
    CustomizationAccessGuard,
    ModuleReconciliationService,
    PackageAlmService,
    PackagePortableReader,
    IndustryWizardService,
    // Not global: provided per module, as AgentModule does for DLP.
    SecretEncryptionService,
  ],
  exports: [CustomizationService, PackageAlmService],
})
export class CustomizationModule {}
