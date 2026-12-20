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
  CreateSkillRequirementDto,
  ListSkillRequirementsDto,
  SkillMatrixQueryDto,
  UpdateSkillRequirementDto,
} from './dto/skill-requirements.dto';
import { SkillRequirementsService } from './skill-requirements.service';

/*
 * Skill requirements by level, job title or work profile, and the skills matrix (WP-12.S2).
 * Requirements are skills.read / skills.manage. The matrix lists people, so beyond
 * skills.read it is limited to the caller's own EMPLOYEES read reach in the service, and its
 * export additionally needs employees.export.
 */
@Controller('skill-requirements')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class SkillRequirementsController {
  constructor(private readonly service: SkillRequirementsService) {}

  @Get()
  @Permissions('skills.read')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListSkillRequirementsDto,
  ) {
    return this.service.list(user, query);
  }

  @Get('matrix')
  @Permissions('skills.read')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'read')
  matrix(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SkillMatrixQueryDto,
  ) {
    return this.service.matrix(user, query);
  }

  @Get('matrix/export')
  @Permissions('skills.read', 'employees.export')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'read')
  exportMatrix(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SkillMatrixQueryDto,
  ) {
    return this.service.exportMatrix(user, query);
  }

  @Post()
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSkillRequirementDto,
  ) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSkillRequirementDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/archive')
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archive(user, id);
  }

  @Post(':id/restore')
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.restore(user, id);
  }
}
