import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  DocumentEntityType,
  FileScanStatus,
  Prisma,
  SecurityAccessLevel,
  SecurityPrivilege,
} from '@prisma/client';
import { extname } from 'path';
import { AUDIT_ACTIONS } from '../../common/constants/audit-actions';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  buildScopedAccessWhere,
  resolveEffectiveAccessLevel,
} from '../../common/security/rbac-query-scope';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { AuditService } from '../audit/audit.service';
import { TenantSettingsResolverService } from '../tenant-settings/tenant-settings-resolver.service';
import { CreateDocumentCategoryDto } from './dto/create-document-category.dto';
import { CreateDocumentTypeDto } from './dto/create-document-type.dto';
import { UpdateDocumentTypeDto } from './dto/update-document-type.dto';
import { DocumentQueryDto } from './dto/document-query.dto';
import {
  DocumentsRepository,
  DocumentWithRelations,
} from './documents.repository';
import { UpdateDocumentDto } from './dto/update-document.dto';
import { UploadDocumentDto } from './dto/upload-document.dto';

type UploadedFile = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
};

/**
 * SVG is deliberately absent.
 *
 * `/documents/:id/view` serves the stored MIME type with
 * `Content-Disposition: inline`, and a browser executes script in an SVG
 * document it navigates to. The API's CSP is Report-Only, so nothing downstream
 * would stop it. That is the same stored-XSS shape as FILE-02, fixed for
 * branding assets on 2026-09-10 — but this allowlist gates the general document
 * vault that employees, recruitment and contracts all upload through, and it
 * was missed in that pass.
 *
 * The declared type is still only the caller's claim; nothing here sniffs
 * content. This list bounds the blast radius, it does not prove a file is what
 * it says it is.
 */
const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly documentsRepository: DocumentsRepository,
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly tenantSettingsResolverService: TenantSettingsResolverService,
    private readonly auditService: AuditService,
  ) {}

  async findByTenant(currentUser: AuthenticatedUser, query: DocumentQueryDto) {
    const { items, total } = await this.documentsRepository.findByTenant(
      currentUser.tenantId,
      query,
      this.buildDocumentReadWhere(currentUser),
    );

    return {
      items: items.map((item) => this.mapDocument(item)),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
      filters: {
        documentTypeId: query.documentTypeId ?? null,
        documentCategoryId: query.documentCategoryId ?? null,
        title: query.title ?? null,
        uploadedByUserId: query.uploadedByUserId ?? null,
        entityType: query.entityType ?? null,
        entityId: query.entityId ?? null,
        uploadedFrom: query.uploadedFrom ?? null,
        uploadedTo: query.uploadedTo ?? null,
      },
    };
  }

  async findByEntity(
    currentUser: AuthenticatedUser,
    entityType: DocumentEntityType,
    entityId: string,
  ) {
    const tenantId = currentUser.tenantId;

    await this.assertValidLinkedEntity(tenantId, entityType, entityId);
    await this.assertEntityAccess(
      currentUser,
      entityType,
      entityId,
      SecurityPrivilege.READ,
    );

    const items = await this.documentsRepository.findByEntity(
      tenantId,
      entityType,
      entityId,
    );
    return items.map((item) => this.mapDocument(item));
  }

  /**
   * Ensures the caller may see the record the documents hang off.
   *
   * The `documents.read` permission alone is not sufficient: it says a user may
   * read documents, not whose. Without this, any holder of that permission
   * could list documents for any employee, leave request or attendance entry in
   * the tenant — including records they are explicitly denied. Access is decided
   * by the owning employee, using the same scoping employee reads apply.
   */
  private async assertEntityAccess(
    currentUser: AuthenticatedUser,
    entityType: DocumentEntityType,
    entityId: string,
    employeePrivilege: SecurityPrivilege,
  ) {
    const employeeId = await this.resolveOwningEmployeeId(
      currentUser.tenantId,
      entityType,
      entityId,
    );

    if (!employeeId) {
      // Entity types not tied to an employee (tenant, invoice, policy) keep
      // relying on the permission check alone.
      return;
    }

    const visible = await this.prisma.employee.findFirst({
      where: {
        AND: [
          { id: employeeId, tenantId: currentUser.tenantId, isDeleted: false },
          buildScopedAccessWhere<Prisma.EmployeeWhereInput>(
            currentUser,
            ENTITY_KEYS.EMPLOYEES,
            employeePrivilege,
            { organizationIdField: null, userIdField: 'userId' },
          ),
        ],
      },
      select: { id: true },
    });

    if (!visible) {
      throw new ForbiddenException(
        'You do not have access to documents for this record.',
      );
    }
  }

  private async resolveOwningEmployeeId(
    tenantId: string,
    entityType: DocumentEntityType,
    entityId: string,
  ): Promise<string | null> {
    switch (entityType) {
      case DocumentEntityType.EMPLOYEE:
        return entityId;
      case DocumentEntityType.LEAVE_REQUEST: {
        const leaveRequest = await this.prisma.leaveRequest.findFirst({
          where: { tenantId, id: entityId },
          select: { employeeId: true },
        });
        return leaveRequest?.employeeId ?? null;
      }
      case DocumentEntityType.ATTENDANCE: {
        const attendance = await this.prisma.attendanceEntry.findFirst({
          where: { tenantId, id: entityId },
          select: { employeeId: true },
        });
        return attendance?.employeeId ?? null;
      }
      default:
        return null;
    }
  }

  async findById(currentUser: AuthenticatedUser, documentId: string) {
    const document = await this.documentsRepository.findById(
      currentUser.tenantId,
      documentId,
    );

    if (!document || document.isArchived) {
      throw new NotFoundException('Document was not found for this tenant.');
    }

    await this.assertDocumentReadAccess(currentUser, document);

    return this.mapDocument(document);
  }

  async upload(
    currentUser: AuthenticatedUser,
    dto: UploadDocumentDto,
    file: UploadedFile | undefined,
  ) {
    const documentSettings =
      await this.tenantSettingsResolverService.getDocumentSettings(
        currentUser.tenantId,
      );
    const validatedFile = this.validateUploadedFile(file, documentSettings);
    // Both validators run for their refusals — each throws for a value that
    // does not belong to this tenant — and only the type's result is read.
    const [documentType] = await Promise.all([
      this.validateDocumentType(currentUser.tenantId, dto.documentTypeId),
      this.validateDocumentCategory(
        currentUser.tenantId,
        dto.documentCategoryId,
      ),
    ]);

    if (
      documentSettings.requireDocumentCategories &&
      dto.entityType !== DocumentEntityType.TENANT &&
      !dto.documentCategoryId
    ) {
      throw new BadRequestException(
        'Document category is required by tenant document settings.',
      );
    }

    if (documentSettings.requireDescription && !dto.description?.trim()) {
      throw new BadRequestException(
        'Document description is required by tenant document settings.',
      );
    }

    await this.assertValidLinkedEntity(
      currentUser.tenantId,
      dto.entityType,
      dto.entityId,
    );
    await this.assertEntityAccess(
      currentUser,
      dto.entityType,
      dto.entityId,
      SecurityPrivilege.WRITE,
    );

    if (
      documentType?.allowedMimeTypes &&
      Array.isArray(documentType.allowedMimeTypes)
    ) {
      const allowedMimeTypes = documentType.allowedMimeTypes.filter(
        (value): value is string => typeof value === 'string',
      );
      if (
        allowedMimeTypes.length > 0 &&
        !allowedMimeTypes.includes(validatedFile.mimetype)
      ) {
        throw new BadRequestException(
          'This file type is not allowed for the selected document type.',
        );
      }
    }

    const stored = await this.storageService.saveFile({
      buffer: validatedFile.buffer,
      originalFileName: validatedFile.originalname,
      contentType: validatedFile.mimetype,
      scope: { kind: 'tenant', tenantId: currentUser.tenantId },
      domain: 'documents',
      segments: [dto.entityType.toLowerCase(), dto.entityId],
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const document = await this.documentsRepository.createDocument(
        {
          tenantId: currentUser.tenantId,
          documentTypeId: dto.documentTypeId,
          documentCategoryId: dto.documentCategoryId,
          title: dto.title?.trim(),
          originalFileName: validatedFile.originalname,
          storedFileName: stored.storageKey.split('/').pop() ?? null,
          mimeType: validatedFile.mimetype,
          fileExtension: normalizeFileExtension(validatedFile.originalname),
          sizeInBytes: validatedFile.size,
          storageKey: stored.storageKey,
          storageProvider: stored.storageProvider,
          checksumSha256: stored.checksumSha256,
          scanStatus: FileScanStatus.SCAN_NOT_CONFIGURED,
          uploadedByUserId: currentUser.userId,
          description: dto.description?.trim(),
          createdById: currentUser.userId,
          updatedById: currentUser.userId,
        },
        tx,
      );

      await this.documentsRepository.createLink(
        {
          tenantId: currentUser.tenantId,
          documentId: document.id,
          entityType: dto.entityType,
          entityId: dto.entityId,
          ...buildEntityLinkFields(dto.entityType, dto.entityId),
          createdById: currentUser.userId,
          updatedById: currentUser.userId,
        },
        tx,
      );

      return this.documentsRepository.findById(
        currentUser.tenantId,
        document.id,
        tx,
      );
    });

    if (!created) {
      throw new NotFoundException('Document was not found after upload.');
    }

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'DOCUMENT_UPLOADED',
      entityType: 'Document',
      entityId: created.id,
      afterSnapshot: this.mapDocument(created),
    });

    return this.mapDocument(created);
  }

  async update(
    currentUser: AuthenticatedUser,
    documentId: string,
    dto: UpdateDocumentDto,
  ) {
    const before = await this.documentsRepository.findById(
      currentUser.tenantId,
      documentId,
    );

    if (!before || before.isArchived) {
      throw new NotFoundException('Document was not found for this tenant.');
    }

    await this.assertDocumentAccess(
      currentUser,
      before,
      SecurityPrivilege.WRITE,
      SecurityPrivilege.WRITE,
    );

    if (dto.documentTypeId !== undefined && dto.documentTypeId !== null) {
      await this.validateDocumentType(currentUser.tenantId, dto.documentTypeId);
    }

    if (
      dto.documentCategoryId !== undefined &&
      dto.documentCategoryId !== null
    ) {
      await this.validateDocumentCategory(
        currentUser.tenantId,
        dto.documentCategoryId,
      );
    }

    await this.documentsRepository.updateDocument(
      currentUser.tenantId,
      documentId,
      {
        ...(dto.documentTypeId !== undefined
          ? { documentTypeId: dto.documentTypeId }
          : {}),
        ...(dto.documentCategoryId !== undefined
          ? { documentCategoryId: dto.documentCategoryId }
          : {}),
        ...(dto.title !== undefined
          ? { title: dto.title?.trim() ?? null }
          : {}),
        ...(dto.description !== undefined
          ? { description: dto.description?.trim() ?? null }
          : {}),
        updatedById: currentUser.userId,
      },
    );

    const after = await this.documentsRepository.findById(
      currentUser.tenantId,
      documentId,
    );

    if (!after) {
      throw new NotFoundException('Document was not found after update.');
    }

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'DOCUMENT_UPDATED',
      entityType: 'Document',
      entityId: documentId,
      beforeSnapshot: this.mapDocument(before),
      afterSnapshot: this.mapDocument(after),
    });

    return this.mapDocument(after);
  }

  async archive(currentUser: AuthenticatedUser, documentId: string) {
    const document = await this.documentsRepository.findById(
      currentUser.tenantId,
      documentId,
    );

    if (!document || document.isArchived) {
      throw new NotFoundException('Document was not found for this tenant.');
    }

    await this.assertDocumentAccess(
      currentUser,
      document,
      SecurityPrivilege.DELETE,
      SecurityPrivilege.WRITE,
    );

    await this.documentsRepository.archiveDocument(
      currentUser.tenantId,
      documentId,
      currentUser.userId,
    );

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'DOCUMENT_ARCHIVED',
      entityType: 'Document',
      entityId: documentId,
      beforeSnapshot: this.mapDocument(document),
      afterSnapshot: { isArchived: true },
    });

    return { id: documentId, archived: true };
  }

  /**
   * The shared open path for both `/view` and `/download`.
   *
   * `disableExternalDownloads` used to gate only the download route, but an
   * inline PDF opened through `/view` can be saved from the browser's own
   * viewer just as easily as a `Content-Disposition: attachment` response —
   * the setting's purpose is stopping bytes from leaving the tenant, not
   * choosing a disposition header. So the check lives here, in the one method
   * both routes ultimately call, rather than being duplicated (and therefore
   * driftable) at each call site (FILE-11).
   */
  async openForView(
    currentUser: AuthenticatedUser,
    documentId: string,
    mode: 'VIEWED' | 'DOWNLOADED' = 'VIEWED',
  ) {
    const document = await this.documentsRepository.findById(
      currentUser.tenantId,
      documentId,
    );

    if (!document || document.isArchived || !document.storageKey) {
      throw new NotFoundException('Document was not found for this tenant.');
    }

    // The tenant's own published branding asset is read by every signed-in user on
    // every page; recording that would be noise, not an access trail.
    let brandingBypass = false;
    try {
      await this.assertDocumentReadAccess(currentUser, document);
    } catch (error) {
      /*
       * The tenant's own logo is shown in the shell to every signed-in user, but
       * it is stored as an ordinary document that a SELF-scoped role cannot read
       * (DP-QA-016: a broken image for every employee and HR user). Content the
       * tenant has published as branding is readable bytes-only by its own
       * users; the document record, list and metadata stay behind the normal
       * check, and nothing outside the current branding settings qualifies.
       */
      if (
        error instanceof NotFoundException &&
        (await this.isPublishedBrandingAsset(currentUser.tenantId, documentId))
      ) {
        brandingBypass = true;
      } else {
        throw error;
      }
    }

    const documentSettings =
      await this.tenantSettingsResolverService.getDocumentSettings(
        currentUser.tenantId,
      );
    if (documentSettings.disableExternalDownloads) {
      throw new BadRequestException(
        'Document downloads are disabled by tenant document settings.',
      );
    }

    const file = await this.storageService.openFile(document.storageKey, {
      kind: 'tenant',
      tenantId: currentUser.tenantId,
    });

    /*
     * BUG-3185. Reading a document was recorded nowhere, so \who opened this
     * contract / ID / payslip\ could not be answered. Recorded only after access
     * was granted and the bytes opened, so a refusal writes nothing. The row names
     * the document, never its content. An audit failure is logged and never blocks
     * the read: this is an access trail, not a gate.
     */
    if (!brandingBypass) {
      try {
        await this.auditService.log({
          tenantId: currentUser.tenantId,
          actorUserId: currentUser.userId,
          action:
            mode === 'DOWNLOADED'
              ? AUDIT_ACTIONS.DOCUMENT_DOWNLOADED
              : AUDIT_ACTIONS.DOCUMENT_VIEWED,
          entityType: 'Document',
          entityId: document.id,
          sourceModule: 'documents',
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'unknown error';
        this.logger.warn(
          `Could not record ${mode.toLowerCase()} of document ${document.id}: ${reason}`,
        );
      }
    }

    return { document, file };
  }

  /**
   * DP-MASTER WP-13.S5. A file that belongs to a service case. The same upload rules as every other
   * document (type, extension, size, tenant settings) and the same storage, but no DocumentLink: the
   * file is reachable only through the case, whose own access check the caller has already made, and
   * the generic document routes refuse it to anyone without service-cases.manage.
   */
  async storeScopedFile(
    currentUser: AuthenticatedUser,
    file: UploadedFile | undefined,
    scope: { segment: string; id: string },
  ) {
    const documentSettings =
      await this.tenantSettingsResolverService.getDocumentSettings(
        currentUser.tenantId,
      );
    const validated = this.validateUploadedFile(file, documentSettings);
    const stored = await this.storageService.saveFile({
      buffer: validated.buffer,
      originalFileName: validated.originalname,
      contentType: validated.mimetype,
      scope: { kind: 'tenant', tenantId: currentUser.tenantId },
      domain: 'documents',
      segments: [scope.segment, scope.id],
    });
    const created = await this.documentsRepository.createDocument({
      tenantId: currentUser.tenantId,
      originalFileName: validated.originalname,
      storedFileName: stored.storageKey.split('/').pop() ?? null,
      mimeType: validated.mimetype,
      fileExtension: normalizeFileExtension(validated.originalname),
      sizeInBytes: validated.size,
      storageKey: stored.storageKey,
      storageProvider: stored.storageProvider,
      checksumSha256: stored.checksumSha256,
      scanStatus: FileScanStatus.SCAN_NOT_CONFIGURED,
      uploadedByUserId: currentUser.userId,
      createdById: currentUser.userId,
      updatedById: currentUser.userId,
    });
    return {
      id: created.id,
      originalFileName: created.originalFileName,
      mimeType: created.mimeType,
      sizeInBytes: created.sizeInBytes,
    };
  }

  /** Open a scoped file's bytes. The caller has proved the right to the case; a quarantined file never opens. */
  async openScopedFile(currentUser: AuthenticatedUser, documentId: string) {
    const document = await this.documentsRepository.findById(
      currentUser.tenantId,
      documentId,
    );
    if (
      !document ||
      document.isArchived ||
      !document.storageKey ||
      document.scanStatus === FileScanStatus.QUARANTINED
    ) {
      throw new NotFoundException('Document was not found for this tenant.');
    }
    const settings =
      await this.tenantSettingsResolverService.getDocumentSettings(
        currentUser.tenantId,
      );
    if (settings.disableExternalDownloads) {
      throw new BadRequestException(
        'Document downloads are disabled by tenant document settings.',
      );
    }
    const file = await this.storageService.openFile(document.storageKey, {
      kind: 'tenant',
      tenantId: currentUser.tenantId,
    });
    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: AUDIT_ACTIONS.DOCUMENT_DOWNLOADED,
      entityType: 'Document',
      entityId: document.id,
      sourceModule: 'documents',
    });
    return { document, file };
  }

  private async isPublishedBrandingAsset(tenantId: string, documentId: string) {
    const published = await this.prisma.tenantSetting.findFirst({
      where: {
        tenantId,
        category: 'branding',
        key: { endsWith: 'DocumentId' },
        value: { equals: documentId },
      },
      select: { id: true },
    });

    return Boolean(published);
  }

  async openForDownload(currentUser: AuthenticatedUser, documentId: string) {
    return this.openForView(currentUser, documentId, 'DOWNLOADED');
  }

  private buildDocumentReadWhere(
    currentUser: AuthenticatedUser,
  ): Prisma.DocumentWhereInput {
    const accessLevel = resolveEffectiveAccessLevel(
      currentUser,
      ENTITY_KEYS.DOCUMENTS,
      SecurityPrivilege.READ,
    );

    // WP-13.S5: case attachments are listed only for people who manage cases.
    const noCaseFiles: Prisma.DocumentWhereInput =
      currentUser.permissionKeys.includes('service-cases.manage')
        ? {}
        : { serviceCaseAttachments: { none: {} } };
    if (accessLevel === SecurityAccessLevel.TENANT) return noCaseFiles;
    if (accessLevel === SecurityAccessLevel.NONE) {
      return { id: '__rbac_no_document_access__' };
    }

    const employeeWhere = buildScopedAccessWhere<Prisma.EmployeeWhereInput>(
      currentUser,
      ENTITY_KEYS.EMPLOYEES,
      SecurityPrivilege.READ,
      { organizationIdField: null, userIdField: 'userId' },
    );

    return {
      links: {
        some: {
          OR: [
            { employee: { is: employeeWhere } },
            { leaveRequest: { is: { employee: { is: employeeWhere } } } },
          ],
        },
      },
    };
  }

  private async assertDocumentReadAccess(
    currentUser: AuthenticatedUser,
    document: DocumentWithRelations,
  ) {
    return this.assertDocumentAccess(
      currentUser,
      document,
      SecurityPrivilege.READ,
      SecurityPrivilege.READ,
    );
  }

  private async assertDocumentAccess(
    currentUser: AuthenticatedUser,
    document: DocumentWithRelations,
    documentPrivilege: SecurityPrivilege,
    employeePrivilege: SecurityPrivilege,
  ) {
    // WP-13.S5: a case attachment is read through its case, and here only by the people who manage cases.
    const onCase = await this.prisma.serviceCaseAttachment.findFirst({
      where: { tenantId: currentUser.tenantId, documentId: document.id },
      select: { id: true },
    });
    if (onCase) {
      if (currentUser.permissionKeys.includes('service-cases.manage')) return;
      throw new NotFoundException('Document was not found for this tenant.');
    }

    const accessLevel = resolveEffectiveAccessLevel(
      currentUser,
      ENTITY_KEYS.DOCUMENTS,
      documentPrivilege,
    );
    if (accessLevel === SecurityAccessLevel.TENANT) return;

    for (const link of document.links) {
      const employeeId = await this.resolveOwningEmployeeId(
        currentUser.tenantId,
        link.entityType,
        link.entityId,
      );
      if (!employeeId) continue;
      const visible = await this.prisma.employee.findFirst({
        where: {
          AND: [
            {
              id: employeeId,
              tenantId: currentUser.tenantId,
              isDeleted: false,
            },
            buildScopedAccessWhere<Prisma.EmployeeWhereInput>(
              currentUser,
              ENTITY_KEYS.EMPLOYEES,
              employeePrivilege,
              { organizationIdField: null, userIdField: 'userId' },
            ),
          ],
        },
        select: { id: true },
      });
      if (visible) return;
    }

    throw new NotFoundException('Document was not found for this tenant.');
  }

  listDocumentTypes(tenantId: string) {
    return this.documentsRepository.listDocumentTypes(tenantId);
  }

  async createDocumentType(
    currentUser: AuthenticatedUser,
    dto: CreateDocumentTypeDto,
  ) {
    refuseGlobalFromTenant(dto.isGlobal);
    const created = await this.prisma.documentType.create({
      data: {
        tenantId: currentUser.tenantId,
        key: dto.key.trim().toLowerCase(),
        name: dto.name.trim(),
        description: dto.description?.trim(),
        allowedMimeTypes: dto.allowedMimeTypes?.length
          ? dto.allowedMimeTypes.map((item) => item.trim())
          : undefined,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
        createdById: currentUser.userId,
        updatedById: currentUser.userId,
      },
    });

    return created;
  }

  async findDocumentTypeById(tenantId: string, id: string) {
    const type = await this.prisma.documentType.findFirst({
      where: { id, OR: [{ tenantId }, { tenantId: null }] },
    });
    if (!type) throw new NotFoundException('Document type was not found.');
    return type;
  }

  /*
   * TASK-0036 — document types had no update route at all. A global type is
   * shared by every tenant and edited only by the platform, as categories are.
   */
  async updateDocumentType(
    currentUser: AuthenticatedUser,
    id: string,
    dto: UpdateDocumentTypeDto,
  ) {
    const existing = await this.findDocumentTypeById(currentUser.tenantId, id);
    if (existing.tenantId === null) {
      throw new BadRequestException('Global document types cannot be edited.');
    }
    if (
      dto.key !== undefined &&
      dto.key.trim().toLowerCase() !== existing.key
    ) {
      throw new BadRequestException({
        code: 'DOCUMENT_TYPE_KEY_IMMUTABLE',
        message:
          'The key of a document type cannot be changed; documents reference it.',
      });
    }
    const updated = await this.prisma.documentType.update({
      where: { id: existing.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description?.trim() ?? null }
          : {}),
        ...(dto.allowedMimeTypes !== undefined
          ? {
              allowedMimeTypes: dto.allowedMimeTypes.map((item) => item.trim()),
            }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        updatedById: currentUser.userId,
      },
    });
    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'DOCUMENT_TYPE_UPDATED',
      entityType: 'DocumentType',
      entityId: updated.id,
      beforeSnapshot: existing,
      afterSnapshot: updated,
    });
    return updated;
  }

  listDocumentCategories(tenantId: string) {
    return this.documentsRepository.listDocumentCategories(tenantId);
  }

  async findDocumentCategoryById(tenantId: string, id: string) {
    const category = await this.prisma.documentCategory.findFirst({
      where: {
        id,
        OR: [{ tenantId }, { tenantId: null }],
      },
      include: { _count: { select: { documents: true } } },
    });
    if (!category) {
      throw new NotFoundException('Document category was not found.');
    }
    return category;
  }

  async createDocumentCategory(
    currentUser: AuthenticatedUser,
    dto: CreateDocumentCategoryDto,
  ) {
    refuseGlobalFromTenant(dto.isGlobal);
    const created = await this.prisma.documentCategory.create({
      data: {
        tenantId: currentUser.tenantId,
        code: normalizeCategoryCode(dto.code ?? dto.name),
        name: dto.name.trim(),
        description: dto.description?.trim(),
        appliesTo: normalizeStringList(dto.appliesTo, ['GENERAL']),
        expirable: dto.expirable ?? false,
        requiresVerification: dto.requiresVerification ?? false,
        defaultRetentionMonths: dto.defaultRetentionMonths,
        allowedExtensionsOverride: normalizeExtensions(
          dto.allowedExtensionsOverride,
        ),
        maximumUploadSizeOverrideMb: dto.maximumUploadSizeOverrideMb,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
        createdById: currentUser.userId,
        updatedById: currentUser.userId,
      },
    });

    return created;
  }

  async updateDocumentCategory(
    currentUser: AuthenticatedUser,
    id: string,
    dto: CreateDocumentCategoryDto,
  ) {
    const existing = await this.prisma.documentCategory.findFirst({
      where: {
        id,
        OR: [{ tenantId: currentUser.tenantId }, { tenantId: null }],
      },
    });
    if (!existing) {
      throw new NotFoundException('Document category was not found.');
    }
    if (existing.tenantId === null) {
      throw new BadRequestException(
        'Global document categories cannot be edited.',
      );
    }
    return this.prisma.documentCategory.update({
      where: { id },
      data: {
        ...(dto.code !== undefined
          ? { code: normalizeCategoryCode(dto.code) }
          : {}),
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description?.trim() ?? null }
          : {}),
        ...(dto.appliesTo !== undefined
          ? { appliesTo: normalizeStringList(dto.appliesTo, ['GENERAL']) }
          : {}),
        ...(dto.expirable !== undefined ? { expirable: dto.expirable } : {}),
        ...(dto.requiresVerification !== undefined
          ? { requiresVerification: dto.requiresVerification }
          : {}),
        ...(dto.defaultRetentionMonths !== undefined
          ? { defaultRetentionMonths: dto.defaultRetentionMonths }
          : {}),
        ...(dto.allowedExtensionsOverride !== undefined
          ? {
              allowedExtensionsOverride: normalizeExtensions(
                dto.allowedExtensionsOverride,
              ),
            }
          : {}),
        ...(dto.maximumUploadSizeOverrideMb !== undefined
          ? { maximumUploadSizeOverrideMb: dto.maximumUploadSizeOverrideMb }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        updatedById: currentUser.userId,
      },
    });
  }

  async deactivateDocumentCategory(currentUser: AuthenticatedUser, id: string) {
    const existing = await this.prisma.documentCategory.findFirst({
      where: { id, tenantId: currentUser.tenantId },
      include: { _count: { select: { documents: true } } },
    });
    if (!existing) {
      throw new NotFoundException('Document category was not found.');
    }
    if (existing._count.documents > 0) {
      throw new BadRequestException(
        'Document category cannot be deleted while documents reference it.',
      );
    }
    return this.prisma.documentCategory.update({
      where: { id },
      data: { isActive: false, updatedById: currentUser.userId },
    });
  }

  private validateUploadedFile(
    file: UploadedFile | undefined,
    documentSettings: {
      maxUploadSizeMb: number;
      allowedExtensions: string[];
      blockedExtensions: string[];
      allowedMimeTypes: string[];
    },
  ) {
    if (!file) {
      throw new BadRequestException('A file upload is required.');
    }

    const settingsMimeTypes = new Set(documentSettings.allowedMimeTypes);
    const allowedMimeTypes =
      settingsMimeTypes.size > 0
        ? settingsMimeTypes
        : ALLOWED_DOCUMENT_MIME_TYPES;
    if (!allowedMimeTypes.has(file.mimetype.toLowerCase())) {
      throw new BadRequestException('Uploaded file type is not supported.');
    }

    const normalizedExtension = normalizeFileExtension(file.originalname);
    const extension = (normalizedExtension ?? '').replace('.', '');
    const allowedExtensions = new Set(
      documentSettings.allowedExtensions.map((value) => value.toLowerCase()),
    );
    const blockedExtensions = new Set(
      documentSettings.blockedExtensions.map((value) => value.toLowerCase()),
    );
    if (blockedExtensions.has(extension.toLowerCase())) {
      throw new BadRequestException(
        `Uploaded file extension .${extension} is blocked for this tenant.`,
      );
    }
    if (
      allowedExtensions.size > 0 &&
      !allowedExtensions.has(extension.toLowerCase())
    ) {
      throw new BadRequestException(
        `Uploaded file extension .${extension} is not allowed for this tenant.`,
      );
    }

    const configuredMaxBytes = documentSettings.maxUploadSizeMb * 1024 * 1024;
    const technicalMaxBytes = this.storageService.getMaxUploadBytes();
    const effectiveMaxBytes = Math.min(configuredMaxBytes, technicalMaxBytes);
    if (file.size > effectiveMaxBytes) {
      throw new BadRequestException(
        'Uploaded file exceeds the allowed size limit.',
      );
    }

    return file;
  }

  private async validateDocumentType(
    tenantId: string,
    documentTypeId?: string | null,
  ) {
    if (!documentTypeId) {
      return null;
    }

    const documentType = await this.prisma.documentType.findFirst({
      where: {
        id: documentTypeId,
        isActive: true,
        OR: [{ tenantId }, { tenantId: null }],
      },
    });

    if (!documentType) {
      throw new BadRequestException(
        'Selected document type is not available for this tenant.',
      );
    }

    return documentType;
  }

  private async validateDocumentCategory(
    tenantId: string,
    documentCategoryId?: string | null,
  ) {
    if (!documentCategoryId) {
      return null;
    }

    const documentCategory = await this.prisma.documentCategory.findFirst({
      where: {
        id: documentCategoryId,
        isActive: true,
        OR: [{ tenantId }, { tenantId: null }],
      },
    });

    if (!documentCategory) {
      throw new BadRequestException(
        'Selected document category is not available for this tenant.',
      );
    }

    return documentCategory;
  }

  private async assertValidLinkedEntity(
    tenantId: string,
    entityType: DocumentEntityType,
    entityId: string,
  ) {
    switch (entityType) {
      case DocumentEntityType.EMPLOYEE: {
        const employee = await this.prisma.employee.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!employee) {
          throw new BadRequestException(
            'Selected employee does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.PROJECT: {
        const project = await this.prisma.project.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!project) {
          throw new BadRequestException(
            'Selected project does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.LEAVE_REQUEST: {
        const leaveRequest = await this.prisma.leaveRequest.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!leaveRequest) {
          throw new BadRequestException(
            'Selected leave request does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.CANDIDATE: {
        const candidate = await this.prisma.candidate.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!candidate) {
          throw new BadRequestException(
            'Selected candidate does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.PAYROLL_RECORD: {
        const payrollRecord = await this.prisma.payrollRecord.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!payrollRecord) {
          throw new BadRequestException(
            'Selected payroll record does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.PAYSLIP: {
        const payslip = await this.prisma.payslip.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!payslip) {
          throw new BadRequestException(
            'Selected payslip does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.PAYROLL_BANK_EXPORT: {
        const bankExport = await this.prisma.payrollBankExport.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!bankExport) {
          throw new BadRequestException(
            'Selected payroll bank export does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.ONBOARDING_RECORD: {
        const onboarding = await this.prisma.employeeOnboarding.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!onboarding) {
          throw new BadRequestException(
            'Selected onboarding record does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.TENANT: {
        const tenant = await this.prisma.tenant.findFirst({
          where: { id: entityId },
          select: { id: true },
        });
        if (!tenant || tenant.id !== tenantId) {
          throw new BadRequestException(
            'Selected tenant record does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.INVOICE: {
        const invoice = await this.prisma.invoice.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!invoice) {
          throw new BadRequestException(
            'Selected invoice does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.ATTENDANCE: {
        const attendance = await this.prisma.attendanceEntry.findFirst({
          where: { tenantId, id: entityId },
          select: { id: true },
        });
        if (!attendance) {
          throw new BadRequestException(
            'Selected attendance record does not belong to this tenant.',
          );
        }
        return;
      }
      case DocumentEntityType.POLICY:
      case DocumentEntityType.OTHER:
        return;
      default:
        throw new BadRequestException('Unsupported document entity type.');
    }
  }

  private mapDocument(document: DocumentWithRelations) {
    return {
      id: document.id,
      tenantId: document.tenantId,
      documentTypeId: document.documentTypeId,
      documentCategoryId: document.documentCategoryId,
      title: document.title,
      originalFileName: document.originalFileName,
      storedFileName: document.storedFileName,
      mimeType: document.mimeType,
      fileExtension: document.fileExtension,
      sizeInBytes: document.sizeInBytes,
      description: document.description,
      isArchived: document.isArchived,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      documentType: document.documentType
        ? mapDocumentType(document.documentType)
        : null,
      documentCategory: document.documentCategory
        ? mapDocumentCategory(document.documentCategory)
        : null,
      uploadedByUser: document.uploadedByUser
        ? {
            id: document.uploadedByUser.id,
            firstName: document.uploadedByUser.firstName,
            lastName: document.uploadedByUser.lastName,
            fullName: `${document.uploadedByUser.firstName} ${document.uploadedByUser.lastName}`,
            email: document.uploadedByUser.email,
          }
        : null,
      links: document.links.map((link) => ({
        id: link.id,
        entityType: link.entityType,
        entityId: link.entityId,
        employeeId: link.employeeId,
        candidateId: link.candidateId,
        leaveRequestId: link.leaveRequestId,
        createdAt: link.createdAt,
      })),
      viewPath: `/api/documents/${document.id}/view`,
      downloadPath: `/api/documents/${document.id}/download`,
    };
  }
}

/*
 * BUG-3809 — a tenant route honoured `isGlobal` and wrote a type or category
 * with no tenant, which every tenant then saw. Global rows are seeded by the
 * platform (seed-config); a tenant may only create its own.
 */
function refuseGlobalFromTenant(isGlobal: boolean | undefined) {
  if (isGlobal) {
    throw new ForbiddenException({
      code: 'DOCUMENT_GLOBAL_FORBIDDEN',
      message:
        'Shared document types and categories are managed by DijiPeople.',
    });
  }
}

function normalizeFileExtension(fileName: string) {
  const extension = extname(fileName).trim().toLowerCase();
  return extension.length > 0 ? extension : null;
}

function normalizeCategoryCode(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
}

function normalizeStringList(value: string[] | undefined, fallback: string[]) {
  if (!Array.isArray(value)) return fallback;
  const normalized = value
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
  return normalized.length > 0 ? [...new Set(normalized)] : fallback;
}

function normalizeExtensions(value: string[] | undefined) {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .map((item) => item.trim().toLowerCase().replace(/^\.+/, ''))
        .filter(Boolean),
    ),
  ];
}

function buildEntityLinkFields(
  entityType: DocumentEntityType,
  entityId: string,
) {
  switch (entityType) {
    case DocumentEntityType.EMPLOYEE:
      return { employeeId: entityId };
    case DocumentEntityType.CANDIDATE:
      return { candidateId: entityId };
    case DocumentEntityType.LEAVE_REQUEST:
      return { leaveRequestId: entityId };
    default:
      return {};
  }
}

function mapDocumentType(documentType: {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  allowedMimeTypes?: Prisma.JsonValue;
  isActive?: boolean;
  sortOrder?: number;
}) {
  return {
    id: documentType.id,
    key: documentType.key,
    name: documentType.name,
    description: documentType.description,
    allowedMimeTypes: documentType.allowedMimeTypes,
    isActive: documentType.isActive,
    sortOrder: documentType.sortOrder,
  };
}

function mapDocumentCategory(documentCategory: {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}) {
  return {
    id: documentCategory.id,
    code: documentCategory.code,
    name: documentCategory.name,
    description: documentCategory.description,
    isActive: documentCategory.isActive,
    sortOrder: documentCategory.sortOrder,
  };
}
