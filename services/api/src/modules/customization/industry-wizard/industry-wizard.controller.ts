import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ENTITY_KEYS } from '../../../common/constants/rbac-matrix';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import {
  Permissions,
  RequirePermission,
} from '../../../common/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-request.interface';
import {
  ApplyIndustrySetupDto,
  IndustrySelectionDto,
} from './industry-wizard.dto';
import { IndustryWizardService } from './industry-wizard.service';

/*
 * DP-MASTER/WP-25.S1. Industry setup wizard. Available to every plan (modules are
 * only ever enabled within the plan the tenant already has), so it carries no
 * entitlement of its own; it reuses the existing settings permissions, because
 * what it changes is tenant settings, tenant feature overrides and the work
 * profile catalogue. Seeing the preview needs `settings.read`; applying needs
 * `settings.update`, and the work-profile part additionally needs
 * `work-profiles.manage` (reported in the preview, never silently skipped).
 */
@Controller('industry-wizard')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class IndustryWizardController {
  constructor(private readonly service: IndustryWizardService) {}

  @Get('catalog')
  @Permissions('settings.read')
  @RequirePermission(ENTITY_KEYS.SETTINGS, 'read')
  catalog(@CurrentUser() user: AuthenticatedUser) {
    return this.service.catalog(user);
  }

  @Post('preview')
  @Permissions('settings.read')
  @RequirePermission(ENTITY_KEYS.SETTINGS, 'read')
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: IndustrySelectionDto,
  ) {
    return this.service.preview(user, dto);
  }

  @Post('apply')
  @Permissions('settings.update')
  @RequirePermission(ENTITY_KEYS.SETTINGS, 'configure')
  apply(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ApplyIndustrySetupDto,
  ) {
    return this.service.apply(user, dto);
  }
}
