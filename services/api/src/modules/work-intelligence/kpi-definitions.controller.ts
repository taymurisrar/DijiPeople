import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  CheckFormulaDto,
  CreateKpiDto,
  KpiVersionFieldsDto,
  ListKpiDto,
  PreviewKpiDto,
  UpdateKpiDto,
} from './dto/kpi.dto';
import { KpiDefinitionsService } from './kpi-definitions.service';

/*
 * KPI definitions (WP-31.S1). Reading is kpi.read and the service narrows it to published,
 * non-financial definitions unless the caller also holds the project-costs privilege. Authoring,
 * publishing, archiving, checking and previewing is kpi.manage. Static routes come before :id.
 */
@Controller('kpi')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class KpiDefinitionsController {
  constructor(private readonly service: KpiDefinitionsService) {}

  @Get('definitions')
  @Permissions('kpi.read')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'read')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListKpiDto) {
    return this.service.list(user, query);
  }

  @Get('metrics')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  metrics(@CurrentUser() user: AuthenticatedUser) {
    return this.service.metrics(user);
  }

  @Post('formulas/check')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  check(@CurrentUser() user: AuthenticatedUser, @Body() dto: CheckFormulaDto) {
    return this.service.check(user, dto);
  }

  @Post('definitions')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateKpiDto) {
    return this.service.create(user, dto);
  }

  @Get('definitions/:id')
  @Permissions('kpi.read')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Patch('definitions/:id')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateKpiDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post('definitions/:id/draft')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  startDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.startDraft(user, id);
  }

  @Put('definitions/:id/draft')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  saveDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: KpiVersionFieldsDto,
  ) {
    return this.service.saveDraft(user, id, dto);
  }

  @Post('definitions/:id/draft/discard')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  discardDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.discardDraft(user, id);
  }

  @Post('definitions/:id/publish')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.publish(user, id);
  }

  @Post('definitions/:id/preview')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PreviewKpiDto,
  ) {
    return this.service.preview(user, id, dto);
  }

  @Post('definitions/:id/archive')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archive(user, id);
  }

  @Post('definitions/:id/restore')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.restore(user, id);
  }
}
