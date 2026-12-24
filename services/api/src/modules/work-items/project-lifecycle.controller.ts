import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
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
  ApplyProjectTemplateDto,
  CloseProjectDto,
  ReopenProjectDto,
  StartProjectClosureDto,
} from './dto/project-lifecycle.dto';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { ProjectTemplatesService } from './project-templates.service';

/*
 * WP-06.S4. Project templates, the WBS and project closure. The module is sold
 * as work management (the entitlement here); the services also require the
 * projects entitlement, because templates and closure are project features.
 * Reading needs projects.read (and work-items.read for the WBS). Managing needs
 * project-lifecycle.create/update (ITEM-0254, ADR-0034), narrowed in the service to
 * projects the caller manages unless they hold it tenant-wide.
 */
@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class ProjectLifecycleController {
  constructor(
    private readonly templates: ProjectTemplatesService,
    private readonly lifecycle: ProjectLifecycleService,
  ) {}

  @Post('apply-template')
  @Permissions('project-lifecycle.update', 'work-items.write')
  @RequirePermission(ENTITY_KEYS.PROJECT_LIFECYCLE, 'write')
  apply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: ApplyProjectTemplateDto,
  ) {
    return this.templates.apply(user, projectId, dto);
  }

  @Get('wbs')
  @Permissions('projects.read', 'work-items.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  wbs(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return this.lifecycle.wbs(user, projectId);
  }

  @Get('closure')
  @Permissions('projects.read', 'work-items.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  closure(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return this.lifecycle.closureSummary(user, projectId);
  }

  @Post('closure/start')
  @Permissions('project-lifecycle.update', 'work-items.write')
  @RequirePermission(ENTITY_KEYS.PROJECT_LIFECYCLE, 'write')
  start(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: StartProjectClosureDto,
  ) {
    return this.lifecycle.start(user, projectId, dto);
  }

  @Post('closure/close')
  @Permissions('project-lifecycle.update', 'work-items.write')
  @RequirePermission(ENTITY_KEYS.PROJECT_LIFECYCLE, 'write')
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: CloseProjectDto,
  ) {
    return this.lifecycle.close(user, projectId, dto);
  }

  @Post('closure/reopen')
  @Permissions('project-lifecycle.update', 'work-items.write')
  @RequirePermission(ENTITY_KEYS.PROJECT_LIFECYCLE, 'write')
  reopen(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: ReopenProjectDto,
  ) {
    return this.lifecycle.reopen(user, projectId, dto);
  }
}
