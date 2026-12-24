import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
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
import { SaveQuizDto, SubmitQuizAttemptDto } from './dto/training-quizzes.dto';
import { TrainingQuizzesService } from './training-quizzes.service';

/*
 * Quizzes (WP-12.S5). Authoring needs training.manage and shows the correct answers. Taking
 * needs training.read and is limited by the service to the caller's own assignment; the attempt
 * history is readable by that employee or by an assigner whose reach includes them.
 */
@Controller('training')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class TrainingQuizzesController {
  constructor(private readonly service: TrainingQuizzesService) {}

  @Get('quizzes/by-course/:courseId')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  forCourse(
    @CurrentUser() user: AuthenticatedUser,
    @Param('courseId', new ParseUUIDPipe()) courseId: string,
  ) {
    return this.service.forCourse(user, courseId);
  }

  @Put('quizzes/by-course/:courseId')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  save(
    @CurrentUser() user: AuthenticatedUser,
    @Param('courseId', new ParseUUIDPipe()) courseId: string,
    @Body() dto: SaveQuizDto,
  ) {
    return this.service.save(user, courseId, dto);
  }

  @Post('quizzes/:id/archive')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.setArchived(user, id, true);
  }

  @Post('quizzes/:id/restore')
  @Permissions('training.manage')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'manage')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.setArchived(user, id, false);
  }

  @Get('assignments/:id/quiz')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  forAssignment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.forAssignment(user, id);
  }

  @Post('assignments/:id/quiz/attempts')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SubmitQuizAttemptDto,
  ) {
    return this.service.submitAttempt(user, id, dto);
  }

  @Get('assignments/:id/quiz/attempts')
  @Permissions('training.read')
  @RequirePermission(ENTITY_KEYS.TRAINING, 'read')
  history(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.history(user, id);
  }
}
