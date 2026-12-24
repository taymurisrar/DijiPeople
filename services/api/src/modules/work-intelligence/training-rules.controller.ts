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
  CreateTrainingRuleDto,
  ListTrainingRulesDto,
  UpdateTrainingRuleDto,
} from './dto/training-assignments.dto';
import { TrainingRulesService } from './training-rules.service';
import { TrainingSweepService } from './training-sweep.service';

/* Auto-assignment rules (WP-12.S4): training.assign. */
@Controller('training/rules')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class TrainingRulesController {
  constructor(
    private readonly service: TrainingRulesService,
    private readonly sweep: TrainingSweepService,
  ) {}

  @Get()
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListTrainingRulesDto,
  ) {
    return this.service.list(user, query);
  }

  @Post()
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTrainingRuleDto,
  ) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTrainingRuleDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/archive')
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archive(user, id);
  }

  @Post(':id/restore')
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.restore(user, id);
  }

  /** Apply this one rule now instead of waiting for the next sweep. */
  @Post(':id/apply')
  @Permissions('training.assign')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'assign')
  async apply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.service.find(user, id);
    const assigned = await this.sweep.applyRules(user.tenantId, new Date(), id);
    return { assigned };
  }
}
