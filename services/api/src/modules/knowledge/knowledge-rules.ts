import type { Prisma } from '@prisma/client';
import {
  audienceClauses,
  type AnnouncementCaller,
} from '../announcements/announcement-rules';

/*
 * DP-MASTER WP-13.S7. The decisions that keep a knowledge article private to its audience and its text
 * inert, kept as pure functions so every read path (search, fetch, linked articles) shares one rule.
 * An article is reachable by a person only when it is PUBLISHED, has a published version, and is
 * addressed to them (everyone, their department, one of their teams, or one of their roles). Nothing
 * else opens it: an id the caller is not addressed by is simply not found, and a search never matches
 * text from an article the caller could not open.
 */
export const KNOWLEDGE_MANAGE_KEY = 'knowledge.manage';

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 80;

export function visibleArticleWhere(
  tenantId: string,
  caller: AnnouncementCaller,
): Prisma.KnowledgeArticleWhereInput {
  return {
    tenantId,
    status: 'PUBLISHED',
    publishedVersion: { not: null },
    audiences: { some: { OR: audienceClauses(caller) } },
  };
}

/**
 * Article text is plain text. It is stored as typed (minus characters PostgreSQL or a terminal would
 * choke on) and every screen renders it as text, never as markup, so an angle bracket is just a
 * character and cannot become HTML anywhere.
 */
export function cleanText(value: string): string {
  return (
    value
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex -- stripping control characters is the point.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .trim()
  );
}

/** The search term, or null when it is too short to mean anything. */
export function searchTerm(raw: string | undefined): string | null {
  const term = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (term.length < SEARCH_MIN) return null;
  return term.slice(0, SEARCH_MAX);
}

/** A short excerpt of the body around the first match, so results explain themselves. */
export function excerpt(body: string, term: string | null, size = 160): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  if (!term) return flat.slice(0, size);
  const at = flat.toLowerCase().indexOf(term.toLowerCase());
  if (at < 0) return flat.slice(0, size);
  const start = Math.max(0, at - Math.floor(size / 4));
  return (
    (start > 0 ? '...' : '') +
    flat.slice(start, start + size) +
    (start + size < flat.length ? '...' : '')
  );
}
