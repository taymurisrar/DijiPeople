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
  ApplyDto,
  CreateOpportunityDto,
  CreatePlanDto,
  ListApplicationsDto,
  ListOpportunitiesDto,
  ListPlansDto,
  ReviewDto,
  UpdatePlanDto,
} from './dto/development.dto';
import { DevelopmentService } from './development.service';

/*
 * Development plans and internal opportunities (WP-12.S8). Reading is development.read (the
 * service narrows it to your own, your reports and your reach); drafting a plan and applying is
 * development.submit; publishing and closing opportunities is development.manage. A decision is
 * made by the person's manager or, as an override, by HR; the service refuses a self-decision.
 */
@Controller('development')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class DevelopmentController {
  constructor(private readonly service: DevelopmentService) {}

  @Get('plans')
  @Permissions('development.read')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'read')
  listPlans(@CurrentUser() user: AuthenticatedUser, @Query() q: ListPlansDto) {
    return this.service.listPlans(user, q);
  }

  @Get('plans/:id')
  @Permissions('development.read')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'read')
  getPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.getPlan(user, id);
  }

  @Post('plans')
  @Permissions('development.submit')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'create')
  createPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePlanDto,
  ) {
    return this.service.createPlan(user, dto);
  }

  @Put('plans/:id')
  @Permissions('development.submit')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'create')
  updatePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePlanDto,
  ) {
    return this.service.updatePlan(user, id, dto);
  }

  @Post('plans/:id/submit')
  @Permissions('development.submit')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'create')
  submitPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.submitPlan(user, id);
  }

  @Post('plans/:id/review')
  @Permissions('development.read')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'read')
  reviewPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReviewDto,
  ) {
    return this.service.reviewPlan(user, id, dto);
  }

  @Post('plans/:id/archive')
  @Permissions('development.submit')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'create')
  archivePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archivePlan(user, id);
  }

  @Get('opportunities')
  @Permissions('development.read')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'read')
  listOpportunities(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListOpportunitiesDto,
  ) {
    return this.service.listOpportunities(user, q);
  }

  @Post('opportunities')
  @Permissions('development.manage')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'manage')
  createOpportunity(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOpportunityDto,
  ) {
    return this.service.createOpportunity(user, dto);
  }

  @Post('opportunities/:id/close')
  @Permissions('development.manage')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'manage')
  closeOpportunity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.setOpportunityOpen(user, id, false);
  }

  @Post('opportunities/:id/reopen')
  @Permissions('development.manage')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'manage')
  reopenOpportunity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.setOpportunityOpen(user, id, true);
  }

  @Post('opportunities/:id/apply')
  @Permissions('development.submit')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'create')
  apply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ApplyDto,
  ) {
    return this.service.apply(user, id, dto);
  }

  @Get('applications')
  @Permissions('development.read')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'read')
  listApplications(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListApplicationsDto,
  ) {
    return this.service.listApplications(user, q);
  }

  @Post('applications/:id/withdraw')
  @Permissions('development.submit')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'create')
  withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.withdraw(user, id);
  }

  @Post('applications/:id/review')
  @Permissions('development.read')
  @RequirePermission(ENTITY_KEYS.DEVELOPMENT, 'read')
  reviewApplication(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReviewDto,
  ) {
    return this.service.reviewApplication(user, id, dto);
  }
}
