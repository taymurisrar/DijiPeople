import {
  exceedsDepth,
  kindAllowedUnder,
  MAX_DISCUSSION_DEPTH,
  orderThread,
  replyDepth,
} from './work-discussion-thread';

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n));
const msg = (id: string, parentId: string | null, n: number) => ({
  id,
  parentId,
  createdAt: at(n),
});

describe('work discussion thread rules', () => {
  it('numbers depth from 1 and bounds it', () => {
    expect(replyDepth(null)).toBe(1);
    expect(replyDepth(3)).toBe(4);
    expect(exceedsDepth(MAX_DISCUSSION_DEPTH)).toBe(false);
    expect(exceedsDepth(MAX_DISCUSSION_DEPTH + 1)).toBe(true);
  });

  it('allows an ANSWER only under a QUESTION', () => {
    expect(kindAllowedUnder('ANSWER', 'QUESTION')).toBe(true);
    expect(kindAllowedUnder('ANSWER', 'COMMENT')).toBe(false);
    expect(kindAllowedUnder('ANSWER', 'ANSWER')).toBe(false);
    expect(kindAllowedUnder('ANSWER', null)).toBe(false);
    expect(kindAllowedUnder('QUESTION', 'ANSWER')).toBe(true);
    expect(kindAllowedUnder('COMMENT', null)).toBe(true);
  });

  it('orders replies directly under their parent, oldest first', () => {
    const ordered = orderThread([
      msg('b-reply', 'b', 5),
      msg('a', null, 1),
      msg('a-reply-2', 'a', 4),
      msg('b', null, 2),
      msg('a-reply-1', 'a', 3),
      msg('a-reply-1-1', 'a-reply-1', 6),
    ]);
    expect(ordered.map((m) => `${m.id}:${m.depth}`)).toEqual([
      'a:1',
      'a-reply-1:2',
      'a-reply-1-1:3',
      'a-reply-2:2',
      'b:1',
      'b-reply:2',
    ]);
  });

  it('never drops a message whose parent is missing', () => {
    const ordered = orderThread([
      msg('orphan', 'gone', 1),
      msg('root', null, 2),
    ]);
    expect(ordered.map((m) => m.id)).toEqual(['orphan', 'root']);
  });

  it('breaks time ties by id so the order is stable', () => {
    const ordered = orderThread([msg('z', null, 1), msg('m', null, 1)]);
    expect(ordered.map((m) => m.id)).toEqual(['m', 'z']);
  });
});
