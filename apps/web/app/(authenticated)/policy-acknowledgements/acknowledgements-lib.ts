/*
 * WP-13.S3. Policy acknowledgements on the client. The API decides who a request reaches, who may launch
 * one and what an acknowledgement records; this holds the shapes, labels and the checks that give a
 * person a reason before the request is sent. An acknowledgement is an internal record that a named
 * person accepted a named policy version, not a legally qualified electronic signature, and the
 * statement wording is a placeholder awaiting legal review.
 */
export type CampaignStatus = "ACTIVE" | "CLOSED" | "SUPERSEDED";

export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  ACTIVE: "Open",
  CLOSED: "Closed",
  SUPERSEDED: "Replaced by a newer version",
};

export type MineItem = {
  id: string;
  title: string;
  summary: string;
  policyName: string;
  policyVersion: number;
  status: CampaignStatus;
  dueOn: string | null;
  acknowledgedAt: string | null;
  overdue: boolean;
};

export type MineDetail = {
  id: string;
  title: string;
  summary: string;
  policyName: string;
  policyVersion: number;
  status: CampaignStatus;
  dueOn: string | null;
  policyData: { policyType?: string; description?: string | null; effectiveFrom?: string; effectiveTo?: string | null };
  contentHash: string;
  statement: string;
  statementIsPlaceholder: boolean;
  overdue: boolean;
  acknowledgement: { acknowledgedAt: string; method: "TYPED" | "DRAWN"; signerName: string; policyVersion: number; contentHash: string } | null;
};

export type AudienceRow = { type: "ALL" | "DEPARTMENT" | "TEAM" | "ROLE"; targetId: string | null; label: string };

export type CampaignItem = {
  id: string;
  title: string;
  policyName: string;
  policyVersion: number;
  status: CampaignStatus;
  dueOn: string | null;
  launchedAt: string;
  audiences: AudienceRow[];
  audienceSize: number;
  acknowledgedCount: number;
  overdue: boolean;
};

export type CampaignDetail = CampaignItem & {
  reminderCount: number;
  lastRemindedAt: string | null;
  newerVersionAvailable: boolean;
  rows: Array<{ name: string; acknowledgedAt: string | null; method: "TYPED" | "DRAWN" | null; overdue: boolean }>;
};

export type AudienceOptions = {
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
  roles: Array<{ id: string; name: string }>;
};

export type CampaignForm = {
  title: string;
  policyId: string;
  summary: string;
  dueOn: string;
  everyone: boolean;
  departmentIds: string[];
  teamIds: string[];
  roleIds: string[];
};

export const EMPTY_CAMPAIGN_FORM: CampaignForm = {
  title: "",
  policyId: "",
  summary: "",
  dueOn: "",
  everyone: true,
  departmentIds: [],
  teamIds: [],
  roleIds: [],
};

export type PayloadResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; message: string };

export function buildCampaignPayload(form: CampaignForm): PayloadResult {
  if (form.title.trim().length < 2) return { ok: false, message: "Give the request a title." };
  if (!form.policyId) return { ok: false, message: "Choose the policy." };
  if (!form.summary.trim()) return { ok: false, message: "Write what people are agreeing to read." };
  const audiences: Array<{ type: string; targetId?: string }> = form.everyone
    ? [{ type: "ALL" }]
    : [
        ...form.departmentIds.map((id) => ({ type: "DEPARTMENT", targetId: id })),
        ...form.teamIds.map((id) => ({ type: "TEAM", targetId: id })),
        ...form.roleIds.map((id) => ({ type: "ROLE", targetId: id })),
      ];
  if (audiences.length === 0) return { ok: false, message: "Choose who this reaches." };
  return {
    ok: true,
    payload: {
      title: form.title.trim(),
      policyId: form.policyId,
      summary: form.summary.trim(),
      audiences,
      ...(form.dueOn ? { dueOn: form.dueOn } : {}),
    },
  };
}

export type SignatureForm = {
  method: "TYPED" | "DRAWN";
  signerName: string;
  signatureImage: string | null;
  accepted: boolean;
};

export const EMPTY_SIGNATURE: SignatureForm = { method: "TYPED", signerName: "", signatureImage: null, accepted: false };

export function buildAcknowledgePayload(form: SignatureForm): PayloadResult {
  if (form.signerName.trim().length < 2) return { ok: false, message: "Type your full name." };
  if (form.method === "DRAWN" && !form.signatureImage) return { ok: false, message: "Draw your signature in the box." };
  if (!form.accepted) return { ok: false, message: "Accept the statement to continue." };
  return {
    ok: true,
    payload: {
      method: form.method,
      signerName: form.signerName.trim(),
      statementAccepted: true,
      ...(form.method === "DRAWN" ? { signatureImage: form.signatureImage } : {}),
    },
  };
}
