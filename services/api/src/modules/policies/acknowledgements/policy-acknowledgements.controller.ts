import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import {
  Permissions,
  RequirePermission,
} from '../../../common/decorators/permissions.decorator';
import { RequireEntitlement } from '../../../common/decorators/require-entitlement.decorator';
import { ENTITY_KEYS } from '../../../common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../../../common/constants/tenant-features';
import { EntitlementGuard } from '../../../common/guards/entitlement.guard';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-request.interface';
import {
  AcknowledgeDto,
  CreateCampaignDto,
  NewVersionDto,
} from './acknowledgement.dto';
import { PolicyAcknowledgementsService } from './policy-acknowledgements.service';

/*
 * Policy acknowledgement campaigns (WP-13.S3). A separate controller from /policies so that the fixed
 * routes here can never be read as a policy id. policy-acknowledgements.read / .acknowledge are the
 * caller's own requests and own acknowledgement; policies.manage launches, reminds, closes and
 * versions campaigns and reads who has acknowledged. Sold with work management for now.
 */
@Controller('policy-acknowledgements')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class PolicyAcknowledgementsController {
  constructor(private readonly service: PolicyAcknowledgementsService) {}

  @Get('mine')
  @Permissions('policy-acknowledgements.read')
  @RequirePermission(ENTITY_KEYS.POLICY_ACKNOWLEDGEMENTS, 'read')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.service.mine(user);
  }

  @Get('mine/:id')
  @Permissions('policy-acknowledgements.read')
  @RequirePermission(ENTITY_KEYS.POLICY_ACKNOWLEDGEMENTS, 'read')
  mineGet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.mineGet(user, id);
  }

  @Post('mine/:id/acknowledge')
  @Permissions('policy-acknowledgements.acknowledge')
  @RequirePermission(ENTITY_KEYS.POLICY_ACKNOWLEDGEMENTS, 'create')
  acknowledge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AcknowledgeDto,
    @Req() req: Request,
  ) {
    const agent = req.headers['user-agent'];
    return this.service.acknowledge(user, id, dto, {
      ipAddress: req.ip,
      userAgent: typeof agent === 'string' ? agent : undefined,
    });
  }

  @Get('campaigns')
  @Permissions('policies.manage')
  @RequirePermission(ENTITY_KEYS.POLICIES, 'manage')
  manageList(@CurrentUser() user: AuthenticatedUser) {
    return this.service.manageList(user);
  }

  @Get('policy-options')
  @Permissions('policies.manage')
  @RequirePermission(ENTITY_KEYS.POLICIES, 'manage')
  policyOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.service.policyOptions(user);
  }

  @Get('audience-options')
  @Permissions('policies.manage')
  @RequirePermission(ENTITY_KEYS.POLICIES, 'manage')
  audienceOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.service.audienceOptions(user);
  }

  @Post('campaigns')
  @Permissions('policies.manage')
  @RequirePermission(ENTITY_KEYS.POLICIES, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCampaignDto,
  ) {
    return this.service.create(user, dto);
  }

  @Get('campaigns/:id')
  @Permissions('policies.manage')
  @RequirePermission(ENTITY_KEYS.POLICIES, 'manage')
  manageGet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.manageGet(user, id);
  }

  @Post('campaigns/:id/remind')
  @Permissions('policies.manage')
  @RequirePermission(ENTITY_KEYS.POLICIES, 'manage')
  remind(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.remind(user, id);
  }

  @Post('campaigns/:id/close')
  @Permissions('policies.manage')
  @RequirePermission(ENTITY_KEYS.POLICIES, 'manage')
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.close(user, id);
  }

  @Post('campaigns/:id/new-version')
  @Permissions('policies.manage')
  @RequirePermission(ENTITY_KEYS.POLICIES, 'manage')
  newVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: NewVersionDto,
  ) {
    return this.service.newVersion(user, id, dto);
  }
}
