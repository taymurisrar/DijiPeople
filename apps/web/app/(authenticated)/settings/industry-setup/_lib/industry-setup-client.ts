import { messageFromErrorBody } from "../../work-profiles/_lib/work-profile-form";

export type CatalogProfile = {
  key: string;
  name: string;
  description: string;
  workTypeCount: number;
};

export type CatalogIndustry = {
  key: string;
  label: string;
  featureKeys: string[];
  profiles: CatalogProfile[];
};

export type CatalogFeature = {
  key: string;
  label: string;
  isEnabled: boolean;
  isIncludedInPlan: boolean;
  manageable: boolean;
};

export type IndustryCatalog = {
  industries: CatalogIndustry[];
  features: CatalogFeature[];
  currentIndustry: string | null;
  canManageWorkProfiles: boolean;
};

export type Selection = {
  industry: string;
  profileKeys: string[];
  enableFeatureKeys: string[];
  disableFeatureKeys: string[];
  overwriteIndustry: boolean;
};

export type FeatureAction =
  | "enable"
  | "disable"
  | "unchanged"
  | "not-entitled"
  | "not-manageable";

export type ProfileAction =
  | "create"
  | "unchanged"
  | "customised-kept"
  | "conflict"
  | "skipped";

export type SetupDiff = {
  industry: {
    key: string;
    label: string;
    current: string | null;
    action: "set" | "replace" | "unchanged" | "kept";
  };
  features: Array<{
    key: string;
    label: string;
    requested: "enable" | "disable";
    current: boolean;
    action: FeatureAction;
  }>;
  profileSection: "ready" | "work-management-unavailable" | "permission-missing";
  units: Array<{ key: string; name: string; action: "create" | "unchanged" }>;
  profiles: Array<{
    key: string;
    name: string;
    action: ProfileAction;
    reasons: string[];
  }>;
  changeCount: number;
  fingerprint: string;
};

/** The modules a selection starts from: what is on now, plus the industry's suggestions the plan includes. */
export function initialModuleChoice(
  catalog: IndustryCatalog,
  industry: CatalogIndustry,
): Set<string> {
  const chosen = new Set<string>();
  for (const feature of catalog.features) {
    if (feature.manageable && feature.isEnabled) chosen.add(feature.key);
  }
  for (const key of industry.featureKeys) {
    const feature = catalog.features.find((item) => item.key === key);
    if (feature?.manageable && feature.isIncludedInPlan) chosen.add(key);
  }
  return chosen;
}

/** Turns the ticked modules into the API's enable/disable lists. */
export function toSelection(input: {
  catalog: IndustryCatalog;
  industry: string;
  profileKeys: Iterable<string>;
  chosenModules: ReadonlySet<string>;
  overwriteIndustry: boolean;
}): Selection {
  const enable: string[] = [];
  const disable: string[] = [];
  for (const feature of input.catalog.features) {
    if (!feature.manageable) continue;
    const wanted = input.chosenModules.has(feature.key);
    if (wanted && !feature.isEnabled && feature.isIncludedInPlan) {
      enable.push(feature.key);
    } else if (!wanted && feature.isEnabled) {
      disable.push(feature.key);
    }
  }
  return {
    industry: input.industry,
    profileKeys: [...input.profileKeys].sort(),
    enableFeatureKeys: enable.sort(),
    disableFeatureKeys: disable.sort(),
    overwriteIndustry: input.overwriteIndustry,
  };
}

export const ACTION_LABEL = {
  enable: "Turn on",
  disable: "Turn off",
  unchanged: "No change",
  "not-entitled": "Not in your plan",
  "not-manageable": "Not available",
  create: "Create",
  "customised-kept": "Kept as edited",
  conflict: "Conflict",
  skipped: "Skipped",
  set: "Set",
  replace: "Replace",
  kept: "Kept",
} as const;

export const ACTION_TONE: Record<
  keyof typeof ACTION_LABEL,
  "good" | "info" | "muted" | "warning" | "danger"
> = {
  enable: "good",
  disable: "info",
  unchanged: "muted",
  "not-entitled": "warning",
  "not-manageable": "warning",
  create: "good",
  "customised-kept": "info",
  conflict: "danger",
  skipped: "warning",
  set: "good",
  replace: "info",
  kept: "info",
};

export async function industryRequest<T>(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`/api/industry-wizard${path}`, {
    method: init.method ?? "GET",
    cache: "no-store",
    headers:
      init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      messageFromErrorBody(
        body,
        response.status === 403
          ? "You do not have permission to do that."
          : "The request failed. Try again.",
      ),
    );
  }
  return body as T;
}
