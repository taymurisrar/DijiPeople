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
  CreateArticleDto,
  CreateLinkDto,
  LinkedQueryDto,
  ListManageArticlesDto,
  SearchArticlesDto,
  UpdateArticleDto,
} from './knowledge.dto';
import { KnowledgeService } from './knowledge.service';

/*
 * Knowledge base (WP-13.S7). knowledge.read searches and opens the published articles addressed to you
 * (the service resolves the audience from your own department, teams and roles); knowledge.manage
 * writes drafts, targets, publishes, archives and links them. Sold with work management for now.
 * The fixed paths are declared before the :id routes so they are never read as an id.
 */
@Controller('knowledge')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class KnowledgeController {
  constructor(private readonly service: KnowledgeService) {}

  @Get()
  @Permissions('knowledge.read')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'read')
  search(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: SearchArticlesDto,
  ) {
    return this.service.search(user, q);
  }

  @Get('linked')
  @Permissions('knowledge.read')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'read')
  linked(@CurrentUser() user: AuthenticatedUser, @Query() q: LinkedQueryDto) {
    return this.service.linked(user, q);
  }

  @Get('manage')
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  manageList(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListManageArticlesDto,
  ) {
    return this.service.manageList(user, q);
  }

  @Get('audience-options')
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  audienceOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.service.audienceOptions(user);
  }

  @Get('manage/:id')
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  manageGet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.manageGet(user, id);
  }

  @Post()
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateArticleDto,
  ) {
    return this.service.create(user, dto);
  }

  @Get(':id')
  @Permissions('knowledge.read')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Patch(':id')
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateArticleDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/publish')
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.publish(user, id);
  }

  @Post(':id/archive')
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archive(user, id);
  }

  @Post(':id/links')
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  link(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateLinkDto,
  ) {
    return this.service.link(user, id, dto);
  }

  @Delete(':id/links/:linkId')
  @Permissions('knowledge.manage')
  @RequirePermission(ENTITY_KEYS.KNOWLEDGE, 'manage')
  unlink(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('linkId', new ParseUUIDPipe()) linkId: string,
  ) {
    return this.service.unlink(user, id, linkId);
  }
}
