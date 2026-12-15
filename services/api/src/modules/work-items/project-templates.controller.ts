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
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { EntitlementGuard } from '../../common/guards/entitlement.guard';
import { RequireEntitlement } from '../../common/decorators/require-entitlement.decorator';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  CreateProjectTemplateDto,
  ListProjectTemplatesDto,
  UpdateProjectTemplateDto,
} from './dto/project-lifecycle.dto';
import { ProjectTemplatesService } from './project-templates.service';

/*
 * WP-06.S4. Project templates, the WBS and project closure. The module is sold
 * as work management (the entitlement here); the services also require the
 * projects entitlement, because templates and closure are project features.
 * Reading needs projects.read (and work-items.read for the WBS). Managing needs
 * project-lifecycle.create/update (ITEM-0254, ADR-0034), which is project-scoped below the
 * tenant-wide level: the service narrows it to projects the caller manages and
 * templates the caller created.
 */
@Controller('project-templates')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class ProjectTemplatesController {
  constructor(private readonly templates: ProjectTemplatesService) {}

  @Get()
  @Permissions('projects.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListProjectTemplatesDto,
  ) {
    return this.templates.list(user, query.includeInactive === true);
  }

  @Get(':id')
  @Permissions('projects.read')
  @RequirePermission(ENTITY_KEYS.PROJECTS, 'read')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.templates.findOne(user, id);
  }

  @Post()
  @Permissions('project-lifecycle.create')
  @RequirePermission(ENTITY_KEYS.PROJECT_LIFECYCLE, 'create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProjectTemplateDto,
  ) {
    return this.templates.create(user, dto);
  }

  @Patch(':id')
  @Permissions('project-lifecycle.update')
  @RequirePermission(ENTITY_KEYS.PROJECT_LIFECYCLE, 'write')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateProjectTemplateDto,
  ) {
    return this.templates.update(user, id, dto);
  }
}
