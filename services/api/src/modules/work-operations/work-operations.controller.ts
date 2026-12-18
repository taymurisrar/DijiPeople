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
import {
  HealthAlertsQueryDto,
  TimelineQueryDto,
} from './dto/work-operations.dto';
import { WorkOperationsService } from './work-operations.service';

/*
 * The operations center (WP-18.S2, ADR-0032: work-management, Growth and Enterprise).
 * It reuses the work-items read permissions: what each call covers is decided by the
 * caller's reach on employees, inside the same services the list pages call. The
 * overview and accountability need reach beyond oneself; the health alerts and the
 * timeline work for everyone and cover only the people the caller can reach, so an
 * employee sees their own.
 */
@Controller('work-operations')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkOperationsController {
  constructor(private readonly service: WorkOperationsService) {}

  @Get('overview')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.service.overview(user);
  }

  @Get('accountability')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  accountability(@CurrentUser() user: AuthenticatedUser) {
    return this.service.accountability(user);
  }

  @Get('health-alerts')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  healthAlerts(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: HealthAlertsQueryDto,
  ) {
    return this.service.healthAlerts(user, query);
  }

  @Get('timeline')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  timeline(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TimelineQueryDto,
  ) {
    return this.service.timeline(user, query);
  }
}

/**
 * The delivery forecast reads work-intelligence (Enterprise), so it sits behind that
 * entitlement and the project read permission the planning forecast itself needs.
 */
@Controller('work-operations')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_INTELLIGENCE)
export class WorkOperationsForecastController {
  constructor(private readonly service: WorkOperationsService) {}

  @Get('forecast')
  @Permissions('work-items.read', 'projects.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  forecast(@CurrentUser() user: AuthenticatedUser) {
    return this.service.forecast(user);
  }
}
