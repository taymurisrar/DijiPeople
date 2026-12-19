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
  CreateAdHocReviewDto,
  CreateDefectCategoryDto,
  CreateQualityRubricDto,
  CreateSamplingPlanDto,
  DrawSampleDto,
  ListQualityRubricsDto,
  ListReviewsDto,
  QualityMetricsDto,
  SubmitReviewDto,
  UpdateDefectCategoryDto,
  UpdateQualityRubricDto,
  UpdateQualityRubricVersionDto,
  UpdateSamplingPlanDto,
  WaiveReviewDto,
} from './dto/work-quality.dto';
import { WorkQualityService } from './work-quality.service';

/*
 * Quality contracts (WP-37.S1). Three privileges, not work-items.*: a review is a
 * judgement about someone's work.
 *   work-quality.read    - rubrics, plans, the taxonomy, reviews and figures (reviews
 *                          and figures narrowed to the reader's reach on employees)
 *   work-quality.review  - sample ad hoc, submit or waive a review
 *   work-quality.manage  - author rubrics, plans and the taxonomy, and draw a sample
 *
 * Route order matters: literal segments are declared before `:id`.
 */
@Controller('work-quality')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class WorkQualityController {
  constructor(private readonly service: WorkQualityService) {}

  // --------------------------------------------------------------- rubrics

  @Get('rubrics')
  @Permissions('work-quality.read')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'read')
  listRubrics(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListQualityRubricsDto,
  ) {
    return this.service.listRubrics(user, q);
  }

  @Get('rubrics/:id')
  @Permissions('work-quality.read')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'read')
  getRubric(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.getRubric(user, id);
  }

  @Post('rubrics')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  createRubric(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateQualityRubricDto,
  ) {
    return this.service.createRubric(user, dto);
  }

  @Patch('rubrics/:id')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  updateRubric(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateQualityRubricDto,
  ) {
    return this.service.updateRubric(user, id, dto);
  }

  @Post('rubrics/:id/versions')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  createDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.createDraft(user, id);
  }

  @Patch('rubrics/:id/versions/:versionId')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  updateDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Body() dto: UpdateQualityRubricVersionDto,
  ) {
    return this.service.updateDraft(user, id, versionId, dto);
  }

  @Post('rubrics/:id/versions/:versionId/publish')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
  ) {
    return this.service.publish(user, id, versionId);
  }

  // ------------------------------------------------------ defect categories

  @Get('defect-categories')
  @Permissions('work-quality.read')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'read')
  listCategories(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listCategories(user);
  }

  @Post('defect-categories')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  createCategory(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDefectCategoryDto,
  ) {
    return this.service.createCategory(user, dto);
  }

  @Patch('defect-categories/:id')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  updateCategory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateDefectCategoryDto,
  ) {
    return this.service.updateCategory(user, id, dto);
  }

  // ---------------------------------------------------------------- plans

  @Get('plans')
  @Permissions('work-quality.read')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'read')
  listPlans(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listPlans(user);
  }

  @Post('plans')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  createPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSamplingPlanDto,
  ) {
    return this.service.createPlan(user, dto);
  }

  @Patch('plans/:id')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  updatePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSamplingPlanDto,
  ) {
    return this.service.updatePlan(user, id, dto);
  }

  @Post('plans/:id/draw')
  @Permissions('work-quality.manage')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'manage')
  draw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DrawSampleDto,
  ) {
    return this.service.draw(user, id, dto);
  }

  // -------------------------------------------------------------- reviews

  @Get('reviews')
  @Permissions('work-quality.read')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'read')
  listReviews(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListReviewsDto,
  ) {
    return this.service.listReviews(user, q);
  }

  @Get('reviews/:id')
  @Permissions('work-quality.read')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'read')
  findReview(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.findReview(user, id);
  }

  @Post('reviews')
  @Permissions('work-quality.review')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'approve')
  createAdHoc(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAdHocReviewDto,
  ) {
    return this.service.createAdHoc(user, dto);
  }

  @Post('reviews/:id/submit')
  @Permissions('work-quality.review')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'approve')
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SubmitReviewDto,
  ) {
    return this.service.submit(user, id, dto);
  }

  @Post('reviews/:id/waive')
  @Permissions('work-quality.review')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'approve')
  waive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: WaiveReviewDto,
  ) {
    return this.service.waive(user, id, dto);
  }

  // -------------------------------------------------------------- metrics

  @Get('metrics')
  @Permissions('work-quality.read')
  @RequirePermission(ENTITY_KEYS.WORK_QUALITY, 'read')
  metrics(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: QualityMetricsDto,
  ) {
    return this.service.metrics(user, q);
  }
}
