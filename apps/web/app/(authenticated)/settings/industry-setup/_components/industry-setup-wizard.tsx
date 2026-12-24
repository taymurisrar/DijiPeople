"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/app/components/ui/button";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  ACTION_LABEL,
  ACTION_TONE,
  industryRequest,
  initialModuleChoice,
  toSelection,
  type IndustryCatalog,
  type SetupDiff,
} from "../_lib/industry-setup-client";

/**
 * Pick an industry, its work profiles and the modules to run, review exactly
 * what would change, then apply. Preview is mandatory: the apply carries the
 * fingerprint of the diff the user was shown, and a changed workspace refuses it.
 * Nothing here can change a plan or a price; modules outside the plan are shown
 * as such and are never switched on.
 */
export function IndustrySetupWizard({
  canApply,
  catalog,
}: {
  canApply: boolean;
  catalog: IndustryCatalog;
}) {
  const router = useRouter();
  const first = catalog.industries[0];
  const currentMatch = catalog.industries.find(
    (industry) =>
      industry.key === catalog.currentIndustry ||
      industry.label.toLowerCase() === (catalog.currentIndustry ?? "").toLowerCase(),
  );
  const [industryKey, setIndustryKey] = useState((currentMatch ?? first).key);
  const industry =
    catalog.industries.find((item) => item.key === industryKey) ?? first;
  const [profileKeys, setProfileKeys] = useState<Set<string>>(
    () => new Set(industry.profiles.map((profile) => profile.key)),
  );
  const [modules, setModules] = useState<Set<string>>(() =>
    initialModuleChoice(catalog, industry),
  );
  const [overwrite, setOverwrite] = useState(false);
  const [diff, setDiff] = useState<SetupDiff | null>(null);
  const [applied, setApplied] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selection = useMemo(
    () =>
      toSelection({
        catalog,
        industry: industryKey,
        profileKeys,
        chosenModules: modules,
        overwriteIndustry: overwrite,
      }),
    [catalog, industryKey, profileKeys, modules, overwrite],
  );

  const edited = () => {
    setDiff(null);
    setApplied(null);
    setError(null);
  };

  const chooseIndustry = (key: string) => {
    const next = catalog.industries.find((item) => item.key === key);
    if (!next) return;
    setIndustryKey(key);
    setProfileKeys(new Set(next.profiles.map((profile) => profile.key)));
    setModules(initialModuleChoice(catalog, next));
    edited();
  };

  const toggle = (
    set: Set<string>,
    update: (next: Set<string>) => void,
    key: string,
  ) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    update(next);
    edited();
  };

  const review = async () => {
    setBusy("preview");
    setError(null);
    setApplied(null);
    try {
      setDiff(
        await industryRequest<SetupDiff>("/preview", {
          method: "POST",
          body: selection,
        }),
      );
    } catch (e) {
      setDiff(null);
      setError(e instanceof Error ? e.message : "The preview failed.");
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    if (!diff) return;
    setBusy("apply");
    setError(null);
    try {
      const result = await industryRequest<{ applied: boolean; diff: SetupDiff }>(
        "/apply",
        { method: "POST", body: { ...selection, fingerprint: diff.fingerprint } },
      );
      setApplied(result.applied);
      setDiff(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The setup could not be applied.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid min-w-0 gap-6">
      <SectionCard title="Industry">
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="sr-only">Industry</legend>
          {catalog.industries.map((item) => (
            <label
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border border-border px-4 py-3 text-sm font-medium text-foreground"
              key={item.key}
            >
              <input
                checked={item.key === industryKey}
                name="industry"
                onChange={() => chooseIndustry(item.key)}
                type="radio"
                value={item.key}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
      </SectionCard>

      <SectionCard title="Work profiles">
        <fieldset className="grid gap-2">
          <legend className="sr-only">Work profiles</legend>
          {industry.profiles.map((profile) => (
            <label
              className="flex min-h-11 min-w-0 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-border px-4 py-3 text-sm text-foreground"
              key={profile.key}
            >
              <input
                checked={profileKeys.has(profile.key)}
                onChange={() => toggle(profileKeys, setProfileKeys, profile.key)}
                type="checkbox"
              />
              <span className="font-medium">{profile.name}</span>
              <span className="text-muted">{profile.workTypeCount} work types</span>
            </label>
          ))}
        </fieldset>
      </SectionCard>

      <SectionCard title="Modules">
        <fieldset className="grid min-w-0 gap-2 lg:grid-cols-2">
          <legend className="sr-only">Modules</legend>
          {catalog.features
            .filter((feature) => feature.manageable)
            .map((feature) => (
              <label
                className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-border px-4 py-3 text-sm text-foreground"
                key={feature.key}
              >
                <input
                  checked={modules.has(feature.key)}
                  disabled={!feature.isIncludedInPlan && !feature.isEnabled}
                  onChange={() => toggle(modules, setModules, feature.key)}
                  type="checkbox"
                />
                <span className="font-medium">{feature.label}</span>
                {!feature.isIncludedInPlan ? (
                  <StatusPill tone="warning">Not in your plan</StatusPill>
                ) : null}
              </label>
            ))}
        </fieldset>
      </SectionCard>

      {catalog.currentIndustry &&
      catalog.currentIndustry.toLowerCase() !== industry.key &&
      catalog.currentIndustry.toLowerCase() !== industry.label.toLowerCase() ? (
        <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-foreground">
          <input
            checked={overwrite}
            onChange={(event) => {
              setOverwrite(event.target.checked);
              edited();
            }}
            type="checkbox"
          />
          Replace the industry currently set ({catalog.currentIndustry})
        </label>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          loading={busy === "preview"}
          onClick={() => void review()}
          variant="secondary"
        >
          Review changes
        </Button>
      </div>

      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {applied !== null ? (
        <p className="text-sm font-medium text-foreground" role="status">
          {applied ? "Setup applied." : "Nothing to change."}
        </p>
      ) : null}

      {diff ? (
        <SectionCard title="Review changes">
          <div className="grid gap-5" data-testid="industry-diff">
            <DiffTable
              caption="Industry"
              rows={[
                {
                  key: "industry",
                  name: diff.industry.label,
                  action: diff.industry.action,
                },
              ]}
            />
            <DiffTable
              caption="Modules"
              rows={diff.features.map((row) => ({
                key: row.key,
                name: row.label,
                action: row.action,
              }))}
            />
            <DiffTable
              caption="Work units"
              rows={diff.units.map((row) => ({
                key: row.key,
                name: row.name,
                action: row.action,
              }))}
            />
            <DiffTable
              caption="Work profiles"
              rows={diff.profiles.map((row) => ({
                key: row.key,
                name: row.name,
                action: row.action,
                note: row.reasons.join(" "),
              }))}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                disabled={!canApply || diff.changeCount === 0}
                loading={busy === "apply"}
                onClick={() => void apply()}
              >
                Apply {diff.changeCount} {diff.changeCount === 1 ? "change" : "changes"}
              </Button>
              {diff.changeCount === 0 ? (
                <span className="text-sm text-muted">No changes</span>
              ) : null}
              {!canApply ? (
                <span className="text-sm text-muted">
                  You can review but not apply changes.
                </span>
              ) : null}
            </div>
          </div>
        </SectionCard>
      ) : null}
    </div>
  );
}

function DiffTable({
  caption,
  rows,
}: {
  caption: string;
  rows: Array<{
    key: string;
    name: string;
    action: keyof typeof ACTION_LABEL;
    note?: string;
  }>;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="min-w-0">
      <table className="w-full table-fixed text-left text-sm">
        <caption className="pb-2 text-left text-sm font-semibold text-foreground">
          {caption}
        </caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="border-t border-border" key={row.key}>
              <th className="break-words py-2 pr-3 font-medium text-foreground" scope="row">
                {row.name}
                {row.note ? (
                  <span className="block text-xs font-normal text-muted">
                    {row.note}
                  </span>
                ) : null}
              </th>
              <td className="w-40 py-2 align-top">
                <StatusPill tone={ACTION_TONE[row.action]}>
                  {ACTION_LABEL[row.action]}
                </StatusPill>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
