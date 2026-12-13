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
import { WorkLaborCostService } from './work-labor-cost.service';

/*
 * Project labor cost and margin (WP-15.S1, ADR-0032: work-intelligence). The caller
 * must hold labor-rates.read AND reach the project: the service resolves the project
 * through the projects module's own read scope, which answers 404 otherwise.
 */
@Controller('work-labor-cost')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_INTELLIGENCE)
export class WorkLaborCostController {
  constructor(private readonly service: WorkLaborCostService) {}

  @Get('projects/:projectId')
  @Permissions('labor-rates.read')
  @RequirePermission(ENTITY_KEYS.LABOR_RATES, 'read')
  project(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() query: LaborCostQueryDto,
  ) {
    return this.service.project(user, projectId, query);
  }
}
