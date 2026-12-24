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
  CreateAnnouncementDto,
  ListFeedDto,
  ListManageDto,
  UpdateAnnouncementDto,
} from './announcement.dto';
import { AnnouncementsService } from './announcements.service';

/*
 * Announcements (WP-13.S2). announcements.read is the notices addressed to you (the service resolves
 * the audience from your own department, teams and roles); announcements.manage writes, targets,
 * schedules, publishes and archives them and sees who has read them. Sold with work management for
 * now (Growth and Enterprise); a dedicated plan key is an owner decision.
 */
@Controller('announcements')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class AnnouncementsController {
  constructor(private readonly service: AnnouncementsService) {}

  @Get()
  @Permissions('announcements.read')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'read')
  feed(@CurrentUser() user: AuthenticatedUser, @Query() q: ListFeedDto) {
    return this.service.feed(user, q);
  }

  @Get('manage')
  @Permissions('announcements.manage')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'manage')
  manageList(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListManageDto,
  ) {
    return this.service.manageList(user, q);
  }

  @Get('audience-options')
  @Permissions('announcements.manage')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'manage')
  audienceOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.service.audienceOptions(user);
  }

  @Post()
  @Permissions('announcements.manage')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAnnouncementDto,
  ) {
    return this.service.create(user, dto);
  }

  @Get(':id')
  @Permissions('announcements.read')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Patch(':id')
  @Permissions('announcements.manage')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/publish')
  @Permissions('announcements.manage')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'manage')
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.publish(user, id);
  }

  @Post(':id/archive')
  @Permissions('announcements.manage')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archive(user, id);
  }

  @Post(':id/read')
  @Permissions('announcements.read')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'read')
  markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.markRead(user, id);
  }

  @Get(':id/receipts')
  @Permissions('announcements.manage')
  @RequirePermission(ENTITY_KEYS.ANNOUNCEMENTS, 'manage')
  receipts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.receipts(user, id);
  }
}
