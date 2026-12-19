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
  AssignWorkAssetDto,
  CompleteWorkAssetMaintenanceDto,
  CreateWorkAssetDto,
  CreateWorkAssetMaintenanceDto,
  EndWorkAssetAssignmentDto,
  ListWorkAssetMaintenanceDto,
  ListWorkAssetsDto,
  ReasonDto,
  UpdateWorkAssetDto,
  UpdateWorkAssetMaintenanceDto,
} from './dto/work-asset.dto';
import { WorkAssetsService } from './work-assets.service';

/*
 * The reusable asset register. It deliberately carries the work-downtime.* keys rather
 * than minting its own: the register exists to name what an outage was about, and the
 * roles that may record an outage are exactly the roles that may keep the register. A
 * dedicated work-assets.* pair is an owner decision for when a second module reads it.
 * Assets are retired, assignments ended and maintenance voided: there is no DELETE.
 */
@Controller('work-assets')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkAssetsController {
  constructor(private readonly service: WorkAssetsService) {}

  @Get()
  @Permissions('work-downtime.read')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'read')
  list(@CurrentUser() user: AuthenticatedUser, @Query() q: ListWorkAssetsDto) {
    return this.service.list(user, q);
  }

  @Post()
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWorkAssetDto,
  ) {
    return this.service.create(user, dto);
  }

  @Get(':id')
  @Permissions('work-downtime.read')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'read')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.findOne(user, id);
  }

  @Patch(':id')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateWorkAssetDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/retire')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  retire(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.retire(user, id, dto.reason);
  }

  @Get(':id/assignments')
  @Permissions('work-downtime.read')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'read')
  listAssignments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.listAssignments(user, id);
  }

  @Post(':id/assignments')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignWorkAssetDto,
  ) {
    return this.service.assign(user, id, dto);
  }

  @Post(':id/assignments/:assignmentId/end')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  endAssignment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('assignmentId', new ParseUUIDPipe()) assignmentId: string,
    @Body() dto: EndWorkAssetAssignmentDto,
  ) {
    return this.service.endAssignment(user, id, assignmentId, dto);
  }

  @Get(':id/maintenance')
  @Permissions('work-downtime.read')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'read')
  listMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() q: ListWorkAssetMaintenanceDto,
  ) {
    return this.service.listMaintenance(user, id, q);
  }

  @Post(':id/maintenance')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  recordMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateWorkAssetMaintenanceDto,
  ) {
    return this.service.recordMaintenance(user, id, dto);
  }

  @Patch(':id/maintenance/:maintenanceId')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  updateMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('maintenanceId', new ParseUUIDPipe()) maintenanceId: string,
    @Body() dto: UpdateWorkAssetMaintenanceDto,
  ) {
    return this.service.updateMaintenance(user, id, maintenanceId, dto);
  }

  @Post(':id/maintenance/:maintenanceId/complete')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  completeMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('maintenanceId', new ParseUUIDPipe()) maintenanceId: string,
    @Body() dto: CompleteWorkAssetMaintenanceDto,
  ) {
    return this.service.completeMaintenance(user, id, maintenanceId, dto);
  }

  @Post(':id/maintenance/:maintenanceId/void')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  voidMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('maintenanceId', new ParseUUIDPipe()) maintenanceId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.voidMaintenance(user, id, maintenanceId, dto.reason);
  }
}
