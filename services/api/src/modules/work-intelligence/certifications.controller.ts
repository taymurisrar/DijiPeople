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
  CreateCertificationDto,
  ListCertificationsDto,
  RenewCertificationDto,
  RevokeCertificationDto,
} from './dto/certifications.dto';
import { CertificationsService } from './certifications.service';

/*
 * Certificates (WP-12.S6). Reading is certifications.read (the service narrows it to the
 * caller's own and their employee read scope), submitting and renewing is
 * certifications.submit (own, or HR for a person in reach), verifying and revoking is
 * certifications.manage and never for your own certificate.
 */
@Controller('certifications')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class CertificationsController {
  constructor(private readonly service: CertificationsService) {}

  @Get()
  @Permissions('certifications.read')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCertificationsDto,
  ) {
    return this.service.list(user, query);
  }

  @Get(':id')
  @Permissions('certifications.read')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Post()
  @Permissions('certifications.submit')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCertificationDto,
  ) {
    return this.service.create(user, dto);
  }

  @Post(':id/renew')
  @Permissions('certifications.submit')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'create')
  renew(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RenewCertificationDto,
  ) {
    return this.service.renew(user, id, dto);
  }

  @Post(':id/verify')
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  verify(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.verify(user, id);
  }

  @Post(':id/revoke')
  @Permissions('certifications.manage')
  @RequirePermission(ENTITY_KEYS.CERTIFICATIONS, 'manage')
  revoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RevokeCertificationDto,
  ) {
    return this.service.revoke(user, id, dto);
  }
}
