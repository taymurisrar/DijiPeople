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
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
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
import { uploadLimits } from '../../common/storage/upload-limits';
import {
  AssignDto,
  AttachmentUploadDto,
  CommentDto,
  HandlerCommentDto,
  ListCasesDto,
  QueueDto,
  ReopenDto,
  RequeueDto,
  SetMembersDto,
  SetRouteDto,
  SetStatusDto,
  UpdateQueueDto,
} from './service-cases.dto';
import { ServiceCasesService } from './service-cases.service';

type UploadedFileType = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
};

/*
 * Service cases (WP-13.S5). service-cases.read and .respond are the requester's own cases; .handle is the
 * queue work (and only for queues the person belongs to); .manage shapes queues and routes and sees every
 * case. Sold with work management for now; a dedicated plan key is an owner decision.
 */
@Controller('service-cases')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class ServiceCasesController {
  constructor(private readonly service: ServiceCasesService) {}

  @Get('mine')
  @Permissions('service-cases.read')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'read')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.service.mine(user);
  }

  @Get('mine/:id')
  @Permissions('service-cases.read')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'read')
  mineGet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.mineGet(user, id);
  }

  @Post('mine/:id/comments')
  @Permissions('service-cases.respond')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'create')
  requesterComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CommentDto,
  ) {
    return this.service.requesterComment(user, id, dto.body);
  }

  @Post('mine/:id/attachments')
  @Permissions('service-cases.respond')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'create')
  @UseInterceptors(FileInterceptor('file', uploadLimits('document')))
  requesterAttach(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: UploadedFileType | undefined,
  ) {
    return this.service.requesterAttach(user, id, file);
  }

  @Get('mine/:id/attachments/:attachmentId')
  @Permissions('service-cases.read')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'read')
  async requesterDownload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('attachmentId', new ParseUUIDPipe()) attachmentId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { document, file } = await this.service.requesterDownload(
      user,
      id,
      attachmentId,
    );
    response.setHeader(
      'Content-Type',
      document.mimeType ?? 'application/octet-stream',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(document.originalFileName)}"`,
    );
    return new StreamableFile(file.stream);
  }

  @Post('mine/:id/confirm')
  @Permissions('service-cases.respond')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'create')
  confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.confirm(user, id);
  }

  @Post('mine/:id/reopen')
  @Permissions('service-cases.respond')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'create')
  reopen(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReopenDto,
  ) {
    return this.service.reopen(user, id, dto.body);
  }

  @Get('queue')
  @Permissions('service-cases.handle')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'write')
  queue(@CurrentUser() user: AuthenticatedUser, @Query() q: ListCasesDto) {
    return this.service.queue(user, q);
  }

  @Get('handle/:id')
  @Permissions('service-cases.handle')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'write')
  handlerGet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.handlerGet(user, id);
  }

  @Post('handle/:id/claim')
  @Permissions('service-cases.handle')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'write')
  claim(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.claim(user, id);
  }

  @Post('handle/:id/assign')
  @Permissions('service-cases.handle')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'write')
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignDto,
  ) {
    return this.service.assignTo(user, id, dto.userId);
  }

  @Post('handle/:id/status')
  @Permissions('service-cases.handle')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'write')
  setStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.service.setStatus(user, id, dto);
  }

  @Post('handle/:id/comments')
  @Permissions('service-cases.handle')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'write')
  handlerComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: HandlerCommentDto,
  ) {
    return this.service.handlerComment(user, id, dto);
  }

  @Post('handle/:id/attachments')
  @Permissions('service-cases.handle')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'write')
  @UseInterceptors(FileInterceptor('file', uploadLimits('document')))
  handlerAttach(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AttachmentUploadDto,
    @UploadedFile() file: UploadedFileType | undefined,
  ) {
    return this.service.handlerAttach(user, id, file, dto);
  }

  @Get('handle/:id/attachments/:attachmentId')
  @Permissions('service-cases.handle')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'write')
  async handlerDownload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('attachmentId', new ParseUUIDPipe()) attachmentId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { document, file } = await this.service.handlerDownload(
      user,
      id,
      attachmentId,
    );
    response.setHeader(
      'Content-Type',
      document.mimeType ?? 'application/octet-stream',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(document.originalFileName)}"`,
    );
    return new StreamableFile(file.stream);
  }

  @Get('manage/cases')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  manageCases(
    @CurrentUser() user: AuthenticatedUser,
    @Query() q: ListCasesDto,
  ) {
    return this.service.manageCases(user, q);
  }

  @Post('manage/cases/:id/requeue')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  requeue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RequeueDto,
  ) {
    return this.service.requeue(user, id, dto.queueId);
  }

  @Get('manage/queues')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  queues(@CurrentUser() user: AuthenticatedUser) {
    return this.service.queues(user);
  }

  @Get('manage/options')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  options(@CurrentUser() user: AuthenticatedUser) {
    return this.service.options(user);
  }

  @Post('manage/queues')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  createQueue(@CurrentUser() user: AuthenticatedUser, @Body() dto: QueueDto) {
    return this.service.createQueue(user, dto);
  }

  @Patch('manage/queues/:id')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  updateQueue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateQueueDto,
  ) {
    return this.service.updateQueue(user, id, dto);
  }

  @Put('manage/queues/:id/members')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  setMembers(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SetMembersDto,
  ) {
    return this.service.setMembers(user, id, dto);
  }

  @Put('manage/routes/:typeId')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  setRoute(
    @CurrentUser() user: AuthenticatedUser,
    @Param('typeId', new ParseUUIDPipe()) typeId: string,
    @Body() dto: SetRouteDto,
  ) {
    return this.service.setRoute(user, typeId, dto.queueId ?? null);
  }

  @Post('manage/sla/sweep')
  @Permissions('service-cases.manage')
  @RequirePermission(ENTITY_KEYS.SERVICE_CASES, 'manage')
  sweep(@CurrentUser() _user: AuthenticatedUser) {
    return this.service.sweepSla();
  }
}
