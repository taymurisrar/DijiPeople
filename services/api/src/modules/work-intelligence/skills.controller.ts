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
  CreateSkillDefinitionDto,
  ListSkillDefinitionsDto,
  MapLegacySkillDto,
  SetProficiencyScaleDto,
  UpdateSkillDefinitionDto,
} from './dto/skills.dto';
import { SkillsService } from './skills.service';

/*
 * The skill catalogue (WP-12.S1). Reads are skills.read, which every signed-in role holds:
 * what skills exist is not sensitive. Definitions, the scale and the legacy mapping are
 * skills.manage. What a person holds is /employee-skills and its own, wider, scope rules.
 */
@Controller('skills')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class SkillsController {
  constructor(private readonly service: SkillsService) {}

  @Get()
  @Permissions('skills.read')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListSkillDefinitionsDto,
  ) {
    return this.service.list(user, query);
  }

  @Get('scale')
  @Permissions('skills.read')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'read')
  scale(@CurrentUser() user: AuthenticatedUser) {
    return this.service.getScale(user);
  }

  @Put('scale')
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  setScale(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SetProficiencyScaleDto,
  ) {
    return this.service.setScale(user, dto);
  }

  @Get('legacy')
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  legacy(@CurrentUser() user: AuthenticatedUser) {
    return this.service.legacyUnmapped(user);
  }

  @Post('legacy/map')
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  mapLegacy(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MapLegacySkillDto,
  ) {
    return this.service.mapLegacy(user, dto);
  }

  @Post('legacy/:batchId/reverse')
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  reverse(
    @CurrentUser() user: AuthenticatedUser,
    @Param('batchId', new ParseUUIDPipe()) batchId: string,
  ) {
    return this.service.reverseMapping(user, batchId);
  }

  @Post()
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSkillDefinitionDto,
  ) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @Permissions('skills.manage')
  @RequirePermission(ENTITY_KEYS.SKILLS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSkillDefinitionDto,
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
