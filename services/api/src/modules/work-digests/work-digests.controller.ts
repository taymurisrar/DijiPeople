import {
  Body,
  Controller,
  Delete,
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
  ApproveDigestRunDto,
  CreateDigestSubscriptionDto,
  GenerateDigestNowQueryDto,
  ListDigestRunsDto,
  ListDigestSubscriptionsDto,
  UpdateDigestSubscriptionDto,
} from './dto/work-digest.dto';
import { WorkDigestContentService } from './work-digest-content.service';
import { WorkDigestRunsService } from './work-digest-runs.service';
import { WorkDigestSubscriptionsService } from './work-digest-subscriptions.service';

/*
 * A person manages their OWN subscriptions and runs with the read permission (an
 * executive who may only read work must still be able to subscribe); approving and
 * switching off other people's subscriptions need write, and reach is checked in the
 * service.
 *
 * Stakeholder updates and digests (WP-29.S1, ADR-0032: work-management, Growth and
 * Enterprise). They reuse the work-items permissions; what a caller may subscribe to,
 * and whose subscriptions they may list or switch off, is decided in the services by
 * their reach on employees and projects. The content of a digest goes only to its
 * subscriber, or - for a customer report - to a person who may approve it.
 */
@Controller('work-digests')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkDigestsController {
  constructor(
    private readonly subscriptions: WorkDigestSubscriptionsService,
    private readonly runs: WorkDigestRunsService,
    private readonly content: WorkDigestContentService,
  ) {}

  // -------------------------------------------------------- subscriptions

  @Get('subscriptions')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  listSubscriptions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListDigestSubscriptionsDto,
  ) {
    return this.subscriptions.list(user, query);
  }

  @Post('subscriptions')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  createSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDigestSubscriptionDto,
  ) {
    return this.subscriptions.create(user, dto);
  }

  @Patch('subscriptions/:id')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  updateSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateDigestSubscriptionDto,
  ) {
    return this.subscriptions.update(user, id, dto);
  }

  @Delete('subscriptions/:id')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  removeSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.subscriptions.remove(user, id);
  }

  @Post('subscriptions/:id/disable')
  @Permissions('work-items.write')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  disableManagedSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.subscriptions.disableManaged(user, id);
  }

  // ----------------------------------------------------------------- runs

  @Get('customer-options')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  customerOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.content.customerOptions(user);
  }

  @Get('runs')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  listRuns(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListDigestRunsDto,
  ) {
    return this.runs.list(user, query);
  }

  @Get('runs/:id')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  getRun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.runs.get(user, id);
  }

  @Post('runs/:id/approve')
  @Permissions('work-items.write')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  approveRun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ApproveDigestRunDto,
  ) {
    return this.runs.approve(user, id, dto);
  }

  @Post('runs/:id/retry')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  retryRun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.runs.retry(user, id);
  }

  @Post('generate-now')
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  generateNow(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: GenerateDigestNowQueryDto,
  ) {
    return this.runs.generateNow(user, query.subscriptionId);
  }
}
