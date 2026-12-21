import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { Public } from '../../common/decorators/public.decorator';
import { RequireEntitlement } from '../../common/decorators/require-entitlement.decorator';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { EntitlementGuard } from '../../common/guards/entitlement.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PublicRateLimitGuard } from '../../common/guards/public-rate-limit.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { AccessProvisioningService } from './access-provisioning.service';
import {
  CreateProvisioningCredentialDto,
  DispatchProvisioningDto,
  ListProvisioningAttemptsDto,
  ProvisioningCallbackDto,
} from './dto/access-provisioning.dto';

/*
 * DP-MASTER WP-14.S6. Sending an approved change to its provider, and keeping the credentials
 * a provider signs its confirmation with. Sending needs access-requests.provision and the
 * same standing as confirming by hand (the service checks it against the request); the
 * credentials are access-requests.manage (HR and administrators).
 */
@Controller('access-provisioning')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class AccessProvisioningController {
  constructor(private readonly service: AccessProvisioningService) {}

  @Get('providers')
  @Permissions('access-requests.read')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'read')
  providers() {
    return this.service.providers();
  }

  @Get('attempts')
  @Permissions('access-requests.read')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'read')
  attempts(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListProvisioningAttemptsDto,
  ) {
    return this.service.listAttempts(user, q.requestId);
  }

  @Post('attempts')
  @Permissions('access-requests.provision')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'assign')
  dispatch(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DispatchProvisioningDto,
  ) {
    return this.service.dispatch(user, dto);
  }

  @Get('credentials')
  @Permissions('access-requests.manage')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'manage')
  credentials(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listCredentials(user);
  }

  @Post('credentials')
  @Permissions('access-requests.manage')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'manage')
  createCredential(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProvisioningCredentialDto,
  ) {
    return this.service.createCredential(user, dto);
  }

  @Post('credentials/:id/revoke')
  @Permissions('access-requests.manage')
  @RequirePermission(ENTITY_KEYS.ACCESS_REQUESTS, 'manage')
  revokeCredential(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.revokeCredential(user, id);
  }
}
