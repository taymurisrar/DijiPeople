import {
  Body,
  Controller,
  Delete,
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
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { EntitlementGuard } from '../../common/guards/entitlement.guard';
import { RequireEntitlement } from '../../common/decorators/require-entitlement.decorator';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  CoverageDto,
  CreateOpenShiftDto,
  CreateShiftSwapDto,
  DecideShiftSwapDto,
  DeleteRosterEntryDto,
  ListOpenShiftsDto,
  ListRosterDto,
  ListShiftSwapsDto,
  RespondShiftSwapDto,
  RosterPeriodDto,
  SwapCandidatesDto,
  UpsertRosterEntryDto,
} from './dto/work-roster.dto';
import { WorkRosterService } from './work-roster.service';

/*
 * The roster (WP-09.S3): the calendar, the open shifts board and shift swaps. Three
 * controllers over one service, all behind the work-management entitlement.
 *
 * Reading and the employee's own actions (claim, request, answer, cancel) take
 * roster.read; the service decides by employee identity that they act on their own
 * records, so no wider key is needed. Changing someone else's day, withdrawing an
 * open shift and deciding a swap take roster.manage and the caller's write reach.
 * Overriding approved leave needs roster.exception, checked in the service because
 * only some assignments are an exception. Nothing is deleted outright except a
 * roster entry, which is how a day returns to the schedule pattern.
 */
@Controller('work-roster')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkRosterController {
  constructor(private readonly service: WorkRosterService) {}

  @Get()
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListRosterDto) {
    return this.service.list(user, query);
  }

  @Get('mine')
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  mine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: RosterPeriodDto,
  ) {
    return this.service.mine(user, query);
  }

  @Get('shifts')
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  shifts(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listShifts(user);
  }

  @Get('coverage')
  @Permissions('roster.manage')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  coverage(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CoverageDto,
  ) {
    return this.service.coverage(user, query);
  }

  @Put('entries')
  @Permissions('roster.manage')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  upsertEntry(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertRosterEntryDto,
  ) {
    return this.service.upsertEntry(user, dto);
  }

  @Delete('entries')
  @Permissions('roster.manage')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  clearEntry(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DeleteRosterEntryDto,
  ) {
    return this.service.clearEntry(user, query);
  }
}

@Controller('work-open-shifts')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkOpenShiftsController {
  constructor(private readonly service: WorkRosterService) {}

  @Post()
  @Permissions('roster.manage')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOpenShiftDto,
  ) {
    return this.service.createOpenShift(user, dto);
  }

  @Get()
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListOpenShiftsDto,
  ) {
    return this.service.listOpenShifts(user, query);
  }

  @Post(':id/claim')
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  claim(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.claimOpenShift(user, id);
  }

  @Post(':id/cancel')
  @Permissions('roster.manage')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.cancelOpenShift(user, id);
  }
}

@Controller('work-shift-swaps')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkShiftSwapsController {
  constructor(private readonly service: WorkRosterService) {}

  @Post()
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateShiftSwapDto,
  ) {
    return this.service.createSwap(user, dto);
  }

  @Get()
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListShiftSwapsDto,
  ) {
    return this.service.listSwaps(user, query);
  }

  /** Who a swap may be proposed to: id, name and code only, at most twenty. */
  @Get('candidates')
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  candidates(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SwapCandidatesDto,
  ) {
    return this.service.swapCandidates(user, query);
  }

  @Get('candidates/:employeeId/shifts')
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  candidateShifts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Query() query: RosterPeriodDto,
  ) {
    return this.service.candidateShifts(user, employeeId, query);
  }

  @Post(':id/respond')
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  respond(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RespondShiftSwapDto,
  ) {
    return this.service.respondToSwap(user, id, dto);
  }

  @Post(':id/decide')
  @Permissions('roster.manage')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DecideShiftSwapDto,
  ) {
    return this.service.decideSwap(user, id, dto);
  }

  @Post(':id/cancel')
  @Permissions('roster.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.cancelSwap(user, id);
  }
}
