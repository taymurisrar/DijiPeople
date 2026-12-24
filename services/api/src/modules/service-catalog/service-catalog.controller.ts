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
  CreateItemDto,
  CreateTypeDto,
  ListItemsDto,
  SubmitRequestDto,
  UpdateItemDto,
  UpdateTypeDto,
} from './service-catalog.dto';
import { ServiceCatalogService } from './service-catalog.service';

/*
 * The service catalogue (WP-13.S4). service-catalog.read is the visible catalogue and your own requests,
 * service-catalog.request submits and cancels your own; service-catalog.manage shapes the catalogue and
 * reads every request. Sold with work management for now; a dedicated plan key is an owner decision.
 */
@Controller('service-catalog')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class ServiceCatalogController {
  constructor(private readonly service: ServiceCatalogService) {}

  @Get('items')
  @Permissions('service-catalog.read')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'read')
  items(@CurrentUser() user: AuthenticatedUser, @Query() q: ListItemsDto) {
    return this.service.items(user, q);
  }

  @Get('items/:id')
  @Permissions('service-catalog.read')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'read')
  item(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.item(user, id);
  }

  @Get('types/:id')
  @Permissions('service-catalog.read')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'read')
  type(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.type(user, id);
  }

  @Post('requests')
  @Permissions('service-catalog.request')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'create')
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SubmitRequestDto,
  ) {
    return this.service.submit(user, dto);
  }

  @Get('requests/mine')
  @Permissions('service-catalog.read')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'read')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.service.mine(user);
  }

  @Get('requests/mine/:id')
  @Permissions('service-catalog.read')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'read')
  mineGet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.mineGet(user, id);
  }

  @Post('requests/mine/:id/cancel')
  @Permissions('service-catalog.request')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'create')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.cancel(user, id);
  }

  @Get('manage/items')
  @Permissions('service-catalog.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'manage')
  manageItems(@CurrentUser() user: AuthenticatedUser) {
    return this.service.manageItems(user);
  }

  @Get('manage/options')
  @Permissions('service-catalog.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'manage')
  options(@CurrentUser() user: AuthenticatedUser) {
    return this.service.options(user);
  }

  @Get('manage/requests')
  @Permissions('service-catalog.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'manage')
  manageRequests(@CurrentUser() user: AuthenticatedUser) {
    return this.service.manageRequests(user);
  }

  @Get('manage/requests/:id')
  @Permissions('service-catalog.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'manage')
  manageRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.manageRequest(user, id);
  }

  @Post('items')
  @Permissions('service-catalog.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'manage')
  createItem(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateItemDto,
  ) {
    return this.service.createItem(user, dto);
  }

  @Patch('items/:id')
  @Permissions('service-catalog.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'manage')
  updateItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateItemDto,
  ) {
    return this.service.updateItem(user, id, dto);
  }

  @Post('items/:id/types')
  @Permissions('service-catalog.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'manage')
  createType(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateTypeDto,
  ) {
    return this.service.createType(user, id, dto);
  }

  @Patch('types/:id')
  @Permissions('service-catalog.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CATALOG, 'manage')
  updateType(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTypeDto,
  ) {
    return this.service.updateType(user, id, dto);
  }
}
