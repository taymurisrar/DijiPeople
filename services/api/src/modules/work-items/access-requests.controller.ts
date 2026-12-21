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
import { AccessRequestsService } from './access-requests.service';
import { AccessResourcesService } from './access-resources.service';
import {
  AccessNoteDto,
  AccessReasonDto,
  ConfirmAccessDto,
  CreateAccessRequestDto,
  CreateAccessResourceDto,
  ListAccessRequestsDto,
  ListAccessResourcesDto,
  UpdateAccessResourceDto,
} from './dto/access.dto';

/*
 * DP-MASTER WP-14.S3. The access catalogue. Anyone who can read access requests can read it
 * (they choose from it); keeping it is access-requests.manage. Nothing is deleted.
 */
@Controller('access-resources')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class AccessResourcesController {
  constructor(private readonly service: AccessResourcesService) {}

  @Get()
  @Permissions('access-requests.read')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListAccessResourcesDto,
  ) {
    return this.service.list(user, q);
  }

  @Get(':id')
  @Permissions('access-requests.read')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'read')
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.detail(user, id);
  }

  @Post()
  @Permissions('access-requests.manage')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAccessResourceDto,
  ) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @Permissions('access-requests.manage')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateAccessResourceDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/archive')
  @Permissions('access-requests.manage')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archive(user, id);
  }
}

/*
 * Requests. Who may take each step is decided by the service from the request itself (the
 * resource owner decides, the named provisioner confirms, nobody acts on their own request),
 * so the route keys are the broad "may take part" keys: every role holds approve and provision
 * at SELF, HR at organisation level.
 */
@Controller('access-requests')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class AccessRequestsController {
  constructor(private readonly service: AccessRequestsService) {}

  @Get()
  @Permissions('access-requests.read')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListAccessRequestsDto,
  ) {
    return this.service.list(user, q);
  }

  @Get(':id')
  @Permissions('access-requests.read')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'read')
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.detail(user, id);
  }

  @Post()
  @Permissions('access-requests.request')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAccessRequestDto,
  ) {
    return this.service.create(user, dto);
  }

  @Post(':id/cancel')
  @Permissions('access-requests.request')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'create')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AccessNoteDto,
  ) {
    return this.service.cancel(user, id, dto);
  }

  @Post(':id/approve')
  @Permissions('access-requests.approve')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'approve')
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AccessNoteDto,
  ) {
    return this.service.approve(user, id, dto);
  }

  @Post(':id/reject')
  @Permissions('access-requests.approve')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'approve')
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AccessNoteDto,
  ) {
    return this.service.reject(user, id, dto);
  }

  @Post(':id/request-revoke')
  @Permissions('access-requests.approve')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'approve')
  requestRevoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AccessReasonDto,
  ) {
    return this.service.requestRevoke(user, id, dto);
  }

  @Post(':id/start-provisioning')
  @Permissions('access-requests.provision')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'assign')
  startProvisioning(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.startProvisioning(user, id);
  }

  @Post(':id/confirm-provisioned')
  @Permissions('access-requests.provision')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'assign')
  confirmProvisioned(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ConfirmAccessDto,
  ) {
    return this.service.confirmProvisioned(user, id, dto);
  }

  @Post(':id/report-failure')
  @Permissions('access-requests.provision')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'assign')
  reportFailure(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AccessReasonDto,
  ) {
    return this.service.reportFailure(user, id, dto);
  }

  @Post(':id/confirm-revoked')
  @Permissions('access-requests.provision')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'assign')
  confirmRevoked(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ConfirmAccessDto,
  ) {
    return this.service.confirmRevoked(user, id, dto);
  }
}
