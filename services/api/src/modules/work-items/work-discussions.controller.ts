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
  CreateDiscussionMessageDto,
  ListDiscussionMessagesDto,
  UpdateDiscussionMessageDto,
} from './dto/work-discussion.dto';
import { WorkDiscussionsService } from './work-discussions.service';

/*
 * Threads on decisions and meetings (WP-28.S4). They reuse the work-items
 * permissions; whether a caller reaches a thread is decided by whether they can
 * see the decision or meeting it hangs on. There is deliberately no delete route:
 * a message is corrected, and a question is resolved, never removed.
 */
@Controller('work-discussions')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkDiscussionsController {
  constructor(private readonly service: WorkDiscussionsService) {}

  @Get()
  @Permissions('work-items.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListDiscussionMessagesDto,
  ) {
    return this.service.list(user, query);
  }

  @Post()
  @Permissions('work-items.write')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDiscussionMessageDto,
  ) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @Permissions('work-items.write')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  edit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateDiscussionMessageDto,
  ) {
    return this.service.edit(user, id, dto);
  }

  @Post(':id/resolve')
  @Permissions('work-items.write')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  resolve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.resolve(user, id);
  }

  @Post(':id/reopen')
  @Permissions('work-items.write')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  reopen(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.reopen(user, id);
  }
}
