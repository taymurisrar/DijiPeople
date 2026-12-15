import { Controller, Get, Query, UseGuards } from '@nestjs/common';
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
import { DashboardQueryDto } from './dto/work-dashboard.dto';
import { WorkDashboardsService } from './work-dashboards.service';

/*
 * Role dashboards (WP-18.S1, ADR-0032: work-management, Growth and Enterprise). They
 * reuse the work-items read permissions: what a caller's tiles cover is decided by
 * their reach on employees, inside the same services the list pages call.
 */
@Controller('work-dashboards')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkDashboardsController {
  constructor(private readonly service: WorkDashboardsService) {}

  @Get('me')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  me(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DashboardQueryDto,
  ) {
    return this.service.me(user, query.role);
  }
}
