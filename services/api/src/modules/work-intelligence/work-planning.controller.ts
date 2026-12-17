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
import {
  ProjectBudgetQueryDto,
  ProjectForecastQueryDto,
} from './dto/work-intelligence.dto';
import { WorkPlanningService } from './work-planning.service';

/*
 * Project budget burn (hours) and the delivery forecast (WP-15.S2, ADR-0032:
 * work-intelligence, Enterprise). Minutes and dates only - no rate and no money, so
 * the projects privilege is the gate; money budgets are in work-labor-cost behind
 * project-costs.read (ADR-0033). A project outside the caller's reach is a 404.
 */
@Controller('work-planning')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_INTELLIGENCE)
export class WorkPlanningController {
  constructor(private readonly service: WorkPlanningService) {}

  @Get('projects/:projectId/budget')
  @Permissions('projects.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  budget(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() query: ProjectBudgetQueryDto,
  ) {
    return this.service.budget(user, projectId, query);
  }

  @Get('projects/:projectId/forecast')
  @Permissions('projects.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  forecast(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() query: ProjectForecastQueryDto,
  ) {
    return this.service.forecast(user, projectId, query);
  }
}
