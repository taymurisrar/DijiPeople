import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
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
  ListSourceBindingsDto,
  MeasureQueryDto,
  SaveSourceBindingDto,
} from './dto/kpi-sources.dto';
import { KpiSourcesService } from './kpi-sources.service';

/*
 * KPI measurement sources (WP-31.S3). The registry and the measurements are kpi.read, narrowed
 * by the service to the caller's own non-financial results unless they also hold kpi.assign.
 * Binding a version to a source is part of authoring the definition, so it is kpi.manage.
 * Static routes only; the one parameter is the version being bound.
 */
@Controller('kpi/sources')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class KpiSourcesController {
  constructor(private readonly service: KpiSourcesService) {}

  @Get()
  @Permissions('kpi.read')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'read')
  registry() {
    return this.service.registry();
  }

  @Get('measurements')
  @Permissions('kpi.read')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'read')
  measure(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MeasureQueryDto,
  ) {
    return this.service.measure(user, query);
  }

  @Get('bindings')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  bindings(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListSourceBindingsDto,
  ) {
    return this.service.listBindings(user, query);
  }

  @Put('bindings/:versionId')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  save(
    @CurrentUser() user: AuthenticatedUser,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Body() dto: SaveSourceBindingDto,
  ) {
    return this.service.saveBinding(user, versionId, dto);
  }

  @Delete('bindings/:versionId')
  @Permissions('kpi.manage')
  @RequirePermission(ENTITY_KEYS.KPI_DEFINITIONS, 'manage')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
  ) {
    return this.service.removeBinding(user, versionId);
  }
}
