import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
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
  BulkScorecardDto,
  EndScorecardDto,
  ListKpiAssignmentsDto,
  SaveScorecardDto,
  SetEligibilityDto,
} from './dto/kpi-assignments.dto';
import { KpiAssignmentsService } from './kpi-assignments.service';

/*
 * KPI assignment (WP-31.S2). Reading is kpi.read and the service narrows it to the caller's own
 * non-financial assignments unless they also hold kpi.assign. Saving, ending and bulk-saving a
 * scorecard is kpi.assign, inside the caller's employee write scope. Eligibility rules belong to
 * the definition, so they are kpi.manage. Static routes come before :definitionId.
 */
@Controller('kpi')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class KpiAssignmentsController {
  constructor(private readonly service: KpiAssignmentsService) {}

  @Get('assignments')
  @Permissions('kpi.read')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListKpiAssignmentsDto,
  ) {
    return this.service.list(user, query);
  }

  @Put('scorecards')
  @Permissions('kpi.assign')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'assign')
  save(@CurrentUser() user: AuthenticatedUser, @Body() dto: SaveScorecardDto) {
    return this.service.save(user, dto);
  }

  @Post('scorecards/bulk')
  @Permissions('kpi.assign')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'assign')
  bulk(@CurrentUser() user: AuthenticatedUser, @Body() dto: BulkScorecardDto) {
    return this.service.bulk(user, dto);
  }

  @Post('scorecards/end')
  @Permissions('kpi.assign')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'assign')
  end(@CurrentUser() user: AuthenticatedUser, @Body() dto: EndScorecardDto) {
    return this.service.end(user, dto);
  }

  @Get('eligibility/:definitionId')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  getEligibility(
    @CurrentUser() user: AuthenticatedUser,
    @Param('definitionId', new ParseUUIDPipe()) definitionId: string,
  ) {
    return this.service.getEligibility(user, definitionId);
  }

  @Put('eligibility/:definitionId')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  setEligibility(
    @CurrentUser() user: AuthenticatedUser,
    @Param('definitionId', new ParseUUIDPipe()) definitionId: string,
    @Body() dto: SetEligibilityDto,
  ) {
    return this.service.setEligibility(user, definitionId, dto);
  }
}
