import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { AppError } from '../../common/errors/app-error';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantEntitlementService } from '../../common/security/tenant-entitlement.service';
import { AuditService } from '../audit/audit.service';
import { ProjectsService } from '../projects/projects.service';
import {
  ApplyProjectTemplateDto,
  CreateProjectTemplateDto,
  UpdateProjectTemplateDto,
} from './dto/project-lifecycle.dto';
import {
  phaseRef,
  TEMPLATE_EXTERNAL_SYSTEM,
  taskRef,
  TemplateDefinitionError,
  templateRunPrefix,
  validateTemplateDefinition,
  type TemplateDefinition,
} from './project-lifecycle';
import {
  assertCanEditTemplate,
  assertCanManageProject,
  canEditTemplate,
} from './project-lifecycle-scope';
import { WorkItemsService } from './work-items.service';

/*
 * DP-MASTER WP-06.S4. Project templates (phases and tasks with dependencies) and
 * applying one to a project. Every query filters tenantId from the caller; the
 * definition is validated on every write and again on apply, so a row edited
 * out of band cannot create a cycle of work.
 */
const SELECT = {
  id: true,
  key: true,
  name: true,
  definition: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProjectTemplateSelect;

function invalid(error: TemplateDefinitionError): never {
  throw new AppError('PROJECT_TEMPLATE_INVALID', {
    message: error.message,
    details: { problems: error.problems },
  });
}

function checked(raw: unknown): TemplateDefinition {
  try {
    return validateTemplateDefinition(raw);
  } catch (error) {
    if (error instanceof TemplateDefinitionError) invalid(error);
    throw error;
  }
}

@Injectable()
export class ProjectTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly projects: ProjectsService,
    private readonly workItems: WorkItemsService,
    private readonly entitlements: TenantEntitlementService,
  ) {}

  /** Templates live in Projects; the work they create lives in Work management. */
  private async assertProjectsEntitled(user: AuthenticatedUser, route: string) {
    await this.entitlements.assertEntitled(
      user.tenantId,
      [TENANT_FEATURE_KEYS.PROJECTS],
      route,
    );
  }

  async list(user: AuthenticatedUser, includeInactive: boolean) {
    await this.assertProjectsEntitled(user, 'GET /project-templates');
    const items = await this.prisma.projectTemplate.findMany({
      where: {
        tenantId: user.tenantId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      select: { ...SELECT, createdById: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    // canEdit is the server's own answer, so the UI never offers an edit the API
    // would refuse (ADR-0034); createdById itself is not returned.
    return {
      items: items.map(({ createdById, ...item }) => ({
        ...item,
        canEdit: canEditTemplate(user, { createdById }),
      })),
    };
  }

  async findOne(user: AuthenticatedUser, id: string) {
    await this.assertProjectsEntitled(user, 'GET /project-templates/:id');
    const template = await this.prisma.projectTemplate.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { ...SELECT, createdById: true },
    });
    if (!template) throw new NotFoundException('Template not found.');
    const { createdById, ...rest } = template;
    return { ...rest, canEdit: canEditTemplate(user, { createdById }) };
  }

  async create(user: AuthenticatedUser, dto: CreateProjectTemplateDto) {
    await this.assertProjectsEntitled(user, 'POST /project-templates');
    const definition = checked(dto.definition);
    const existing = await this.prisma.projectTemplate.findFirst({
      where: { tenantId: user.tenantId, key: dto.key },
      select: { id: true },
    });
    if (existing) {
      throw new AppError('PROJECT_TEMPLATE_INVALID', {
        message: 'A template with that key already exists.',
        statusCode: 409,
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.projectTemplate.create({
        data: {
          tenantId: user.tenantId,
          key: dto.key,
          name: dto.name.trim(),
          definition: definition as unknown as Prisma.InputJsonValue,
          createdById: user.userId,
        },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: 'PROJECT_TEMPLATE_CREATED',
          entityType: 'ProjectTemplate',
          entityId: created.id,
          afterSnapshot: {
            key: created.key,
            name: created.name,
            phases: definition.phases.length,
          },
        },
        tx,
      );
      // The creator can always edit their own template; the same server answer the
      // list and detail reads give, so the UI needs no second request.
      return {
        ...created,
        canEdit: canEditTemplate(user, { createdById: user.userId }),
      };
    });
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateProjectTemplateDto,
  ) {
    await this.assertProjectsEntitled(user, 'PATCH /project-templates/:id');
    const definition =
      dto.definition !== undefined ? checked(dto.definition) : undefined;
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.projectTemplate.findFirst({
        where: { id, tenantId: user.tenantId },
        select: { ...SELECT, createdById: true },
      });
      if (!before) throw new NotFoundException('Template not found.');
      // A template is shared by every project that can apply it: a project-scoped
      // holder edits only their own (ADR-0034).
      assertCanEditTemplate(user, before);
      const updated = await tx.projectTemplate.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(definition
            ? { definition: definition as unknown as Prisma.InputJsonValue }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: 'PROJECT_TEMPLATE_UPDATED',
          entityType: 'ProjectTemplate',
          entityId: id,
          beforeSnapshot: {
            name: before.name,
            isActive: before.isActive,
            definitionChanged: false,
          },
          afterSnapshot: {
            name: updated.name,
            isActive: updated.isActive,
            definitionChanged: definition !== undefined,
          },
        },
        tx,
      );
      return {
        ...updated,
        canEdit: canEditTemplate(user, { createdById: before.createdById }),
      };
    });
  }

  /**
   * Creates one MILESTONE per phase and one TASK per template task under it,
   * with the dependencies, in ONE transaction. The run key makes it safe to
   * retry: every created item carries a marker built from (project, template,
   * run key), a per-run advisory lock serialises concurrent attempts, and a
   * second apply under the same key is refused rather than duplicated.
   */
  async apply(
    user: AuthenticatedUser,
    projectId: string,
    dto: ApplyProjectTemplateDto,
  ) {
    await this.assertProjectsEntitled(
      user,
      'POST /projects/:projectId/apply-template',
    );
    await assertCanManageProject(
      this.prisma,
      user,
      await this.projects.findByIdForUser(user, projectId),
    );
    const tenantId = user.tenantId;
    const template = await this.prisma.projectTemplate.findFirst({
      where: { id: dto.templateId, tenantId },
      select: { id: true, name: true, isActive: true, definition: true },
    });
    if (!template) throw new NotFoundException('Template not found.');
    if (!template.isActive) {
      throw new AppError('PROJECT_TEMPLATE_INVALID', {
        message: 'An inactive template cannot be applied.',
      });
    }
    const definition = checked(template.definition);
    if (dto.ownerEmployeeId) {
      const owner = await this.prisma.employee.findFirst({
        where: { id: dto.ownerEmployeeId, tenantId },
        select: { id: true, employmentStatus: true },
      });
      if (!owner || owner.employmentStatus === 'TERMINATED') {
        throw new AppError('PROJECT_TEMPLATE_INVALID', {
          message: 'The owner was not found.',
        });
      }
      await this.workItems.assertInWriteScope(user, owner.id);
    }
    const start = dto.startDate ? new Date(dto.startDate) : null;
    const prefix = templateRunPrefix(projectId, template.id, dto.runKey);

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`project-template-run:${prefix}`}))`;
        // The project is re-read under the run lock: closing it and applying a
        // template cannot both win.
        const locked = await tx.$queryRaw<
          { status: string; projectManagerEmployeeId: string | null }[]
        >`
          SELECT "status"::text AS "status", "projectManagerEmployeeId"
          FROM "Project"
          WHERE "id" = ${projectId} AND "tenantId" = ${tenantId}
          FOR UPDATE`;
        if (!locked[0]) throw new NotFoundException('Project not found.');
        // The manager may have changed since the early check (ADR-0034).
        await assertCanManageProject(tx, user, locked[0]);
        if (locked[0]?.status === 'CLOSED')
          throw new AppError('PROJECT_CLOSED');

        const already = await tx.workItem.count({
          where: {
            tenantId,
            externalSystem: TEMPLATE_EXTERNAL_SYSTEM,
            externalRef: { startsWith: prefix },
          },
        });
        if (already > 0) {
          throw new AppError('PROJECT_TEMPLATE_APPLIED', {
            details: { existingItems: already },
          });
        }

        const base = {
          tenantId,
          projectId,
          externalSystem: TEMPLATE_EXTERNAL_SYSTEM,
          createdById: user.userId,
          updatedById: user.userId,
        };
        const taskIds: string[] = [];
        const phaseIds: string[] = [];
        for (const [p, phase] of definition.phases.entries()) {
          const due =
            start && phase.offsetDays !== undefined
              ? new Date(start.getTime() + phase.offsetDays * 86_400_000)
              : null;
          const milestone = await tx.workItem.create({
            data: {
              ...base,
              kind: 'MILESTONE',
              title: phase.name,
              dueAt: due,
              externalRef: `${prefix}${phaseRef(p)}`,
            },
            select: { id: true },
          });
          phaseIds.push(milestone.id);
          for (const [t, task] of phase.tasks.entries()) {
            const created = await tx.workItem.create({
              data: {
                ...base,
                kind: 'TASK',
                title: task.title,
                milestoneId: milestone.id,
                ownerEmployeeId: dto.ownerEmployeeId ?? null,
                externalRef: `${prefix}${taskRef(p, t)}`,
              },
              select: { id: true },
            });
            taskIds.push(created.id);
            // An estimate belongs to a person, so it is kept only when the work
            // is given to one.
            if (dto.ownerEmployeeId && task.estimateMinutes) {
              await tx.workItemContributor.create({
                data: {
                  tenantId,
                  workItemId: created.id,
                  employeeId: dto.ownerEmployeeId,
                  estimateMinutes: task.estimateMinutes,
                },
              });
            }
          }
        }
        const flat = definition.phases.flatMap((phase) => phase.tasks);
        let dependencies = 0;
        for (const [index, task] of flat.entries()) {
          for (const dep of task.dependsOn ?? []) {
            await tx.workItemDependency.create({
              data: {
                tenantId,
                workItemId: taskIds[index],
                dependsOnId: taskIds[dep],
                createdById: user.userId,
              },
            });
            dependencies += 1;
          }
        }
        await this.audit.log(
          {
            tenantId,
            actorUserId: user.userId,
            action: 'PROJECT_TEMPLATE_APPLIED',
            entityType: 'Project',
            entityId: projectId,
            afterSnapshot: {
              templateId: template.id,
              runKey: dto.runKey,
              phases: phaseIds.length,
              tasks: taskIds.length,
              dependencies,
            },
          },
          tx,
        );
        return {
          templateId: template.id,
          runKey: dto.runKey,
          phases: phaseIds.length,
          tasks: taskIds.length,
          dependencies,
        };
      },
      { timeout: 30_000, maxWait: 15_000 },
    );
  }
}
