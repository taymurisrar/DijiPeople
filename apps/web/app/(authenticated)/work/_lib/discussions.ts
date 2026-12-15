/*
 * DP-MASTER WP-28.S4. The pure side of a decision's or meeting's discussion
 * thread: the shapes the API sends and the small rules the panel needs. Who may
 * do what is decided by the API; these only choose which controls to offer.
 */

export const MAX_DISCUSSION_BODY = 4000;

export type DiscussionKind = "COMMENT" | "QUESTION" | "ANSWER";

export const DISCUSSION_KIND_LABELS: Record<DiscussionKind, string> = {
  COMMENT: "Comment",
  QUESTION: "Question",
  ANSWER: "Answer",
};

export type DiscussionMessage = {
  id: string;
  decisionId: string | null;
  meetingId: string | null;
  parentId: string | null;
  kind: DiscussionKind;
  body: string;
  authorId: string;
  authorName: string;
  mine: boolean;
  depth: number;
  resolved: boolean;
  resolvedAt: string | null;
  edited: boolean;
  editedAt: string | null;
  createdAt: string;
};

export type DiscussionPage = {
  items: DiscussionMessage[];
  total: number;
  openQuestions: number;
  canManage: boolean;
};

export type DiscussionSubject =
  | { decisionId: string }
  | { meetingId: string };

export function subjectQuery(subject: DiscussionSubject): string {
  const params = new URLSearchParams();
  if ("decisionId" in subject) params.set("decisionId", subject.decisionId);
  else params.set("meetingId", subject.meetingId);
  params.set("take", "200");
  return params.toString();
}

/** What the composer may post: a reply to an answer cannot itself be an answer. */
export function kindsFor(
  parent: Pick<DiscussionMessage, "kind"> | null,
): DiscussionKind[] {
  if (!parent) return ["COMMENT", "QUESTION"];
  return parent.kind === "QUESTION"
    ? ["ANSWER", "COMMENT", "QUESTION"]
    : ["COMMENT", "QUESTION"];
}

export function validateBody(body: string): string | null {
  const text = body.trim();
  if (!text) return "Write something first.";
  if (text.length > MAX_DISCUSSION_BODY) {
    return `Keep it to ${MAX_DISCUSSION_BODY} characters.`;
  }
  return null;
}

export function buildCreatePayload(input: {
  subject: DiscussionSubject;
  kind: DiscussionKind;
  body: string;
  parentId?: string | null;
}) {
  return {
    ...input.subject,
    kind: input.kind,
    body: input.body.trim(),
    ...(input.parentId ? { parentId: input.parentId } : {}),
  };
}

export function canEditMessage(message: Pick<DiscussionMessage, "mine">) {
  return message.mine;
}

export function canResolveQuestion(
  message: Pick<DiscussionMessage, "kind" | "resolved" | "mine">,
  canManage: boolean,
) {
  return (
    message.kind === "QUESTION" &&
    !message.resolved &&
    (message.mine || canManage)
  );
}

export function canReopenQuestion(
  message: Pick<DiscussionMessage, "kind" | "resolved" | "mine">,
  canManage: boolean,
) {
  return (
    message.kind === "QUESTION" &&
    message.resolved &&
    (message.mine || canManage)
  );
}

/** An answer's author may close the question it answers while that is open. */
export function canResolveViaAnswer(
  answer: Pick<DiscussionMessage, "kind" | "mine" | "parentId">,
  parent: Pick<DiscussionMessage, "kind" | "resolved"> | undefined,
) {
  return (
    answer.kind === "ANSWER" &&
    answer.mine &&
    parent?.kind === "QUESTION" &&
    !parent.resolved
  );
}

/** The message's own accessible name, cut so a screen reader is not read a page. */
export function messageName(
  message: Pick<DiscussionMessage, "kind" | "authorName" | "body">,
): string {
  const text = message.body.replace(/\s+/g, " ").trim();
  const short = text.length > 40 ? `${text.slice(0, 40)}...` : text;
  return `${DISCUSSION_KIND_LABELS[message.kind]} by ${message.authorName}: ${short}`;
}
