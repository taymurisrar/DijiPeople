import { buildWorkloadQuery } from "./project-work";

/*
 * DP-MASTER WP-15.S1. Labor rates and project cost on the client. The API decides who
 * may see any of it; this holds the types, the form validation that mirrors the API's
 * rules (the API stays the authority), and the formatting. Money arrives as decimal
 * strings and is shown as received: nothing is re-added or re-rounded here.
 */

export const RATE_KINDS = ["COST", "BILLABLE"] as const;
export type RateKind = (typeof RATE_KINDS)[number];

export const RATE_KIND_LABELS: Record<RateKind, string> = {
  COST: "Internal cost",
  BILLABLE: "Billable",
};

export type LaborRate = {
  id: string;
  employeeId: string;
  employeeName: string;
  kind: RateKind;
  amount: string;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
};

export type LaborRateList = { rates: LaborRate[] };
export type LaborRateChange = { rate: LaborRate; endedRate: LaborRate | null };

export type CurrencyTotal = { currency: string; amount: string; minutes: number };
export type MarginLine = {
  currency: string;
  cost: string | null;
  billableValue: string | null;
  margin: string | null;
};

export type MoneyBudget =
  | {
      available: true;
      currency: string;
      budget: string;
      cost: string;
      remaining: string;
      burnPercent: number;
      status: "WITHIN" | "AT_RISK" | "EXCEEDED";
      costIsFloor: boolean;
    }
  | { available: false; reason: string };

export type ProjectLaborCost = {
  projectId: string;
  projectName: string;
  period: { from: string; to: string };
  people: number;
  recognisedMinutes: number;
  cost: { unratedMinutes: number; byCurrency: CurrencyTotal[] };
  billable: {
    basis: string;
    minutes: number;
    unratedMinutes: number;
    byCurrency: CurrencyTotal[];
  };
  margin: MarginLine[];
  budget: { cost: MoneyBudget; billableValue: MoneyBudget };
  truncated: boolean;
};

export const MAX_RATE_PER_HOUR = 1_000_000;

export type RateForm = {
  employeeId: string;
  kind: RateKind;
  amount: string;
  currency: string;
  effectiveFrom: string;
};

export type Built<T> = { ok: true; payload: T } | { ok: false; message: string };

export function buildCreateRatePayload(
  form: RateForm,
): Built<{
  employeeId: string;
  kind: RateKind;
  amount: number;
  currency: string;
  effectiveFrom: string;
}> {
  if (!form.employeeId) return { ok: false, message: "Choose a person." };
  const amount = Number(form.amount);
  if (!form.amount.trim() || !Number.isFinite(amount) || amount <= 0) {
    return { ok: false, message: "The rate must be greater than zero." };
  }
  if (amount > MAX_RATE_PER_HOUR) {
    return { ok: false, message: "The rate is too large." };
  }
  if (!/^\d+(\.\d{1,4})?$/.test(form.amount.trim())) {
    return { ok: false, message: "Use at most four decimal places." };
  }
  const currency = form.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    return { ok: false, message: "Use a three-letter currency code." };
  }
  if (!form.effectiveFrom) {
    return { ok: false, message: "Choose the date the rate takes effect." };
  }
  return {
    ok: true,
    payload: {
      employeeId: form.employeeId,
      kind: form.kind,
      amount,
      currency,
      effectiveFrom: form.effectiveFrom,
    },
  };
}

export function buildCostQuery(input: { from: string; to: string }): string {
  const params = new URLSearchParams(buildWorkloadQuery(input));
  params.delete("projectId");
  return params.toString();
}

export function validateCostPeriod(input: {
  from: string;
  to: string;
}): string | null {
  if (!input.from || !input.to) return "Choose both dates for the period.";
  if (input.to < input.from) return "The period must end on or after it starts.";
  const days =
    (Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) /
      86_400_000 +
    1;
  if (days > 366) return "A period covers at most a year.";
  return null;
}

/** A decimal string with its currency, e.g. "84.00 USD". Null is stated, not zeroed. */
export function moneyLabel(
  amount: string | null | undefined,
  currency: string,
): string {
  return amount === null || amount === undefined
    ? "Unavailable"
    : `${amount} ${currency}`;
}

export function rateWindowLabel(rate: Pick<LaborRate, "effectiveFrom" | "effectiveTo">) {
  return rate.effectiveTo
    ? `${rate.effectiveFrom} to ${rate.effectiveTo}`
    : `From ${rate.effectiveFrom}`;
}
