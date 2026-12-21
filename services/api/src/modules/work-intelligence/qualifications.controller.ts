import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  Permissions,
  RequirePermission,
} from '../../common/decorators/permissions.decorator';
import { RequireEntitlement } from '../../common/decorators/require-entitlement.decorator';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { EntitlementGuard } from '../../common/guards/entitlement.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  CreateQualificationRequirementDto,
  EligibilityQueryDto,
  ListQualificationRequirementsDto,
} from './dto/qualifications.dto';
import { QualificationsService } from './qualifications.service';

/*
 * Queue qualification requirements and eligibility (WP-12.S7). Reading follows
 * certifications.read (a person always reads their own eligibility; someone else's needs the
 * employee read scope); defining or retiring a requirement follows certifications.manage.
 */
@Controller('qualifications')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class QualificationsController {
  constructor(private readonly service: QualificationsService) {}

  @Get('requirements')
  @Permissions('certifications.read')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListQualificationRequirementsDto,
  ) {
    return this.service.list(user, query);
  }

  @Post('requirements')
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateQualificationRequirementDto,
  ) {
    return this.service.create(user, dto);
  }

  @Post('requirements/:id/archive')
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.setActive(user, id, false);
  }

  @Post('requirements/:id/restore')
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.setActive(user, id, true);
  }

  @Get('eligibility')
  @Permissions('certifications.read')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'read')
  eligibility(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: EligibilityQueryDto,
  ) {
    return this.service.eligibility(user, query);
  }
}
