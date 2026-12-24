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
  CreateTrainingCourseDto,
  ListTrainingCoursesDto,
  UpdateTrainingCourseDto,
  UpdateTrainingDraftDto,
} from './dto/training-courses.dto';
import { TrainingCoursesService } from './training-courses.service';

/*
 * The training catalogue (WP-12.S3). Reads are training.read, held by every signed-in role;
 * the service narrows a non-manager to published courses in their audience. Authoring,
 * versions, publishing and archiving are training.manage.
 */
@Controller('training/courses')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class TrainingCoursesController {
  constructor(private readonly service: TrainingCoursesService) {}

  @Get()
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListTrainingCoursesDto,
  ) {
    return this.service.list(user, query);
  }

  @Get(':id')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.get(user, id);
  }

  @Post()
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTrainingCourseDto,
  ) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTrainingCourseDto,
  ) {
    return this.service.updateCourse(user, id, dto);
  }

  @Post(':id/versions')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  newVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.newVersion(user, id);
  }

  @Patch(':id/versions/:versionId')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  updateDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Body() dto: UpdateTrainingDraftDto,
  ) {
    return this.service.updateDraft(user, id, versionId, dto);
  }

  @Post(':id/versions/:versionId/publish')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
  ) {
    return this.service.publish(user, id, versionId);
  }

  @Post(':id/archive')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.archive(user, id);
  }

  @Post(':id/restore')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.restore(user, id);
  }
}
