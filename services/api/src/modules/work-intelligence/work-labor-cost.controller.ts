import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
import { LaborCostQueryDto } from './dto/work-intelligence.dto';
import { RetainerAsOfQueryDto } from './dto/work-retainers.dto';
import { WorkLaborCostService } from './work-labor-cost.service';

/*
 * Project labor cost and margin (WP-15.S1, ADR-0032: work-intelligence). The caller
 * must hold project-costs.read (ITEM-0251, ADR-0033: the CEO and the administrators;
 * HR holds the rates but not a project's cost). Held tenant-wide it reaches any project
 * of the tenant; a narrower grant is held to the projects read scope, which answers 404.
 */
@Controller('work-labor-cost')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_INTELLIGENCE)
export class WorkLaborCostController {
  constructor(private readonly service: WorkLaborCostService) {}

  @Get('projects/:projectId')
  @Permissions('project-costs.read')
  @RequirePermission(ENTITY_KEYS.PROJECT_COSTS, 'read')
  project(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() query: LaborCostQueryDto,
  ) {
    return this.service.project(user, projectId, query);
  }

  /** Retainer value consumed in the period holding asOf (WP-15.S2). */
  @Get('projects/:projectId/retainer')
  @Permissions('project-costs.read')
  @RequirePermission(ENTITY_KEYS.PROJECT_COSTS, 'read')
  retainer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() query: RetainerAsOfQueryDto,
  ) {
    return this.service.retainerValue(user, projectId, query.asOf);
  }
}
