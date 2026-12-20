# WP-10.S1 authoritative source register (Pakistan payroll)

Status of this register: **no statutory rate in this repository is verified.**
This slice records where each authoritative value must come from, who has to
verify it, and what the platform may and may not claim until they have. It does
not assert, copy or paraphrase any current rate, slab, ceiling or threshold.

Owner decision adopted (recommended default of WP-10.S1): the owner nominates a
qualified reviewer (tax practitioner or payroll counsel). Until then every
policy value is `DRAFT / UNVERIFIED`, fixtures run on illustrative parameters,
and no UI copy may claim statutory compliance. This is **owner-gated item
D-WP10-01** and it does not block unrelated work (S5 inputs, S6 lock/reopen, S7
export, S8 GL, S9 recoveries do not depend on any statutory rate).

Legend for `Access status`: `NOT_ACCESSED` means no agent in this slice read the
primary source (no network, and no qualified reviewer exists yet). It is never
upgraded to `VERIFIED` by an engineering agent; only the nominated reviewer can
do that, by recording name, date and document edition in this table.

| ID | Policy area | Authoritative source to consult | Value classes needed | Access status | Verified by | Verified on | Platform state |
|---|---|---|---|---|---|---|---|
| SRC-PK-01 | Income tax on salaried individuals (slabs, annual thresholds, surcharge if any) | Federal Board of Revenue (FBR): Income Tax Ordinance, 2001, First Schedule, and the annual Finance Act for the tax year concerned | slab bounds, fixed amount, marginal rate, tax-year start and end, rebate or credit rules | NOT_ACCESSED | none | none | UNVERIFIED; engine is periodic only, no annualisation (finding F10) |
| SRC-PK-02 | Withholding on salary (employer withholding, adjustment of excess or short deduction across the year) | Income Tax Ordinance, 2001, section 149 and the associated rules | method of withholding, year-to-date true-up, mid-year joiner and leaver treatment | NOT_ACCESSED | none | none | UNVERIFIED; not implemented (S3) |
| SRC-PK-03 | EOBI (Employees' Old-Age Benefits Institution) contributions | EOBI Act and the notified contribution rates and minimum wage on the EOBI website | employee share, employer share, wage base or ceiling, minimum wage, effective date | NOT_ACCESSED | none | none | UNVERIFIED; no rule rows exist (S4) |
| SRC-PK-04 | Provincial social security (Sindh, Punjab, KPK, Balochistan are separate institutions) | each provincial social security institution's notified rates and wage ceiling | employer rate, wage ceiling, province applicability, effective date | NOT_ACCESSED | none | none | UNVERIFIED; no rule rows exist (S4) |
| SRC-PK-05 | Provident fund and gratuity treatment | Income Tax Ordinance, 2001, Sixth Schedule (recognised provident fund) and the employer's own approved fund rules | employer and employee contribution limits, exempt portion, taxability | NOT_ACCESSED | none | none | UNVERIFIED; WP-34 owns the benefit policy |
| SRC-PK-06 | Workers Welfare Fund and Workers Profit Participation Fund | the respective Acts and provincial amendments | applicability thresholds and rates (these are employer-level, not per-payslip) | NOT_ACCESSED | none | none | OUT OF SCOPE for payslip arithmetic; recorded so nobody assumes it is covered |
| SRC-PK-07 | Overtime and working-time rules | Factories Act 1934 and the provincial shops and establishments laws | overtime multiplier, daily and weekly caps, night premium where applicable | NOT_ACCESSED | none | none | UNVERIFIED; the tenant-configurable overtime policy carries the multiplier (S5) |
| SRC-PK-08 | Minimum wage | the federal and provincial minimum wage notifications | amount per province and effective date | NOT_ACCESSED | none | none | UNVERIFIED; no check exists in payroll |
| SRC-PK-09 | Rounding convention for tax and contributions | FBR practice and each institution's circular (whole rupee versus paisa) | rounding place and direction per tax type | NOT_ACCESSED | none | none | UNDECIDED; the engine leaves rounding to the database column (2 decimal places, half away from zero) and has no configurable rule (S3 makes it explicit and per policy) |

## What the platform may claim until a reviewer signs

* The platform calculates what a tenant configures. It does not know the law.
* Policy rows carry a review state. A `DRAFT` or `UNVERIFIED` policy may be
  simulated; it must not finalise a run in a production-flagged tenant (S2).
* UI copy must not say "compliant", "statutory", "FBR approved" or similar
  (S3 acceptance criterion).
* Fixtures in `services/api/test/fixtures/payroll-golden/` use round-number
  illustrative slabs. They prove the arithmetic engine, not the law, and are
  labelled `ILLUSTRATIVE_UNVERIFIED` in the file itself.

## How a reviewer closes an item

Record, in the row above: reviewer name and qualification, the exact edition or
notification number and date read, the effective-from date, and the values
transcribed. Then the S2 policy-version row is created from that row, citing the
register id. A value that cannot be traced to a register row stays `DRAFT`.
