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
  CreateDowntimeDto,
  DowntimeSummaryDto,
  ListDowntimeDto,
  RejectDowntimeDto,
  ReportDowntimeDto,
  ReviewDowntimeDto,
  SetDowntimeCauseDto,
  UpdateDowntimeDto,
  VoidDowntimeDto,
} from './dto/work-downtime.dto';
import { WorkDowntimeService } from './work-downtime.service';

/*
 * Equipment and asset downtime (WP-38.S3). Its own privileges, not work-items.*: an
 * outage removes capacity from the people it names, so recording one is an act of
 * authority. Whose events a caller reaches is decided in the service by their access
 * level on employees, as for blockers.
 */
@Controller('work-downtime')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkDowntimeController {
  constructor(private readonly service: WorkDowntimeService) {}

  @Get()
  @Permissions('work-downtime.read')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'read')
  list(@CurrentUser() user: AuthenticatedUser, @Query() q: ListDowntimeDto) {
    return this.service.list(user, q);
  }

  @Get('summary')
  @Permissions('work-downtime.read')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'read')
  summary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: DowntimeSummaryDto,
  ) {
    return this.service.summary(user, q);
  }

  /** The caller's own reports and how each was reviewed. Declared before `:id`. */
  @Get('mine')
  @Permissions('work-downtime.report')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'create')
  mine(@CurrentUser() user: AuthenticatedUser, @Query() q: ListDowntimeDto) {
    return this.service.mine(user, q);
  }

  @Post('report')
  @Permissions('work-downtime.report')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'create')
  report(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReportDowntimeDto,
  ) {
    return this.service.report(user, dto);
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

  @Post()
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDowntimeDto,
  ) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateDowntimeDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/confirm')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReviewDowntimeDto,
  ) {
    return this.service.confirm(user, id, dto.note);
  }

  @Post(':id/reject')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectDowntimeDto,
  ) {
    return this.service.reject(user, id, dto.note);
  }

  @Post(':id/cause')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  setCause(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SetDowntimeCauseDto,
  ) {
    return this.service.setCause(user, id, dto.cause, dto.note);
  }

  @Post(':id/void')
  @Permissions('work-downtime.manage')
  @RequirePermission(ENTITY_KEYS.WORK_DOWNTIME, 'manage')
  voidEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: VoidDowntimeDto,
  ) {
    return this.service.voidEvent(user, id, dto.reason);
  }
}
