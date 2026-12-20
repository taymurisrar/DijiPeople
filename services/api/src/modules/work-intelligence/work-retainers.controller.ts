import {
  Body,
  Controller,
  Delete,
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
  CreateRetainerDto,
  RetainerAsOfQueryDto,
  UpdateRetainerDto,
} from './dto/work-retainers.dto';
import { WorkRetainersService } from './work-retainers.service';

/*
 * Retainer hours consumption (WP-15.S2 residual 2): minutes and balances only, no
 * value, so it is work-management (Growth and Enterprise) and needs the same reach
 * as the other project hours figures.
 */
@Controller('work-retainers')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkRetainersController {
  constructor(private readonly service: WorkRetainersService) {}

  @Get('projects/:projectId/consumption')
  @Permissions('projects.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  consumption(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() query: RetainerAsOfQueryDto,
  ) {
    return this.service.consumption(user, projectId, query);
  }
}

/*
 * Retainer terms (ITEM-0258). Every write is a financial act and needs
 * project-costs.manage as well as projects.update: terms are never managed through
 * the general projects privilege. Hours and period are work-management (Growth and
 * Enterprise). The allocated value, currency and contract reference are commercial
 * figures (ADR-0032: Enterprise only), refused to a tenant without work-intelligence
 * in the service, and shown only to a caller holding project-costs.read.
 */
@Controller('work-retainer-setup')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkRetainerSetupController {
  constructor(private readonly service: WorkRetainersService) {}

  @Get('projects/:projectId')
  @Permissions('projects.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return this.service.list(user, projectId);
  }

  @Post('projects/:projectId')
  @Permissions('projects.update', 'project-costs.manage')
  @RequirePermission(ENTITY_KEYS.PROJECT_COSTS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: CreateRetainerDto,
  ) {
    return this.service.create(user, projectId, dto);
  }

  @Patch('projects/:projectId/:id')
  @Permissions('projects.update', 'project-costs.manage')
  @RequirePermission(ENTITY_KEYS.PROJECT_COSTS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateRetainerDto,
  ) {
    return this.service.update(user, projectId, id, dto);
  }

  @Delete('projects/:projectId/:id')
  @Permissions('projects.update', 'project-costs.manage')
  @RequirePermission(ENTITY_KEYS.PROJECT_COSTS, 'manage')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.remove(user, projectId, id);
  }
}
