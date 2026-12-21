# RTL and localization assessment (WP-22.S5)

> **Last verified:** 2026-12-21 · **Verified against commit:** f240c7cb
>
> Evidence-based feasibility assessment. It makes **no promise of Arabic or any
> right-to-left support**. Every finding below is from reading code or from a
> jest-level check; nothing here was verified in a browser, because no
> authenticated browser stack was run for this slice. Do not quote this
> document as "RTL works". The locale and timezone work (last section) *was*
> verified in a browser: Flow AQ (`e2e/tests/flow-aq-locale-and-timezone.spec.ts`)
> passed twice consecutively against an isolated stack with axe at 390, 768 and
> 1280. Flow AQ does not exercise `dir="rtl"`.

## What exists today

- The tenant setting `system.defaultLanguage` offers **English** and **Arabic**
  (`apps/web/app/(authenticated)/settings/_lib/settings-page-config.ts`).
- `SystemPreferencesProvider` (`resolved-settings-provider.tsx`) applies that
  value in an **effect**: `root.lang = language` and `root.dir = "rtl"` for
  `ar | fa | he | ur`. So choosing Arabic flips the whole authenticated shell to
  `dir="rtl"` **after first paint**, client-side only.
- The root layouts hard-code `<html lang="en">` and set no `dir`
  (`apps/web/app/layout.tsx`, `apps/admin/app/layout.tsx`,
  `apps/landing/app/layout.tsx`), so the server HTML is always LTR.
- There is **no translation layer**: no `next-intl`, `react-i18next` or message
  catalogue in any app. Every label is an English literal.
- Fonts are `Instrument_Sans` and `Literata` with the `latin` subset only; no
  Arabic glyph coverage is configured.

## Static evidence (counts of Tailwind utilities under `app/`)

| Signal | web | admin | landing |
|---|---|---|---|
| Physical `ml-/mr-/pl-/pr-` | 76 | 78 | 6 |
| Logical `ms-/me-/ps-/pe-` | 0 | 0 | 0 |
| `text-left` / `text-right` | 120 | 58 | 1 |
| `left-*` / `right-*` positioning | 50 | 35 | 2 |
| `rounded-l/r`, `border-l/r` | 21 | 7 | 3 |
| `space-x-*` / `translate-x-*` | 7 | 9 | 1 |
| Directional icons (`ChevronLeft/Right`, `ArrowLeft/Right`) | 56 (web) | not counted | not counted |
| Hand-written CSS using `margin/padding-left/right` | 0 | 0 | 0 |

Counts are `grep` totals at the commit above, not a layout audit.

## Findings

1. **The Arabic option is selectable while nothing is localised.** A tenant that
   picks it gets an English UI mirrored right-to-left by the browser's default
   bidi rules, with physical-side utilities left unmirrored. That is the
   worst of both outcomes and is a product-claim gap, not a feature.
2. **Direction is applied late.** Because `dir` is set in an effect, SSR and the
   first paint are LTR and the layout then jumps; a locale-correct fix sets
   `lang` and `dir` on the server from the tenant's public settings.
3. **Zero logical-property usage.** An RTL pass is a mechanical but wide
   migration (roughly 600 utility sites in web and admin), then a visual pass
   per screen. Tailwind v4 (already in use) ships the logical utilities, so no
   dependency is needed.
4. **Directional icons** must mirror (`rtl:rotate-180` or an icon swap) and
   several data tables, drawers and the sidebar assume a left origin.
5. **Fonts and typography** need an Arabic-capable face before any copy ships.
6. **Numbers, dates and currency are the part that is ready.** After this slice
   they all flow from the tenant locale through `lib/formatting-context.ts`
   (see below), so Arabic-locale numerals and month names come from `Intl`
   without screen changes.

## Recommendation (owner decision)

- **Do not advertise Arabic.** Either remove "Arabic" from the
  `defaultLanguage` options until a translation catalogue exists, or label it
  as unavailable. This slice did not change that behaviour, because it is a
  product decision and the setting is stored by existing tenants.
- If Arabic becomes a goal, size it as its own work package: i18n catalogue and
  extraction, server-side `lang`/`dir`, logical-property migration, icon
  mirroring, Arabic font, then a per-screen browser pass with axe at 390, 768
  and 1280 in both directions.

## What WP-22.S5 changed (localization and timezone)

- `formatCalendarDate`, `formatFixedNumber` added to `lib/formatting-context.ts`:
  calendar dates keep a pinned UTC zone (a day key is not a moment) but take the
  tenant locale; amounts beside a non-tenant currency use the tenant number format.
- Hard-coded `en-US`/`en-GB`/`en` and locale-less `toLocaleString()` removed from
  attendance daily review, monthly timesheets, payroll preview and policies,
  gateway credentials, roles catalog, candidate page, payment status, dashboard
  and widget counts. Two pinned sites remain in the billing screen, plus the
  zone-validity probes in `work/_lib`, all recorded in the ratchet in
  `apps/web/app/date-format-sweep.spec.ts`, which may only shrink.
- "Today" defaults (attendance daily and team, manual attendance, policies,
  payroll reversal date, asset dialogs, new employee hire date) now use the
  tenant zone through `tenantToday` instead of the UTC date. The sweep fails any
  new `new Date().toISOString().slice(0, 10)`.
- The provider's first-paint timezone precedence now matches the API resolver
  (organisation zone, then system default); it was the reverse, so a tenant with
  two different values saw one zone before the resolved-context fetch landed and
  another after. `app/(authenticated)/_lib/tenant-formatting-core.ts` owns the order.

- Date format and timezone precedence is organisation first, then system, on the
  browser provider, the server pages and the reports page, matching the API
  (`resolveAppContext`). Seven pages and the provider had it reversed, so the
  organisation's date format was ignored on the employee, leave, timesheet and
  attendance screens. Flow AQ catches this with a tenant whose two settings differ.
- Not done, recorded as ITEM-0266: 47 server-component call sites in 11 files
  still format dates without the tenant context (the client-component ratchet
  does not see them).

Related: [settings-and-branding.md](settings-and-branding.md).
