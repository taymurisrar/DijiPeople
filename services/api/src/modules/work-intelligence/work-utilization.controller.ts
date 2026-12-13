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
  UtilizationQueryDto,
  UtilizationSourcesQueryDto,
} from './dto/work-intelligence.dto';
import { WorkUtilizationService } from './work-utilization.service';

/*
 * Basic utilization (WP-15.S1, ADR-0032: work-management, Growth and Enterprise).
 * It reuses the work-items permissions: whose figures a caller reaches is decided
 * in the service by their access level on employees, as workload() does.
 */
@Controller('work-utilization')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkUtilizationController {
  constructor(private readonly service: WorkUtilizationService) {}

  @Get()
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: UtilizationQueryDto,
  ) {
    return this.service.utilization(user, query);
  }

  @Get(':employeeId/sources')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  sources(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Query() query: UtilizationSourcesQueryDto,
  ) {
    return this.service.sources(user, employeeId, query);
  }
}
