import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import {
  Permissions,
  RequirePermission,
} from '../../common/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { NOTIFICATION_PERMISSION_KEYS } from '../notifications/notifications.constants';
import {
  BulkInboxStatusDto,
  ListInboxWorkQueryDto,
} from './dto/inbox-work.dto';
import { InboxService } from './inbox.service';
import { InboxWorkService } from './inbox-work.service';

@Controller('inbox')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class InboxController {
  constructor(
    private readonly inboxService: InboxService,
    private readonly inboxWorkService: InboxWorkService,
  ) {}

  @Get()
  @Permissions(NOTIFICATION_PERMISSION_KEYS.INBOX_READ)
  @RequirePermission(ENTITY_KEYS.USER_PREFERENCES, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string>,
  ) {
    return this.inboxService.list(user, query);
  }

  /**
   * Both DTO routes below rely on the global `ValidationPipe` (`whitelist` +
   * `forbidNonWhitelisted`): an unknown query or body key is a 400.
   *
   * The unified work queue: approvals waiting on the caller and work assigned
   * to them, composed from the owning modules (WP-13.S1). Declared before
   * `:id` so `work` is never read as a notification id.
   */
  @Get('work')
  @Permissions(NOTIFICATION_PERMISSION_KEYS.INBOX_READ)
  @RequirePermission(ENTITY_KEYS.USER_PREFERENCES, 'read')
  work(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListInboxWorkQueryDto,
  ) {
    return this.inboxWorkService.listWork(user, query);
  }

  /** One status for many of the caller's own notifications (WP-22.S1). */
  @Post('bulk')
  @Permissions(NOTIFICATION_PERMISSION_KEYS.INBOX_MARK_READ)
  @RequirePermission(ENTITY_KEYS.USER_PREFERENCES, 'write')
  bulk(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: BulkInboxStatusDto,
  ) {
    return this.inboxWorkService.bulkUpdate(user, body);
  }

  @Get(':id')
  @Permissions(NOTIFICATION_PERMISSION_KEYS.INBOX_READ)
  @RequirePermission(ENTITY_KEYS.USER_PREFERENCES, 'read')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.inboxService.get(user, id);
  }

  @Post(':id/open')
  @Permissions(NOTIFICATION_PERMISSION_KEYS.INBOX_READ)
  @RequirePermission(ENTITY_KEYS.USER_PREFERENCES, 'read')
  open(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.inboxService.open(user, id);
  }

  @Patch(':id')
  @Permissions(NOTIFICATION_PERMISSION_KEYS.INBOX_MARK_READ)
  @RequirePermission(ENTITY_KEYS.USER_PREFERENCES, 'write')
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { status?: string },
  ) {
    return this.inboxService.updateStatus(user, id, body.status);
  }
}
