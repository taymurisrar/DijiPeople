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
import {
  AssignTrainingDto,
  CompleteContentDto,
  ListTrainingAssignmentsDto,
  RejectTrainingDto,
  SubmitTrainingDto,
} from './dto/training-assignments.dto';
import { TrainingAssignmentsService } from './training-assignments.service';

/*
 * Training assignments (WP-12.S4). The employee-facing actions (mine, start, progress,
 * submit, read) need training.read and the service restricts them to the employee's own
 * assignment. Assigning, reviewing and cancelling need training.assign and act only inside the
 * caller's employee write scope.
 */
@Controller('training/assignments')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class TrainingAssignmentsController {
  constructor(private readonly service: TrainingAssignmentsService) {}

  @Get('mine')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  mine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListTrainingAssignmentsDto,
  ) {
    return this.service.mine(user, query);
  }

  @Get()
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListTrainingAssignmentsDto,
  ) {
    return this.service.list(user, query);
  }

  @Post()
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AssignTrainingDto,
  ) {
    return this.service.assign(user, dto);
  }

  @Get(':id')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Post(':id/start')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  start(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.start(user, id);
  }

  @Post(':id/progress')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  progress(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CompleteContentDto,
  ) {
    return this.service.completeContent(user, id, dto);
  }

  @Post(':id/submit')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SubmitTrainingDto,
  ) {
    return this.service.submit(user, id, dto);
  }

  @Post(':id/approve')
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.approve(user, id);
  }

  @Post(':id/reject')
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectTrainingDto,
  ) {
    return this.service.reject(user, id, dto);
  }

  @Post(':id/cancel')
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.cancel(user, id);
  }
}
