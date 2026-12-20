import {
  initialModuleChoice,
  toSelection,
  type IndustryCatalog,
} from "./industry-setup-client";

const feature = (
  key: string,
  patch: Partial<IndustryCatalog["features"][number]> = {},
) => ({
  key,
  label: key,
  isEnabled: false,
  isIncludedInPlan: true,
  manageable: true,
  ...patch,
});

const catalog: IndustryCatalog = {
  industries: [
    {
      key: "retail",
      label: "Retail",
      featureKeys: ["attendance", "payroll", "work-management"],
      profiles: [],
    },
  ],
  features: [
    feature("attendance", { isEnabled: false }),
    feature("leave", { isEnabled: true }),
    feature("payroll", { isIncludedInPlan: false }),
    feature("work-management", { isEnabled: true }),
    feature("data-import-export", { manageable: false, isEnabled: true }),
  ],
  currentIndustry: null,
  canManageWorkProfiles: true,
};

describe("industry setup selection", () => {
  it("starts from what is on plus the industry's suggestions the plan includes", () => {
    const chosen = initialModuleChoice(catalog, catalog.industries[0]);
    expect([...chosen].sort()).toEqual(["attendance", "leave", "work-management"]);
  });

  it("never offers a module outside the plan or one the wizard cannot manage", () => {
    const chosen = initialModuleChoice(catalog, catalog.industries[0]);
    expect(chosen.has("payroll")).toBe(false);
    expect(chosen.has("data-import-export")).toBe(false);
  });

  it("turns ticked modules into enable and unticked running modules into disable", () => {
    const selection = toSelection({
      catalog,
      industry: "retail",
      profileKeys: ["b", "a"],
      chosenModules: new Set(["attendance", "payroll"]),
      overwriteIndustry: false,
    });
    expect(selection.enableFeatureKeys).toEqual(["attendance"]);
    // payroll is outside the plan, so ticking it asks for nothing;
    // leave and work-management were running and are now unticked.
    expect(selection.disableFeatureKeys).toEqual(["leave", "work-management"]);
    expect(selection.profileKeys).toEqual(["a", "b"]);
  });

  it("never lists the baseline feature in either list", () => {
    const selection = toSelection({
      catalog,
      industry: "retail",
      profileKeys: [],
      chosenModules: new Set(),
      overwriteIndustry: false,
    });
    expect(selection.disableFeatureKeys).not.toContain("data-import-export");
  });
});
