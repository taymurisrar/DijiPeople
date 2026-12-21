import {
  Body,
  Controller,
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
  CloseAssetReportDto,
  CreateAssetReportDto,
  CreateMaintenanceScheduleDto,
  ListAssetReportsDto,
  ListMaintenanceSchedulesDto,
  UpdateMaintenanceScheduleDto,
} from './dto/work-asset-care.dto';
import { WorkAssetCareService } from './work-asset-care.service';

/*
 * DP-MASTER WP-14.S5. Recurring maintenance plans: the register keepers only
 * (work-assets.manage). The same pass the timer runs is available as POST
 * /work-asset-schedules/run for one tenant.
 */
@Controller('work-asset-schedules')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkAssetSchedulesController {
  constructor(private readonly service: WorkAssetCareService) {}

  @Get()
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListMaintenanceSchedulesDto,
  ) {
    return this.service.listSchedules(user, q);
  }

  @Post()
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateMaintenanceScheduleDto,
  ) {
    return this.service.createSchedule(user, dto);
  }

  @Post('run')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  run(@CurrentUser() user: AuthenticatedUser) {
    return this.service.runNow(user);
  }

  @Patch(':id')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateMaintenanceScheduleDto,
  ) {
    return this.service.updateSchedule(user, id, dto);
  }
}

/*
 * Loss and damage reports. Filing is the holder's own act (work-assets.acknowledge, the same
 * holder-self key) or a keeper's; reading is the reporter's own reports, or all of them for a
 * keeper; closing is for the keepers (work-assets.manage). A report never touches payroll.
 */
@Controller('work-asset-reports')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkAssetReportsController {
  constructor(private readonly service: WorkAssetCareService) {}

  @Get()
  @Permissions('work-assets.read')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListAssetReportsDto,
  ) {
    return this.service.listReports(user, q);
  }

  @Get(':id')
  @Permissions('work-assets.read')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'read')
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.getReport(user, id);
  }

  @Post()
  @Permissions('work-assets.acknowledge')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'write')
  file(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAssetReportDto,
  ) {
    return this.service.fileReport(user, dto);
  }

  @Post(':id/close')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CloseAssetReportDto,
  ) {
    return this.service.closeReport(user, id, dto);
  }
}
