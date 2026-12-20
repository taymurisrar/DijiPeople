import type { Built } from "./labor-cost";
import type { HoursBudget, Unavailable } from "./work-planning";

/*
 * ITEM-0258. Retainer setup on the client. The API decides who may write and who may see
 * the commercial fields (value, currency, contract reference); this holds the shapes,
 * the form validation that mirrors the API's rules, and the labels. A calendar date is
 * shown in the tenant's date format but never moved across a time zone.
 */

export const RETAINER_PERIODS = [
  "MONTHLY",
  "QUARTERLY",
  "ANNUAL",
  "EVERY_N_MONTHS",
] as const;
export type RetainerPeriod = (typeof RETAINER_PERIODS)[number];

export const RETAINER_PERIOD_LABELS: Record<RetainerPeriod, string> = {
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  ANNUAL: "Annual",
  EVERY_N_MONTHS: "Every N months",
};

export const RETAINER_CARRY_OVERS = ["NONE", "UNUSED_HOURS_ONE_PERIOD"] as const;
export type RetainerCarryOver = (typeof RETAINER_CARRY_OVERS)[number];

export const RETAINER_CARRY_OVER_LABELS: Record<RetainerCarryOver, string> = {
  NONE: "None",
  UNUSED_HOURS_ONE_PERIOD: "Unused hours, one period",
};

export type Retainer = {
  id: string;
  projectId: string;
  period: RetainerPeriod;
  intervalMonths: number;
  anchorDate: string;
  allocatedHours: number | null;
  carryOver: RetainerCarryOver;
  effectiveFrom: string;
  effectiveTo: string | null;
  /** Present only for a caller who may see the commercial fields. */
  allocatedValue?: string | null;
  currency?: string | null;
  contractReference?: string | null;
};

export type RetainerList = { retainers: Retainer[] };

export type RetainerConsumption =
  | {
      projectId: string;
      projectName: string;
      zone: string;
      retainer: Unavailable<"UNAVAILABLE_NO_RETAINER">;
    }
  | {
      projectId: string;
      projectName: string;
      zone: string;
      retainer: {
        available: true;
        period: {
          startsOn: string;
          endsBefore: string;
          lengthHours: number;
        };
        balance:
          | {
              available: true;
              allocatedMinutes: number;
              carriedOverMinutes: number;
              consumedMinutes: number;
              remainingMinutes: number;
              hours: HoursBudget;
            }
          | Unavailable;
      };
      truncated: boolean;
    };

export const MAX_RETAINER_HOURS = 100_000;
export const MAX_CONTRACT_REFERENCE = 120;
export const MAX_RETAINER_VALUE = 1_000_000 * 100_000;

export type RetainerForm = {
  period: RetainerPeriod;
  intervalMonths: string;
  anchorDate: string;
  allocatedHours: string;
  allocatedValue: string;
  currency: string;
  contractReference: string;
  carryOver: RetainerCarryOver;
  effectiveFrom: string;
  effectiveTo: string;
  /** Whether the caller may enter the commercial fields at all. */
  commercial: boolean;
};

export type RetainerCreatePayload = {
  period: RetainerPeriod;
  intervalMonths?: number;
  anchorDate: string;
  allocatedHours?: number;
  allocatedValue?: number;
  currency?: string;
  contractReference?: string;
  carryOver: RetainerCarryOver;
  effectiveFrom: string;
  effectiveTo?: string;
};

const twoDecimals = (text: string) => /^\d+(\.\d{1,2})?$/.test(text.trim());

export function buildCreateRetainerPayload(
  form: RetainerForm,
): Built<RetainerCreatePayload> {
  let intervalMonths: number | undefined;
  if (form.period === "EVERY_N_MONTHS") {
    intervalMonths = Number(form.intervalMonths);
    if (
      !Number.isInteger(intervalMonths) ||
      intervalMonths < 1 ||
      intervalMonths > 12
    ) {
      return { ok: false, message: "Use an interval of 1 to 12 months." };
    }
  }
  if (!form.anchorDate) {
    return { ok: false, message: "Choose the date the first period begins." };
  }
  if (!form.effectiveFrom) {
    return { ok: false, message: "Choose the date the retainer takes effect." };
  }
  if (form.effectiveTo && form.effectiveTo < form.effectiveFrom) {
    return { ok: false, message: "The end date is before the start date." };
  }
  const hasHours = form.allocatedHours.trim() !== "";
  const hasValue = form.commercial && form.allocatedValue.trim() !== "";
  if (!hasHours && !hasValue) {
    return { ok: false, message: "Give the hours, the value, or both." };
  }
  const payload: RetainerCreatePayload = {
    period: form.period,
    anchorDate: form.anchorDate,
    carryOver: form.carryOver,
    effectiveFrom: form.effectiveFrom,
  };
  if (intervalMonths !== undefined) payload.intervalMonths = intervalMonths;
  if (form.effectiveTo) payload.effectiveTo = form.effectiveTo;
  if (hasHours) {
    const hours = Number(form.allocatedHours);
    if (!twoDecimals(form.allocatedHours) || hours < 0.01 || hours > MAX_RETAINER_HOURS) {
      return {
        ok: false,
        message: "Hours must be between 0.01 and 100,000, with at most two decimals.",
      };
    }
    payload.allocatedHours = hours;
  }
  if (form.commercial) {
    const reference = form.contractReference.trim();
    if (reference.length > MAX_CONTRACT_REFERENCE) {
      return { ok: false, message: "The contract reference is too long." };
    }
    if (reference) payload.contractReference = reference;
    const currency = form.currency.trim().toUpperCase();
    if (hasValue) {
      const value = Number(form.allocatedValue);
      if (!twoDecimals(form.allocatedValue) || value < 0.01 || value > MAX_RETAINER_VALUE) {
        return {
          ok: false,
          message: "The value must be greater than zero, with at most two decimals.",
        };
      }
      if (!/^[A-Z]{3}$/.test(currency)) {
        return { ok: false, message: "Use a three-letter currency code." };
      }
      payload.allocatedValue = value;
      payload.currency = currency;
    } else if (currency && form.currency.trim() !== "") {
      return { ok: false, message: "A currency goes with a value." };
    }
  }
  return { ok: true, payload };
}

export type RetainerEditForm = {
  allocatedHours: string;
  allocatedValue: string;
  currency: string;
  contractReference: string;
  carryOver: RetainerCarryOver;
  effectiveTo: string;
  commercial: boolean;
  /** The row being edited, so only a changed field is sent. */
  original: Retainer;
};

export function buildUpdateRetainerPayload(
  form: RetainerEditForm,
): Built<Record<string, unknown>> {
  const payload: Record<string, unknown> = {};
  const was = form.original;
  if (form.allocatedHours.trim() !== "") {
    const hours = Number(form.allocatedHours);
    if (!twoDecimals(form.allocatedHours) || hours < 0.01 || hours > MAX_RETAINER_HOURS) {
      return {
        ok: false,
        message: "Hours must be between 0.01 and 100,000, with at most two decimals.",
      };
    }
    if (hours !== was.allocatedHours) payload.allocatedHours = hours;
  }
  if (form.carryOver !== was.carryOver) payload.carryOver = form.carryOver;
  if (form.effectiveTo) {
    if (form.effectiveTo < was.effectiveFrom) {
      return { ok: false, message: "The end date is before the start date." };
    }
    if (form.effectiveTo !== was.effectiveTo) payload.effectiveTo = form.effectiveTo;
  }
  if (form.commercial) {
    const reference = form.contractReference.trim();
    if (reference.length > MAX_CONTRACT_REFERENCE) {
      return { ok: false, message: "The contract reference is too long." };
    }
    if (reference !== (was.contractReference ?? "")) {
      payload.contractReference = reference;
    }
    const valueText = form.allocatedValue.trim();
    const currency = form.currency.trim().toUpperCase();
    const valueChanged = valueText !== "" && valueText !== (was.allocatedValue ?? "");
    const currencyChanged = currency !== "" && currency !== (was.currency ?? "");
    if (valueChanged || currencyChanged) {
      const value = Number(valueText || was.allocatedValue);
      if (!Number.isFinite(value) || value < 0.01 || value > MAX_RETAINER_VALUE) {
        return { ok: false, message: "The value must be greater than zero." };
      }
      if (!/^[A-Z]{3}$/.test(currency || (was.currency ?? ""))) {
        return { ok: false, message: "Use a three-letter currency code." };
      }
      payload.allocatedValue = value;
      payload.currency = currency || was.currency;
    }
  }
  if (Object.keys(payload).length === 0) {
    return { ok: false, message: "Nothing has changed." };
  }
  return { ok: true, payload };
}

export function retainerPeriodLabel(row: Pick<Retainer, "period" | "intervalMonths">) {
  return row.period === "EVERY_N_MONTHS"
    ? `Every ${row.intervalMonths} months`
    : RETAINER_PERIOD_LABELS[row.period];
}
