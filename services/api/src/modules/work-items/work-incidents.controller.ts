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
  ActionNoteDto,
  AssignInvestigatorDto,
  CloseIncidentDto,
  CreateIncidentActionDto,
  ListIncidentActionsDto,
  ListIncidentsDto,
  ListServiceFeedbackDto,
  RecordInvestigationDto,
  RecordServiceFeedbackDto,
  ReportIncidentDto,
  UpdateIncidentActionDto,
  VersionedReasonDto,
} from './dto/work-incident.dto';
import { WorkIncidentsService } from './work-incidents.service';

/*
 * Operational incidents, hazards, corrective actions and service feedback (WP-37.S2).
 * Four privileges, not work-items.*: `report` (any employee; also the owner of an action
 * completing it), `read` (scoped by employee access level), `investigate` (the assigned
 * investigator) and `manage` (assign, verify, close, reopen, void). Whose records a caller
 * reaches, and what of each they see, is decided in the service.
 *
 * There is deliberately NO DELETE route: a report is withdrawn or voided with a reason.
 * Static segments (`mine`, `actions`, `feedback`, `summary`) are declared before `:id`.
 */
@Controller('work-incidents')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkIncidentsController {
  constructor(private readonly service: WorkIncidentsService) {}

  @Post()
  @Permissions('work-incidents.report')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'create')
  report(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReportIncidentDto,
  ) {
    return this.service.report(user, dto);
  }

  @Get('mine')
  @Permissions('work-incidents.report')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'create')
  mine(@CurrentUser() user: AuthenticatedUser, @Query() q: ListIncidentsDto) {
    return this.service.mine(user, q);
  }

  @Get('mine/:id')
  @Permissions('work-incidents.report')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'create')
  findMine(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.findMine(user, id);
  }

  @Post('mine/:id/withdraw')
  @Permissions('work-incidents.report')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'create')
  withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: VersionedReasonDto,
  ) {
    return this.service.withdraw(user, id, dto);
  }

  @Get('actions/mine')
  @Permissions('work-incidents.report')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'create')
  myActions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListIncidentActionsDto,
  ) {
    return this.service.myActions(user, q);
  }

  @Post('actions/:actionId/complete')
  @Permissions('work-incidents.report')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'create')
  completeAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('actionId', new ParseUUIDPipe()) actionId: string,
    @Body() dto: ActionNoteDto,
  ) {
    return this.service.completeAction(user, actionId, dto);
  }

  @Get('actions')
  @Permissions('work-incidents.read')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'read')
  listActions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListIncidentActionsDto,
  ) {
    return this.service.listActions(user, q);
  }

  @Post('feedback')
  @Permissions('work-incidents.report')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'create')
  recordFeedback(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RecordServiceFeedbackDto,
  ) {
    return this.service.recordFeedback(user, dto);
  }

  @Get('feedback/mine')
  @Permissions('work-incidents.report')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'create')
  myFeedback(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListServiceFeedbackDto,
  ) {
    return this.service.myFeedback(user, q);
  }

  @Get('feedback')
  @Permissions('work-incidents.read')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'read')
  listFeedback(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListServiceFeedbackDto,
  ) {
    return this.service.listFeedback(user, q);
  }

  @Post('feedback/:feedbackId/acknowledge')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  acknowledgeFeedback(
    @CurrentUser() user: AuthenticatedUser,
    @Param('feedbackId', new ParseUUIDPipe()) feedbackId: string,
    @Body() dto: ActionNoteDto,
  ) {
    return this.service.acknowledgeFeedback(user, feedbackId, dto);
  }

  @Get('summary')
  @Permissions('work-incidents.read')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'read')
  summary(@CurrentUser() user: AuthenticatedUser) {
    return this.service.summary(user);
  }

  @Get()
  @Permissions('work-incidents.read')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'read')
  list(@CurrentUser() user: AuthenticatedUser, @Query() q: ListIncidentsDto) {
    return this.service.list(user, q);
  }

  @Get(':id')
  @Permissions('work-incidents.read')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'read')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.findOne(user, id);
  }

  @Post(':id/investigator')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  assignInvestigator(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignInvestigatorDto,
  ) {
    return this.service.assignInvestigator(user, id, dto);
  }

  @Patch(':id/investigation')
  @Permissions('work-incidents.investigate')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'write')
  recordInvestigation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RecordInvestigationDto,
  ) {
    return this.service.recordInvestigation(user, id, dto);
  }

  @Post(':id/close')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CloseIncidentDto,
  ) {
    return this.service.close(user, id, dto);
  }

  @Post(':id/reopen')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  reopen(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: VersionedReasonDto,
  ) {
    return this.service.reopen(user, id, dto);
  }

  @Post(':id/void')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  voidIncident(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: VersionedReasonDto,
  ) {
    return this.service.voidIncident(user, id, dto);
  }

  @Post(':id/actions')
  @Permissions('work-incidents.investigate')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'write')
  createAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateIncidentActionDto,
  ) {
    return this.service.createAction(user, id, dto);
  }

  @Patch(':id/actions/:actionId')
  @Permissions('work-incidents.investigate')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'write')
  updateAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('actionId', new ParseUUIDPipe()) actionId: string,
    @Body() dto: UpdateIncidentActionDto,
  ) {
    return this.service.updateAction(user, id, actionId, dto);
  }

  @Post(':id/actions/:actionId/verify')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  verifyAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('actionId', new ParseUUIDPipe()) actionId: string,
    @Body() dto: ActionNoteDto,
  ) {
    return this.service.verifyAction(user, id, actionId, dto);
  }

  @Post(':id/actions/:actionId/close')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  closeAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('actionId', new ParseUUIDPipe()) actionId: string,
    @Body() dto: ActionNoteDto,
  ) {
    return this.service.closeAction(user, id, actionId, dto);
  }

  @Post(':id/actions/:actionId/cancel')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  cancelAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('actionId', new ParseUUIDPipe()) actionId: string,
    @Body() dto: VersionedReasonDto,
  ) {
    return this.service.cancelAction(user, id, actionId, dto);
  }

  @Post(':id/actions/:actionId/reopen')
  @Permissions('work-incidents.manage')
  @RequirePermission(ENTITY_KEYS.WORK_INCIDENTS, 'manage')
  reopenAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('actionId', new ParseUUIDPipe()) actionId: string,
    @Body() dto: VersionedReasonDto,
  ) {
    return this.service.reopenAction(user, id, actionId, dto);
  }
}
