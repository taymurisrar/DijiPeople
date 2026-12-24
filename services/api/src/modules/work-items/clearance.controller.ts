import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
import { ClearanceService } from './clearance.service';
import {
  ListClearanceDto,
  OpenClearanceDto,
  WaiveClearanceItemDto,
} from './dto/clearance.dto';

/*
 * DP-MASTER WP-14.S4. Clearance of equipment and access for a leaver or mover. Reading is for
 * the person concerned and whoever has them in reach; opening and finishing a case is
 * clearance.manage; waiving an item is clearance.waive (HR and administrators). The service
 * enforces who may waive for a given case: never the person leaving.
 */
@Controller('clearance')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class ClearanceController {
  constructor(private readonly service: ClearanceService) {}

  /** Declared before `:id`. */
  @Get('pending')
  @Permissions('clearance.manage')
  @RequirePermission(ENTITY_KEYS.CLEARANCE, 'manage')
  pending(@CurrentUser() user: AuthenticatedUser) {
    return this.service.pending(user);
  }

  /** The read contract for the exit wizard: the person's latest case. */
  @Get('by-employee/:employeeId')
  @Permissions('clearance.read')
  @RequirePermission(ENTITY_KEYS.CLEARANCE, 'read')
  latest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
  ) {
    return this.service.latestForEmployee(user, employeeId);
  }

  @Get()
  @Permissions('clearance.read')
  @RequirePermission(ENTITY_KEYS.CLEARANCE, 'read')
  list(@CurrentUser() user: AuthenticatedUser, @Query() q: ListClearanceDto) {
    return this.service.list(user, q);
  }

  @Get(':id')
  @Permissions('clearance.read')
  @RequirePermission(ENTITY_KEYS.CLEARANCE, 'read')
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.detail(user, id);
  }

  @Post('open')
  @Permissions('clearance.manage')
  @RequirePermission(ENTITY_KEYS.CLEARANCE, 'manage')
  open(@CurrentUser() user: AuthenticatedUser, @Body() dto: OpenClearanceDto) {
    return this.service.open(user, dto);
  }

  @Post(':id/items/:itemId/waive')
  @Permissions('clearance.waive')
  @RequirePermission(ENTITY_KEYS.CLEARANCE, 'approve')
  waive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('itemId', new ParseUUIDPipe()) itemId: string,
    @Body() dto: WaiveClearanceItemDto,
  ) {
    return this.service.waive(user, id, itemId, dto);
  }

  @Post(':id/complete')
  @Permissions('clearance.manage')
  @RequirePermission(ENTITY_KEYS.CLEARANCE, 'manage')
  complete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.complete(user, id);
  }
}
