---
SCENARIO_ID: QA-TENANT-102
aliases: [QA-TENANT-102]
TITLE: A KPI result with too little evidence is Not available, never zero
AREA: work-kpis
MODULE: services/api/src/modules/work-intelligence
TYPE: SECURITY
RISK: HIGH
AUTOMATION_STATUS: AUTOMATED
TEST_REFERENCE: services/api/test/kpi-sources.e2e-spec.ts
RELATED_BUGS: []
RELATED_REGRESSIONS: []
LAST_RUN: 
LAST_RESULT: NOT_RUN
CREATED_AT: 2026-12-24
UPDATED_AT: 2026-12-24
---

# QA-TENANT-102 — A KPI result with too little evidence is Not available, never zero

## Preconditions

A tenant with the work-management entitlement, HR (kpi read, manage, assign), four employees holding kpi.read only (nurse, BPO agent, factory operator, retail clerk), published KPIs bound to work, quality and utilization sources, assignments that began before the evidence.

## Steps

1. Read a measurement with fewer observations than the minimum, with none at all, and with exactly the minimum. 2. Read a source whose evidence is only recorded while verified evidence is required, a KPI with no source, and one whose source is no longer approved. 3. Read a per-capacity-hour result over a period with no scheduled capacity. 4. Check the response for any score, total, grade or rank. 5. Read as the person, as someone out of reach, as another tenant and as a user with no KPI keys.

## Expected Result

Below the minimum the result is NOT_AVAILABLE with value null, a typed reason (INSUFFICIENT_SAMPLE, NO_EVIDENCE, EVIDENCE_BASIS_NOT_MET, NO_SOURCE_BINDING, SOURCE_RETIRED, NO_CAPACITY_BASIS) and the observations counted, and at exactly the minimum it is AVAILABLE; no figure of 0 stands in for missing evidence. Reviews by the person themselves, unreviewed and waived samples, pending time and other tenants' or people's evidence never count. Complexity weights and capacity hours applied are returned beside the value. There is no score, total, grade or rank key anywhere. A person reads only their own result (another person, another tenant and an out-of-reach person are all 404; no KPI keys is 403).

## Notes

Created 2026-12-24. API coverage is services/api/test/kpi-sources.e2e-spec.ts.
