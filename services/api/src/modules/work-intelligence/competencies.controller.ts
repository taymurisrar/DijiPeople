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
  CreateCompetencyDto,
  CreateProfileDto,
  GapQueryDto,
  ListCompetenciesDto,
  ListProfilesDto,
  PublishLevelsDto,
  UpdateCompetencyDto,
  UpdateProfileDto,
} from './dto/competencies.dto';
import { CompetenciesService } from './competencies.service';

/*
 * The competency framework and role competency profiles (WP-11.S4). Reading is
 * competencies.read; the gap narrows to the caller's own record or the people in their
 * EMPLOYEES read reach inside the service. Defining competencies, publishing descriptors and
 * setting role profiles is competencies.manage. Static routes come before the :id routes.
 */
@Controller('competencies')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class CompetenciesController {
  constructor(private readonly service: CompetenciesService) {}

  @Get()
  @Permissions('competencies.read')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCompetenciesDto,
  ) {
    return this.service.list(user, query);
  }

  @Get('gap')
  @Permissions('competencies.read')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'read')
  gap(@CurrentUser() user: AuthenticatedUser, @Query() query: GapQueryDto) {
    return this.service.gap(user, query);
  }

  @Get('profiles')
  @Permissions('competencies.read')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'read')
  listProfiles(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListProfilesDto,
  ) {
    return this.service.listProfiles(user, query);
  }

  @Post('profiles')
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  createProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProfileDto,
  ) {
    return this.service.createProfile(user, dto);
  }

  @Patch('profiles/:id')
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.service.updateProfile(user, id, dto);
  }

  @Post('profiles/:id/archive')
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  archiveProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archiveProfile(user, id);
  }

  @Post('profiles/:id/restore')
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  restoreProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.restoreProfile(user, id);
  }

  @Post()
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCompetencyDto,
  ) {
    return this.service.create(user, dto);
  }

  @Get(':id')
  @Permissions('competencies.read')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Patch(':id')
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCompetencyDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Put(':id/levels')
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  publishLevels(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PublishLevelsDto,
  ) {
    return this.service.publishLevels(user, id, dto);
  }

  @Post(':id/archive')
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archive(user, id);
  }

  @Post(':id/restore')
  @Permissions('competencies.manage')
  @RequirePermission(ENTITY_KEYS.COMPETENCIES, 'manage')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.restore(user, id);
  }
}
