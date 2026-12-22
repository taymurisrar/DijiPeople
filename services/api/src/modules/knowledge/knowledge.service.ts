import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { normalizeAudiences } from '../announcements/announcement-rules';
import {
  audienceLabels,
  audienceTargetsExist,
  resolveCaller,
} from '../announcements/audience-resolver';
import type {
  CreateArticleDto,
  CreateLinkDto,
  LinkedQueryDto,
  ListManageArticlesDto,
  SearchArticlesDto,
  UpdateArticleDto,
} from './knowledge.dto';
import {
  cleanText,
  excerpt,
  searchTerm,
  visibleArticleWhere,
} from './knowledge-rules';

/*
 * DP-MASTER WP-13.S7. A tenant knowledge base with versioned articles and server-side audiences.
 *
 * What a reader sees is only ever the latest PUBLISHED version of a PUBLISHED article addressed to them,
 * resolved here from the caller's own department, teams and roles. Publishing freezes the open draft as
 * a new immutable version (the one before becomes SUPERSEDED); an edit never touches a published
 * version, it opens or changes the single DRAFT. Search runs over exactly that visible set, so it can
 * never reveal that an article the caller cannot open exists. Text is plain: it is stored as typed and
 * rendered as text, never as markup. No external content is fetched or embedded.
 */
const AUDIT = {
  CREATED: 'KNOWLEDGE_ARTICLE_CREATED',
  DRAFT_SAVED: 'KNOWLEDGE_ARTICLE_DRAFT_SAVED',
  UPDATED: 'KNOWLEDGE_ARTICLE_UPDATED',
  PUBLISHED: 'KNOWLEDGE_ARTICLE_PUBLISHED',
  ARCHIVED: 'KNOWLEDGE_ARTICLE_ARCHIVED',
  LINKED: 'KNOWLEDGE_ARTICLE_LINKED',
  UNLINKED: 'KNOWLEDGE_ARTICLE_UNLINKED',
} as const;

const VERSION_SELECT = {
  id: true,
  versionNo: true,
  title: true,
  summary: true,
  body: true,
  state: true,
  publishedAt: true,
  createdAt: true,
} satisfies Prisma.KnowledgeArticleVersionSelect;

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private notFound() {
    return new NotFoundException({
      code: 'KNOWLEDGE_ARTICLE_NOT_FOUND',
      message: 'Article not found.',
    });
  }

  private conflict(message: string) {
    return new ConflictException({
      code: 'KNOWLEDGE_STATE_CONFLICT',
      message,
    });
  }

  private async checkTargets(
    tenantId: string,
    audiences: ReturnType<typeof normalizeAudiences>,
  ) {
    if (!(await audienceTargetsExist(this.prisma, tenantId, audiences))) {
      throw new BadRequestException({
        code: 'KNOWLEDGE_AUDIENCE_TARGET_INVALID',
        message:
          'A department, team or role in the audience is missing or does not exist.',
      });
    }
  }

  /* ----------------------------- reading ----------------------------- */

  /** Search (or browse) the published articles addressed to the caller. */
  async search(user: AuthenticatedUser, q: SearchArticlesDto) {
    const caller = await resolveCaller(this.prisma, user);
    const term = searchTerm(q.q);
    if (q.q && q.q.trim() && !term) {
      return { items: [], term: null, tooShort: true };
    }
    const rows = await this.prisma.knowledgeArticleVersion.findMany({
      where: {
        tenantId: user.tenantId,
        state: 'PUBLISHED',
        article: {
          ...visibleArticleWhere(user.tenantId, caller),
          ...(q.category ? { category: q.category } : {}),
        },
        ...(term
          ? {
              OR: [
                { title: { contains: term, mode: 'insensitive' } },
                { summary: { contains: term, mode: 'insensitive' } },
                { body: { contains: term, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: {
        articleId: true,
        versionNo: true,
        title: true,
        summary: true,
        body: true,
        publishedAt: true,
        article: { select: { category: true } },
      },
      orderBy: [{ publishedAt: 'desc' }],
      take: q.limit ?? 50,
    });
    return {
      items: rows.map((r) => ({
        id: r.articleId,
        title: r.title,
        summary: r.summary,
        category: r.article.category,
        version: r.versionNo,
        publishedAt: r.publishedAt,
        excerpt: excerpt(r.body, term),
      })),
      term,
      tooShort: false,
    };
  }

  /** One article as the caller may read it: the published version, only when addressed to them. */
  async get(user: AuthenticatedUser, id: string) {
    const caller = await resolveCaller(this.prisma, user);
    const article = await this.prisma.knowledgeArticle.findFirst({
      where: { id, ...visibleArticleWhere(user.tenantId, caller) },
      select: { id: true, category: true, publishedVersion: true },
    });
    if (!article?.publishedVersion) throw this.notFound();
    const version = await this.prisma.knowledgeArticleVersion.findFirst({
      where: {
        tenantId: user.tenantId,
        articleId: id,
        versionNo: article.publishedVersion,
        state: 'PUBLISHED',
      },
      select: VERSION_SELECT,
    });
    if (!version) throw this.notFound();
    return {
      id: article.id,
      category: article.category,
      version: version.versionNo,
      title: version.title,
      summary: version.summary,
      body: version.body,
      publishedAt: version.publishedAt,
    };
  }

  /** The articles offered beside a catalogue item or request type, for this caller only. */
  async linked(user: AuthenticatedUser, q: LinkedQueryDto) {
    const caller = await resolveCaller(this.prisma, user);
    const links = await this.prisma.knowledgeArticleLink.findMany({
      where: {
        tenantId: user.tenantId,
        targetType: q.targetType,
        targetId: q.targetId,
        article: visibleArticleWhere(user.tenantId, caller),
      },
      select: { articleId: true },
      take: 50,
    });
    const versions = await this.prisma.knowledgeArticleVersion.findMany({
      where: {
        tenantId: user.tenantId,
        state: 'PUBLISHED',
        articleId: { in: links.map((l) => l.articleId) },
      },
      select: { articleId: true, title: true, summary: true, versionNo: true },
      orderBy: { title: 'asc' },
    });
    return {
      items: versions.map((v) => ({
        id: v.articleId,
        title: v.title,
        summary: v.summary,
        version: v.versionNo,
      })),
    };
  }

  /* ----------------------------- managing ---------------------------- */

  private async shapeManage(
    tenantId: string,
    row: {
      id: string;
      category: string | null;
      status: string;
      publishedVersion: number | null;
      latestVersion: number;
      createdAt: Date;
      updatedAt: Date;
      versions: Array<{
        versionNo: number;
        title: string;
        summary: string | null;
        body: string;
        state: string;
        publishedAt: Date | null;
        createdAt: Date;
        id: string;
      }>;
      audiences: Array<{ type: never; targetId: string | null }>;
    },
    detail: boolean,
  ) {
    const draft = row.versions.find((v) => v.state === 'DRAFT') ?? null;
    const published =
      row.versions.find((v) => v.versionNo === row.publishedVersion) ?? null;
    const head = draft ?? published ?? row.versions[0];
    return {
      id: row.id,
      status: row.status,
      category: row.category,
      title: head?.title ?? '',
      summary: head?.summary ?? null,
      publishedVersion: row.publishedVersion,
      latestVersion: row.latestVersion,
      hasDraft: Boolean(draft),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      audiences: await audienceLabels(this.prisma, tenantId, row.audiences),
      ...(detail
        ? {
            versions: [...row.versions]
              .sort((a, b) => b.versionNo - a.versionNo)
              .map((v) => ({
                id: v.id,
                versionNo: v.versionNo,
                state: v.state,
                title: v.title,
                summary: v.summary,
                body: v.body,
                publishedAt: v.publishedAt,
                createdAt: v.createdAt,
              })),
          }
        : {}),
    };
  }

  private readonly MANAGE_SELECT = {
    id: true,
    category: true,
    status: true,
    publishedVersion: true,
    latestVersion: true,
    createdAt: true,
    updatedAt: true,
    versions: { select: VERSION_SELECT },
    audiences: { select: { type: true, targetId: true } },
  } satisfies Prisma.KnowledgeArticleSelect;

  async manageList(user: AuthenticatedUser, q: ListManageArticlesDto) {
    const rows = await this.prisma.knowledgeArticle.findMany({
      where: {
        tenantId: user.tenantId,
        ...(q.status ? { status: q.status } : {}),
      },
      select: this.MANAGE_SELECT,
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    return {
      items: await Promise.all(
        rows.map((r) => this.shapeManage(user.tenantId, r as never, false)),
      ),
    };
  }

  async manageGet(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.knowledgeArticle.findFirst({
      where: { id, tenantId: user.tenantId },
      select: {
        ...this.MANAGE_SELECT,
        links: { select: { id: true, targetType: true, targetId: true } },
      },
    });
    if (!row) throw this.notFound();
    const base = await this.shapeManage(user.tenantId, row as never, true);
    return { ...base, links: await this.linkLabels(user.tenantId, row.links) };
  }

  private async linkLabels(
    tenantId: string,
    links: Array<{ id: string; targetType: string; targetId: string }>,
  ) {
    const ids = (t: string) =>
      links.filter((l) => l.targetType === t).map((l) => l.targetId);
    const [items, types] = await Promise.all([
      this.prisma.serviceCatalogItem.findMany({
        where: { tenantId, id: { in: ids('CATALOG_ITEM') } },
        select: { id: true, name: true },
      }),
      this.prisma.serviceRequestType.findMany({
        where: { tenantId, id: { in: ids('REQUEST_TYPE') } },
        select: { id: true, name: true },
      }),
    ]);
    const names = new Map<string, string>(
      [...items, ...types].map((r) => [r.id, r.name]),
    );
    return links.map((l) => ({
      id: l.id,
      targetType: l.targetType,
      targetId: l.targetId,
      label: names.get(l.targetId) ?? 'Removed target',
    }));
  }

  async audienceOptions(user: AuthenticatedUser) {
    const [departments, teams, roles, items, types] = await Promise.all([
      this.prisma.department.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.team.findMany({
        where: { tenantId: user.tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.role.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 200,
      }),
      this.prisma.serviceCatalogItem.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.serviceRequestType.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
    ]);
    return {
      departments,
      teams,
      roles,
      catalogItems: items,
      requestTypes: types,
    };
  }

  /* ----------------------------- writing ----------------------------- */

  async create(user: AuthenticatedUser, dto: CreateArticleDto) {
    const audiences = normalizeAudiences(dto.audiences);
    await this.checkTargets(user.tenantId, audiences);
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.knowledgeArticle.create({
        data: {
          tenantId: user.tenantId,
          category: dto.category ? cleanText(dto.category) : null,
          createdById: user.userId,
          audiences: {
            create: audiences.map((a) => ({ tenantId: user.tenantId, ...a })),
          },
          versions: {
            create: {
              tenantId: user.tenantId,
              versionNo: 1,
              title: cleanText(dto.title),
              summary: dto.summary ? cleanText(dto.summary) : null,
              body: cleanText(dto.body),
              createdById: user.userId,
            },
          },
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CREATED,
          entityType: 'KnowledgeArticle',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: { title: dto.title, audiences, version: 1 },
        },
        tx,
      );
      return row.id;
    });
    return this.manageGet(user, id);
  }

  /**
   * An edit. Text changes land on the single open DRAFT version, creating one (the next number, seeded
   * from the version readers see) when there is none. Category and audience apply to the article at once.
   * A published version is never rewritten.
   */
  async update(user: AuthenticatedUser, id: string, dto: UpdateArticleDto) {
    const existing = await this.prisma.knowledgeArticle.findFirst({
      where: { id, tenantId: user.tenantId },
      select: this.MANAGE_SELECT,
    });
    if (!existing) throw this.notFound();
    if (existing.status === 'ARCHIVED') {
      throw this.conflict('An archived article cannot be changed.');
    }
    const audiences = dto.audiences ? normalizeAudiences(dto.audiences) : null;
    if (audiences) await this.checkTargets(user.tenantId, audiences);
    const textChanged =
      dto.title !== undefined ||
      dto.summary !== undefined ||
      dto.body !== undefined;
    const draft = existing.versions.find((v) => v.state === 'DRAFT') ?? null;
    const base =
      draft ??
      existing.versions.find(
        (v) => v.versionNo === existing.publishedVersion,
      ) ??
      existing.versions[0];
    await this.prisma.$transaction(async (tx) => {
      if (audiences) {
        await tx.knowledgeArticleAudience.deleteMany({
          where: { tenantId: user.tenantId, articleId: id },
        });
        await tx.knowledgeArticleAudience.createMany({
          data: audiences.map((a) => ({
            tenantId: user.tenantId,
            articleId: id,
            ...a,
          })),
        });
      }
      const next = {
        title: dto.title !== undefined ? cleanText(dto.title) : base.title,
        summary:
          dto.summary !== undefined
            ? cleanText(dto.summary) || null
            : base.summary,
        body: dto.body !== undefined ? cleanText(dto.body) : base.body,
      };
      let savedVersion: number | null = null;
      if (textChanged) {
        if (draft) {
          const done = await tx.knowledgeArticleVersion.updateMany({
            where: { id: draft.id, tenantId: user.tenantId, state: 'DRAFT' },
            data: next,
          });
          if (done.count !== 1) {
            throw this.conflict('The draft was published while you edited it.');
          }
          savedVersion = draft.versionNo;
        } else {
          const bumped = await tx.knowledgeArticle.updateMany({
            where: {
              id,
              tenantId: user.tenantId,
              latestVersion: existing.latestVersion,
            },
            data: { latestVersion: { increment: 1 } },
          });
          if (bumped.count !== 1) {
            throw this.conflict('Someone else started a draft; reload it.');
          }
          savedVersion = existing.latestVersion + 1;
          await tx.knowledgeArticleVersion.create({
            data: {
              tenantId: user.tenantId,
              articleId: id,
              versionNo: savedVersion,
              createdById: user.userId,
              ...next,
            },
          });
        }
      }
      await tx.knowledgeArticle.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          ...(dto.category !== undefined
            ? { category: cleanText(dto.category) || null }
            : {}),
          updatedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: textChanged ? AUDIT.DRAFT_SAVED : AUDIT.UPDATED,
          entityType: 'KnowledgeArticle',
          entityId: id,
          beforeSnapshot: {
            title: base.title,
            category: existing.category,
            audiences: existing.audiences,
          },
          afterSnapshot: {
            title: next.title,
            category:
              dto.category !== undefined
                ? cleanText(dto.category) || null
                : existing.category,
            audiences: audiences ?? existing.audiences,
            draftVersion: savedVersion,
          },
        },
        tx,
      );
    });
    return this.manageGet(user, id);
  }

  /** Publish the open draft as the new immutable version readers see. */
  async publish(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.knowledgeArticle.findFirst({
      where: { id, tenantId: user.tenantId },
      select: {
        id: true,
        status: true,
        publishedVersion: true,
        versions: {
          where: { state: 'DRAFT' },
          select: { id: true, versionNo: true },
        },
      },
    });
    if (!existing) throw this.notFound();
    if (existing.status === 'ARCHIVED') {
      throw this.conflict('An archived article cannot be published.');
    }
    const draft = existing.versions[0];
    if (!draft) throw this.conflict('There is no draft to publish.');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const froze = await tx.knowledgeArticleVersion.updateMany({
        where: { id: draft.id, tenantId: user.tenantId, state: 'DRAFT' },
        data: {
          state: 'PUBLISHED',
          publishedAt: now,
          publishedById: user.userId,
        },
      });
      if (froze.count !== 1) {
        throw this.conflict('There is no draft to publish.');
      }
      await tx.knowledgeArticleVersion.updateMany({
        where: {
          tenantId: user.tenantId,
          articleId: id,
          state: 'PUBLISHED',
          id: { not: draft.id },
        },
        data: { state: 'SUPERSEDED' },
      });
      await tx.knowledgeArticle.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          status: 'PUBLISHED',
          publishedVersion: draft.versionNo,
          updatedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PUBLISHED,
          entityType: 'KnowledgeArticle',
          entityId: id,
          beforeSnapshot: {
            status: existing.status,
            publishedVersion: existing.publishedVersion,
          },
          afterSnapshot: {
            status: 'PUBLISHED',
            publishedVersion: draft.versionNo,
          },
        },
        tx,
      );
    });
    return this.manageGet(user, id);
  }

  async archive(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.knowledgeArticle.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true, status: true },
    });
    if (!existing) throw this.notFound();
    if (existing.status === 'ARCHIVED') {
      throw this.conflict('This article is already archived.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeArticle.updateMany({
        where: { id, tenantId: user.tenantId },
        data: { status: 'ARCHIVED', updatedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ARCHIVED,
          entityType: 'KnowledgeArticle',
          entityId: id,
          beforeSnapshot: { status: existing.status },
          afterSnapshot: { status: 'ARCHIVED' },
        },
        tx,
      );
    });
    return this.manageGet(user, id);
  }

  async link(user: AuthenticatedUser, id: string, dto: CreateLinkDto) {
    const article = await this.prisma.knowledgeArticle.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!article) throw this.notFound();
    const target =
      dto.targetType === 'CATALOG_ITEM'
        ? await this.prisma.serviceCatalogItem.findFirst({
            where: { id: dto.targetId, tenantId: user.tenantId },
            select: { id: true },
          })
        : await this.prisma.serviceRequestType.findFirst({
            where: { id: dto.targetId, tenantId: user.tenantId },
            select: { id: true },
          });
    if (!target) {
      throw new BadRequestException({
        code: 'KNOWLEDGE_LINK_TARGET_INVALID',
        message: 'That catalogue item or request type does not exist.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const made = await tx.knowledgeArticleLink.createMany({
        data: [
          {
            tenantId: user.tenantId,
            articleId: id,
            targetType: dto.targetType,
            targetId: dto.targetId,
            createdById: user.userId,
          },
        ],
        skipDuplicates: true,
      });
      if (made.count === 1) {
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.LINKED,
            entityType: 'KnowledgeArticle',
            entityId: id,
            beforeSnapshot: null,
            afterSnapshot: {
              targetType: dto.targetType,
              targetId: dto.targetId,
            },
          },
          tx,
        );
      }
    });
    return this.manageGet(user, id);
  }

  async unlink(user: AuthenticatedUser, id: string, linkId: string) {
    const link = await this.prisma.knowledgeArticleLink.findFirst({
      where: { id: linkId, articleId: id, tenantId: user.tenantId },
      select: { id: true, targetType: true, targetId: true },
    });
    if (!link) throw this.notFound();
    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeArticleLink.deleteMany({
        where: { id: linkId, tenantId: user.tenantId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UNLINKED,
          entityType: 'KnowledgeArticle',
          entityId: id,
          beforeSnapshot: {
            targetType: link.targetType,
            targetId: link.targetId,
          },
          afterSnapshot: null,
        },
        tx,
      );
    });
    return this.manageGet(user, id);
  }
}
