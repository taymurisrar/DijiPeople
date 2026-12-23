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
  CreateSurveyDto,
  ListManageSurveysDto,
  RespondDto,
  SettingsDto,
  UpdateSurveyDto,
} from './survey.dto';
import { SurveysService } from './surveys.service';

/*
 * Surveys and pulse checks (WP-13.S8). surveys.read lists and opens the surveys addressed to you,
 * surveys.respond answers them (once), surveys.manage writes, opens, closes and reminds, and
 * surveys.results alone reads the aggregate results of a closed survey. There is no route that returns
 * another person's answers to anyone. Sold with work management for now (Growth and Enterprise); the
 * slice text proposes Enterprise, which is an owner decision. The fixed paths are declared before :id.
 */
@Controller('surveys')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class SurveysController {
  constructor(private readonly service: SurveysService) {}

  @Get('mine')
  @Permissions('surveys.read')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'read')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.service.mine(user);
  }

  @Get('manage')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  manageList(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListManageSurveysDto,
  ) {
    return this.service.manageList(user, q);
  }

  @Get('manage/:id')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  manageGet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.manageGet(user, id);
  }

  @Get('audience-options')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  audienceOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.service.audienceOptions(user);
  }

  @Get('settings')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  settings(@CurrentUser() user: AuthenticatedUser) {
    return this.service.getSettings(user);
  }

  @Put('settings')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  saveSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SettingsDto,
  ) {
    return this.service.saveSettings(user, dto);
  }

  @Post()
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSurveyDto) {
    return this.service.create(user, dto);
  }

  @Get(':id')
  @Permissions('surveys.read')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Patch(':id')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSurveyDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/open')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  open(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.open(user, id);
  }

  @Post(':id/close')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.close(user, id);
  }

  @Post(':id/remind')
  @Permissions('surveys.manage')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'manage')
  remind(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.remind(user, id);
  }

  @Post(':id/respond')
  @Permissions('surveys.respond')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'create')
  respond(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RespondDto,
  ) {
    return this.service.respond(user, id, dto);
  }

  @Get(':id/results')
  @Permissions('surveys.results')
  @RequirePermission(ENTITY_KEYS.SURVEYS, 'export')
  results(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.results(user, id);
  }
}
