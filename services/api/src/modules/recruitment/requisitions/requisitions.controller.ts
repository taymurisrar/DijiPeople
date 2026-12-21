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
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import {
  Permissions,
  RequirePermission,
} from '../../../common/decorators/permissions.decorator';
import { RequireEntitlement } from '../../../common/decorators/require-entitlement.decorator';
import { ENTITY_KEYS } from '../../../common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../../../common/constants/tenant-features';
import { EntitlementGuard } from '../../../common/guards/entitlement.guard';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-request.interface';
import {
  CreateRequisitionDto,
  DecideRequisitionDto,
  ListBudgetsDto,
  ListRequisitionsDto,
  SubmitRequisitionDto,
  UpdateRequisitionDto,
  UpsertBudgetDto,
} from './requisition.dto';
import { RequisitionsService } from './requisitions.service';

/*
 * Hiring requisitions and headcount budgets (WP-07.S1). Reading is recruitment.requisition.read (the
 * service narrows it to what you raised, manage or can reach); raising one is ...create; deciding is
 * ...approve (the service checks you are the hiring manager's manager, or HR, and never the requester);
 * budgets and the headcount exception are ...manage. Opening the position is the existing recruitment
 * create right, because it creates a job opening.
 */
@Controller('hiring-requisitions')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.RECRUITMENT)
export class RequisitionsController {
  constructor(private readonly service: RequisitionsService) {}

  @Get()
  @Permissions('recruitment.requisition.read')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListRequisitionsDto,
  ) {
    return this.service.list(user, q);
  }

  @Get('options')
  @Permissions('recruitment.requisition.read')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'read')
  options(@CurrentUser() user: AuthenticatedUser) {
    return this.service.options(user);
  }

  @Get('budgets')
  @Permissions('recruitment.requisition.read')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'read')
  listBudgets(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListBudgetsDto,
  ) {
    return this.service.listBudgets(user, q);
  }

  @Put('budgets')
  @Permissions('recruitment.requisition.manage')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'manage')
  upsertBudget(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertBudgetDto,
  ) {
    return this.service.upsertBudget(user, dto);
  }

  @Get(':id')
  @Permissions('recruitment.requisition.read')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Post()
  @Permissions('recruitment.requisition.create')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateRequisitionDto,
  ) {
    return this.service.create(user, dto);
  }

  @Put(':id')
  @Permissions('recruitment.requisition.create')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'create')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateRequisitionDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/submit')
  @Permissions('recruitment.requisition.create')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'create')
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SubmitRequisitionDto,
  ) {
    return this.service.submit(user, id, dto);
  }

  @Post(':id/cancel')
  @Permissions('recruitment.requisition.create')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'create')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.cancel(user, id);
  }

  @Post(':id/decision')
  @Permissions('recruitment.requisition.approve')
  @RequirePermission(ENTITY_KEYS.REQUISITIONS, 'approve')
  decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DecideRequisitionDto,
  ) {
    return this.service.decide(user, id, dto);
  }

  @Post(':id/opening')
  @Permissions('recruitment.create')
  @RequirePermission(ENTITY_KEYS.JOBS, 'create')
  createOpening(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.createOpening(user, id);
  }
}
