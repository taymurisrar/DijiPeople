import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  CreateCertificationTypeDto,
  ListCertificationTypesDto,
  UpdateCertificationTypeDto,
} from './dto/certifications.dto';
import { CertificationsService } from './certifications.service';

/*
 * Certificate types (WP-12.S6). Everyone with certifications.read lists the active types (the
 * submit form needs them); defining, editing and archiving are certifications.manage.
 */
@Controller('certification-types')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class CertificationTypesController {
  constructor(private readonly service: CertificationsService) {}

  @Get()
  @Permissions('certifications.read')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCertificationTypesDto,
  ) {
    return this.service.listTypes(user, query);
  }

  @Post()
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCertificationTypeDto,
  ) {
    return this.service.createType(user, dto);
  }

  @Patch(':id')
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCertificationTypeDto,
  ) {
    return this.service.updateType(user, id, dto);
  }

  @Post(':id/archive')
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archiveType(user, id);
  }

  @Post(':id/restore')
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.restoreType(user, id);
  }
}
