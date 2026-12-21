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
  ReturnWorkAssetDto,
  TransferWorkAssetDto,
  UpdateWorkAssetDto,
  UpdateWorkAssetMaintenanceDto,
} from './dto/work-asset.dto';
import {
  ListUnacknowledgedAssetsDto,
  RequestAssetReturnDto,
} from './dto/work-asset-holder.dto';
import { WorkAssetHolderService } from './work-asset-holder.service';
import { WorkAssetsService } from './work-assets.service';

/*
 * The reusable asset register. WP-14.S1 moved it off the borrowed work-downtime.* keys onto
 * its own work-assets.read / manage / assign (owner decision recorded in the slice): reading
 * the register, keeping it, and putting equipment in someone's hands are three different
 * powers. A caller whose read is SELF sees only what they hold. Purchase cost is a fourth,
 * separate privilege (work-asset-costs.*) checked in the service. Assets are retired,
 * assignments ended and maintenance voided: there is no DELETE.
 */
@Controller('work-assets')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkAssetsController {
  constructor(
    private readonly service: WorkAssetsService,
    private readonly holder: WorkAssetHolderService,
  ) {}

  /** Declared before `:id` so the literal path is not read as an asset id. */
  @Get('unacknowledged')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  unacknowledged(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListUnacknowledgedAssetsDto,
  ) {
    return this.holder.unacknowledged(user, q);
  }

  @Get()
  @Permissions('work-assets.read')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'read')
  list(@CurrentUser() user: AuthenticatedUser, @Query() q: ListWorkAssetsDto) {
    return this.service.list(user, q);
  }

  @Post()
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWorkAssetDto,
  ) {
    return this.service.create(user, dto);
  }

  @Get(':id')
  @Permissions('work-assets.read')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'read')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.findOne(user, id);
  }

  @Patch(':id')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateWorkAssetDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/retire')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  retire(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.retire(user, id, dto.reason);
  }

  @Get(':id/assignments')
  @Permissions('work-assets.read')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'read')
  listAssignments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.listAssignments(user, id);
  }

  @Post(':id/assignments')
  @Permissions('work-assets.assign')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'assign')
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignWorkAssetDto,
  ) {
    return this.service.assign(user, id, dto);
  }

  @Post(':id/assignments/:assignmentId/end')
  @Permissions('work-assets.assign')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'assign')
  endAssignment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('assignmentId', new ParseUUIDPipe()) assignmentId: string,
    @Body() dto: EndWorkAssetAssignmentDto,
  ) {
    return this.service.endAssignment(user, id, assignmentId, dto);
  }

  @Post(':id/acknowledge')
  @Permissions('work-assets.acknowledge')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'write')
  acknowledge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.holder.acknowledge(user, id);
  }

  @Post(':id/return-request')
  @Permissions('work-assets.acknowledge')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'write')
  requestReturn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RequestAssetReturnDto,
  ) {
    return this.holder.requestReturn(user, id, dto);
  }

  @Post(':id/return')
  @Permissions('work-assets.assign')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'assign')
  returnAsset(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReturnWorkAssetDto,
  ) {
    return this.service.returnAsset(user, id, dto);
  }

  @Post(':id/transfer')
  @Permissions('work-assets.assign')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'assign')
  transfer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TransferWorkAssetDto,
  ) {
    return this.service.transfer(user, id, dto);
  }

  @Get(':id/maintenance')
  @Permissions('work-assets.read')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'read')
  listMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() q: ListWorkAssetMaintenanceDto,
  ) {
    return this.service.listMaintenance(user, id, q);
  }

  @Post(':id/maintenance')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  recordMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateWorkAssetMaintenanceDto,
  ) {
    return this.service.recordMaintenance(user, id, dto);
  }

  @Patch(':id/maintenance/:maintenanceId')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  updateMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('maintenanceId', new ParseUUIDPipe()) maintenanceId: string,
    @Body() dto: UpdateWorkAssetMaintenanceDto,
  ) {
    return this.service.updateMaintenance(user, id, maintenanceId, dto);
  }

  @Post(':id/maintenance/:maintenanceId/complete')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  completeMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('maintenanceId', new ParseUUIDPipe()) maintenanceId: string,
    @Body() dto: CompleteWorkAssetMaintenanceDto,
  ) {
    return this.service.completeMaintenance(user, id, maintenanceId, dto);
  }

  @Post(':id/maintenance/:maintenanceId/void')
  @Permissions('work-assets.manage')
  @RequirePermission(ENTITY_KEYS.WORK_ASSETS, 'manage')
  voidMaintenance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('maintenanceId', new ParseUUIDPipe()) maintenanceId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.voidMaintenance(user, id, maintenanceId, dto.reason);
  }
}
