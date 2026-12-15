/*
 * DP-MASTER WP-28.S4. The pure rules of a discussion thread on a decision or a
 * meeting: how deep replies may nest, which kind may sit under which, and the
 * order a thread is read in. Kept free of Prisma so the rules are testable alone.
 */

export type DiscussionKindName = 'COMMENT' | 'QUESTION' | 'ANSWER';

/** A root message is depth 1; a reply to it is depth 2. */
export const MAX_DISCUSSION_DEPTH = 6;

export type ThreadNode = {
  id: string;
  parentId: string | null;
  createdAt: Date;
};

/** The depth a reply to a parent of `parentDepth` would have. */
export function replyDepth(parentDepth: number | null): number {
  return parentDepth === null ? 1 : parentDepth + 1;
}

export function exceedsDepth(depth: number): boolean {
  return depth > MAX_DISCUSSION_DEPTH;
}

/** An ANSWER is only ever a reply to a QUESTION. */
export function kindAllowedUnder(
  kind: DiscussionKindName,
  parentKind: DiscussionKindName | null,
): boolean {
  if (kind === 'ANSWER') return parentKind === 'QUESTION';
  return true;
}

/**
 * Thread order: each root in the order it was written, every reply directly under
 * its parent, siblings oldest first. A message whose parent is missing from the
 * set (should not happen; the parent link is Restrict) is treated as a root so it
 * is never silently dropped.
 */
export function orderThread<T extends ThreadNode>(
  messages: T[],
): Array<T & { depth: number }> {
  const ids = new Set(messages.map((m) => m.id));
  const byParent = new Map<string | null, T[]>();
  for (const message of messages) {
    const key =
      message.parentId && ids.has(message.parentId) ? message.parentId : null;
    const bucket = byParent.get(key);
    if (bucket) bucket.push(message);
    else byParent.set(key, [message]);
  }
  const compare = (a: T, b: T) =>
    a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
  const out: Array<T & { depth: number }> = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const child of (byParent.get(parent) ?? []).sort(compare)) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      out.push({ ...child, depth });
      walk(child.id, depth + 1);
    }
  };
  walk(null, 1);
  return out;
}
