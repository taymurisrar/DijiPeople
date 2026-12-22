# Component Index

> **Last verified:** 2026-12-22
> **Verified against commit:** c0ccf6a5
>
> **This file is generated. Do not hand-edit it.**
> `node scripts/generate-component-index.mjs` rebuilds it;
> `--check` fails when the committed copy has drifted from the source.
> To change an entry, change the doc-comment above the export it describes.

The shared frontend kits, harvested from the doc-comments that sit above their
exports. This exists so that "what does this component already do" is a
question an agent can answer by retrieval rather than by reading a directory.

**It is an index, not the truth.** The code is implementation truth and the
comment beside it is the reasoning; this document is a route to both. Every row
carries `file`:`line` for that reason — read the source before changing it.

**An export missing from here is undocumented, not absent.** 938 of
1335 exports across these kits carry no
doc-comment and are omitted rather than listed as bare names. That ratio is
itself worth knowing: it is where a UI/UX or Frontend agent is working without
stated rationale, and where adding one is worth more than a new abstraction.

**Used by** counts tracked files importing the name, excluding the file that
declares it. A high count means a change is repository-wide, not local.

## CURRENT

What follows is measured from the tree at the commit stamped above, not
described from memory. Every count, every path and every line number is
re-derived on each run.

## What to search here

- A component name in any spelling — `ModuleActionBar`, `module-action-bar`,
  `command bar`. Retrieval normalises between them; this document does not
  have to repeat itself.
- A behaviour — "empty state", "confirm", "overflow", "responsive".
- A kit, when the question is which component to reuse rather than which to read.

## The kits

### Platform admin kit — `apps/admin`

`ProDataTable` (`crm/data-table.tsx`) is the required table for every production admin screen. A hand-rolled table here is a review failure.

161 documented export(s); 308 undocumented export(s) omitted.

| Export | Kind | Used by | Where | What it is |
|---|---|---|---|---|
| `PanelDialog` | component | 13 | `apps/admin/app/_components/tenants/tenant-panel-ui.tsx`:270 | A modal that traps focus, restores it on close and can always be dismissed with Escape. |
| `PanelCard` | component | 9 | `apps/admin/app/_components/tenants/tenant-panel-ui.tsx`:16 | The pieces every tenant panel is built from. |
| `ModuleActionBar` | component | 8 | `apps/admin/app/_components/runtime/module-action-bar.tsx`:128 | The command bar every admin list and record screen draws its buttons in. |
| `StatePill` | component | 8 | `apps/admin/app/_components/tenants/tenant-panel-ui.tsx`:147 | A status word carrying its own icon and text, never colour alone — the same pill has to be readable to someone who cannot distinguish red from green. |
| `Field` | component | 5 | `apps/admin/app/_components/monitoring/monitoring-ui.tsx`:146 | A labelled value in a detail grid. |
| `RecordStatusGroup` | component | 5 | `apps/admin/app/_components/runtime/record-status-group.tsx`:42 | The record header status group. |
| `RecordHeader` | component | 4 | `apps/admin/app/_components/runtime/record-highlight-header.tsx`:42 | The one record header every Platform Admin record page draws. |
| `CopyReference` | component | 3 | `apps/admin/app/_components/monitoring/monitoring-ui.tsx`:107 | A reference id that copies itself; it is what support pastes to a customer. |
| `StatusChip` | component | 3 | `apps/admin/app/_components/billing/billing-client-utils.tsx`:4 | Status chip. Text always carries the meaning; colour only reinforces it. |
| `DependencyAwareDeleteDialog` | component | 2 | `apps/admin/app/_components/runtime/dependency-aware-delete-dialog.tsx`:30 | The delete confirmation that asks the API what the delete would do first (EXECPLAN-0055 D5). |
| `NotificationBell` | component | 2 | `apps/admin/app/_components/notifications/notification-bell.tsx`:36 | The bell: a count, and the last few things worth knowing. |
| `PlanPriceManager` | component | 2 | `apps/admin/app/_components/plan-price-manager.tsx`:99 | Plan prices. This screen was a stack of cards, one per price, each repeating "Cycle", "Amount", "Stripe Price ID" and "Subscriptions" as its own labelled block — so a plan priced in six currencies across two periods, with a few superseded versions behind it, rendered several hundred vertical pixels of column headings. |
| `AccountPreferencesClient` | component | 1 | `apps/admin/app/_components/account-preferences-client.tsx`:26 | Personal console preferences, stored against the operator. |
| `BankTransfersClient` | component | 1 | `apps/admin/app/_components/billing/bank-transfers-client.tsx`:121 | The bank-transfer verification queue. |
| `HealthOverviewTiles` | component | 1 | `apps/admin/app/_components/monitoring/health-overview-tiles.tsx`:84 | TASK-0032 WP-06. "Is the platform healthy" as the first thing on the monitoring page, not something inferred from an error queue. |
| `NotificationsFeed` | component | 1 | `apps/admin/app/_components/notifications/notifications-feed.tsx`:31 | What has happened on this platform that somebody should look at. |
| `NumberSequencesManager` | component | 1 | `apps/admin/app/_components/settings/number-sequences-manager.tsx`:27 | Settings > Numbering (ADR-0027). |
| `PaymentMethodsClient` | component | 1 | `apps/admin/app/_components/billing/payment-methods-client.tsx`:72 | Payment methods by market, and the receiving accounts behind a bank transfer. |
| `PaymentRecheckPanel` | component | 1 | `apps/admin/app/_components/customers/payment-recheck-panel.tsx`:63 | What Stripe says about this customer's payment, and what to tell them. |
| `PlanCommercialSummary` | component | 1 | `apps/admin/app/_components/plans/plan-commercial-summary.tsx`:33 | What this plan currently costs and who is on it. |
| `PlanEntitlementsPanel` | component | 1 | `apps/admin/app/_components/plans/plan-entitlements-panel.tsx`:22 | Plan entitlements. The entitlement set is what a plan actually sells, and until now it could only be changed on the legacy `?workspace=legacy-commerce` page — the runtime record page showed an "Entitlements" tab with nothing on it. |
| `ProviderPaymentsClient` | component | 1 | `apps/admin/app/_components/billing/provider-payments-client.tsx`:61 | Payments DijiPeople billed through a provider other than Stripe (Safepay), and the webhook deliveries behind them. |
| `ReadinessCard` | component | 1 | `apps/admin/app/_components/tenants/tenant-overview-panel.tsx`:446 | Deterministic readiness, shown as the list of rules it checked. |
| `RecordCommandBar` | component | 1 | `apps/admin/app/_components/runtime/record-command-bar.tsx`:22 | The default record command bar for a **server-rendered** detail page. |
| `RecordHighlightHeader` | component | 1 | `apps/admin/app/_components/runtime/record-highlight-header.tsx`:130 | The record header for a module that declares a `highlight` (EXECPLAN-0055 D8): its key values as cells, with Owner as the only control — taken from the status group so its permission check and assignment route are not duplicated. |
| `RenewalInvoicesPanel` | component | 1 | `apps/admin/app/_components/billing/renewal-invoices-panel.tsx`:35 | Renewal invoices of bank-transfer subscriptions that are waiting for money. |
| `RowActions` | component | 1 | `apps/admin/app/_components/crm/row-actions.tsx`:38 | The actions available on one row of a table. |
| `RuntimeQuickCreatePanel` | component | 1 | `apps/admin/app/_components/runtime/runtime-quick-create-panel.tsx`:46 | Create a related record from a subgrid, in a side sheet, without leaving the record (EXECPLAN-0055 D8). |
| `RuntimeRelatedRecordsPanel` | component | 1 | `apps/admin/app/_components/runtime/runtime-related-records-panel.tsx`:74 | A subgrid on a record page. |
| `StatTile` | component | 1 | `apps/admin/app/_components/tenants/tenant-panel-ui.tsx`:65 | One number with the thing it counts. |
| `TenantAccessPanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-access-panel.tsx`:100 | Access & Security. This is not a tenant user console. |
| `TenantAppsModulesPanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-apps-modules-panel.tsx`:87 | Apps & Modules — the tenant-level control centre for DijiPeople capability. |
| `TenantCommercialPanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-commercial-panel.tsx`:51 | Commercial. Everything here is a record this platform holds: a Subscription, Contracts and Invoices. |
| `TenantConfigurationPanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-configuration-panel.tsx`:27 | Configuration — the workspace itself, not the HRM inside it. |
| `TenantDomainsPanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-domains-panel.tsx`:74 | The hostnames a workspace answers on. |
| `TenantEnvironmentBadge` | component | 1 | `apps/admin/app/_components/tenants/tenant-record-header.tsx`:27 | Always rendered, including for PRODUCTION. |
| `TenantEraseDialog` | component | 1 | `apps/admin/app/_components/tenants/tenant-erase-dialog.tsx`:33 | Erase Tenant. Intentionally difficult. |
| `TenantOperationsPanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-operations-panel.tsx`:51 | Operations. Provisioning history, support load and background job outcomes — all read from records the platform writes. |
| `TenantOverviewPanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-overview-panel.tsx`:30 | The Overview tab. It answers the questions a Platform Admin actually opens a tenant to answer — is it working, who owns it, what is it paying for, is anything broken — rather than listing the tenant table's columns. |
| `TenantSystemPanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-system-panel.tsx`:28 | System — internal platform metadata, and the one place tenant erasure lives. |
| `TenantTimelinePanel` | component | 1 | `apps/admin/app/_components/tenants/tenant-timeline-panel.tsx`:54 | Timeline — readable operational history, not the compliance audit log. |
| `TenantControlPlaneError` | component | 0 | `apps/admin/app/_components/tenants/tenant-control-plane.client.ts`:512 | An API failure with the context needed to chase it. |
| `useTenantResource` | function | 10 | `apps/admin/app/_components/tenants/tenant-control-plane.client.ts`:606 | Load one tab's data. Every tab owns its own request and is only fired when that tab is opened, so arriving on Overview does not pull Commercial, Apps and Operations with it. |
| `relativeTime` | function | 6 | `apps/admin/app/_components/tenants/tenant-panel-ui.tsx`:439 | Relative time for heartbeat and last-seen columns. |
| `humanizeLabel` | function | 4 | `apps/admin/lib/runtime/humanize-label.ts`:89 | Display text for a stored enum value, lookup key or similar. |
| `runStandardRecordCommand` | function | 4 | `apps/admin/lib/runtime/standard-record-commands.ts`:23 | Back, New and Refresh for the record pages that are **not** the runtime. |
| `useReasonPrompt` | function | 4 | `apps/admin/app/_components/runtime/use-reason-prompt.tsx`:62 | Collects a governed reason through the design system instead of `window.prompt` (BUG-0020). |
| `displayForOpaqueValue` | function | 3 | `apps/admin/lib/runtime/reference-display.ts`:104 | The text for a cell or read-only field whose value may be an id. |
| `humanizeErrorMessage` | function | 3 | `apps/admin/lib/runtime/humanize-field-error.ts`:62 | Whether this message is implementation detail rather than user-facing text. |
| `matchesVisibility` | function | 3 | `apps/admin/lib/runtime/visibility-condition.ts`:39 | `hasValue` wins over `in`, which wins over `equals`. |
| `readDeleteOutcome` | function | 3 | `apps/admin/lib/runtime/runtime-action-outcome.ts`:23 | What a runtime delete actually did, read from where the API puts it. |
| `recordDisplayName` | function | 3 | `apps/admin/lib/runtime/destructive-confirm.ts`:95 | The best display name for a record, from whatever the row happens to carry. |
| `useRuntimeLookupOptions` | function | 3 | `apps/admin/lib/runtime/use-runtime-lookup-options.ts`:34 | Read an allowlisted runtime lookup. |
| `describeDestructiveConfirm` | function | 2 | `apps/admin/lib/runtime/destructive-confirm.ts`:47 | Title, description and names for a destructive confirmation. |
| `describePlanSchedule` | function | 2 | `apps/admin/lib/runtime/plan-headline-prices.ts`:180 | "Per seat, PKR" — how the tiles name the schedule they are showing. |
| `formatWhen` | function | 2 | `apps/admin/app/_components/notifications/notification-model.ts`:128 | "4 minutes ago", falling back to an absolute time once relative stops being the more useful phrasing. |
| `humanizeFieldError` | function | 2 | `apps/admin/lib/runtime/humanize-field-error.ts`:24 | Replace a leading DTO property name with the label the operator sees. |
| `useConfirmAction` | function | 2 | `apps/admin/app/_components/runtime/use-confirm-action.tsx`:50 | Confirmation for an irreversible, billable create (BUG-0022). |
| `buildLookupRecordHref` | function | 1 | `apps/admin/lib/runtime/lookup-record-href.ts`:75 | The link for a resolved lookup value. |
| `buildQuickCreatePayload` | function | 1 | `apps/admin/lib/runtime/quick-create-model.ts`:100 | The request body. Only the panel's own fields are sent — never whatever else the values object happens to hold — plus the parent id under `parentField`, which overrides anything typed. |
| `buildWritePayload` | function | 1 | `apps/admin/lib/runtime/runtime-write-payload.ts`:73 | The values a create or update request should actually carry. |
| `commandMatchesRecord` | function | 1 | `apps/admin/lib/runtime/command-visibility.ts`:13 | Whether a command's record conditions hold for `record`: its `states` list (the record's `status` must be one of them) and its `visibleWhen` condition. |
| `copyText` | function | 1 | `apps/admin/lib/runtime/related-records-model.ts`:252 | Copy text to the clipboard. |
| `createSubmitGuard` | function | 1 | `apps/admin/lib/runtime/quick-create-model.ts`:178 | One submission at a time. |
| `describeActionNotice` | function | 1 | `apps/admin/lib/runtime/runtime-action-outcome.ts`:62 | The command-bar notice for whatever an action handler returned. |
| `describeBlockedSave` | function | 1 | `apps/admin/lib/runtime/blocked-save-feedback.ts`:52 | The summary message. Names the fields so it stands on its own even when the tab strip has scrolled out of view — the message was previously the only feedback available and said nothing. |
| `describeContractApiError` | function | 1 | `apps/admin/app/_components/documents/contract-source-eligibility.ts`:126 | A readable message from the API's standard error contract. |
| `describeDependencyCount` | function | 1 | `apps/admin/lib/runtime/dependency-delete-model.ts`:156 | "2 referral links" style count line for one dependency. |
| `describeRecordActionOutcome` | function | 1 | `apps/admin/lib/runtime/runtime-action-outcome.ts`:88 | The outcome of a record action the API handled, phrased for the command bar. |
| `editEntryTab` | function | 1 | `apps/admin/lib/runtime/edit-tab-selection.ts`:89 | The tab Edit should switch to, or `null` when the current tab already has something editable and no switch is needed. |
| `emptyEditOutcome` | function | 1 | `apps/admin/lib/runtime/runtime-write-payload.ts`:103 | The save outcome when an edit has nothing to send, or null when it does. |
| `errorCountByTab` | function | 1 | `apps/admin/lib/runtime/blocked-save-feedback.ts`:33 | How many failures sit on each tab, for the tab strip's badges. |
| `firstFailingTab` | function | 1 | `apps/admin/lib/runtime/blocked-save-feedback.ts`:22 | The tab holding the first failure, or null when none of them declare one. |
| `fitCommands` | function | 1 | `apps/admin/lib/runtime/command-overflow.ts`:51 | Split `actions` (already in display order) into what is drawn inline and what goes into More. @param widths measured width of each action's inline button, same order @param available width of the space the buttons sit in @param moreWidth width of the More button @param gap horizontal gap between buttons |
| `isRowActionVisible` | function | 1 | `apps/admin/lib/runtime/related-records-model.ts`:188 | Whether a row command applies to this row. |
| `isRuntimeFieldVisible` | function | 1 | `apps/admin/lib/runtime/field-visibility.ts`:35 | Should the record form render this field? |
| `isSessionEnded` | function | 1 | `apps/admin/app/_components/notifications/notification-model.ts`:62 | A 401 means the session has ended; asking again cannot help. |
| `isTransportFailure` | function | 1 | `apps/admin/app/_components/tenants/tenant-control-plane.client.ts`:683 | Whether a failure means "the request never got an answer" rather than "the server said no". |
| `keepRefused` | function | 1 | `apps/admin/lib/runtime/subgrid-selection.ts`:91 | The ids a delete refused stay selected, so the operator sees what is left. |
| `lookupDependents` | function | 1 | `apps/admin/lib/runtime/runtime-lookups.ts`:103 | Fields whose lookup is scoped by `changedKey`, directly or through another dependent — State and City for Country, City for State. |
| `lookupDisplayFallback` | function | 1 | `apps/admin/lib/runtime/lookup-display-fallback.ts`:15 | What a lookup shows when its stored value matches no option. |
| `mapQuickCreateErrors` | function | 1 | `apps/admin/lib/runtime/quick-create-model.ts`:149 | Splits an API failure between the fields it names and a panel-level message. |
| `orderCommands` | function | 1 | `apps/admin/lib/runtime/command-overflow.ts`:35 | The commands in display order: everything the registry placed inline first, then what it marked as overflow-by-default, each keeping its declared order. |
| `planEntitlementKeys` | function | 1 | `apps/admin/lib/runtime/plan-entitlement-keys.ts`:29 | The entitlement keys a plan record grants, whatever shape the record is in. |
| `planSubscriptionCount` | function | 1 | `apps/admin/lib/runtime/plan-subscription-count.ts`:22 | How many tenants are billed on a plan, whatever shape the record is in. |
| `quickCreateAvailability` | function | 1 | `apps/admin/lib/runtime/quick-create-model.ts`:132 | Whether the Add button is offered for this parent, and if not, why — shown on the disabled button, so it never reads as broken. |
| `quickCreateFormDefinition` | function | 1 | `apps/admin/lib/runtime/quick-create-model.ts`:57 | A one-section create form over the resolved fields, for `RuntimeForm`. |
| `quickCreateInitialValues` | function | 1 | `apps/admin/lib/runtime/quick-create-model.ts`:76 | Where the panel starts: fixed defaults, then values taken from the parent, then the parent id under `parentField`. |
| `readConditionValue` | function | 1 | `apps/admin/lib/runtime/visibility-condition.ts`:22 | The value a condition reads: the key itself when `values` has it, otherwise a dot path into nested objects (`owner.id`) — what the form always read. |
| `readFieldErrors` | function | 1 | `apps/admin/lib/runtime/http-module-runtime-adapter.ts`:237 | The field errors an API failure carries. |
| `readRuntimeLookupLabel` | function | 1 | `apps/admin/lib/runtime/runtime-lookups.ts`:309 | The display name of a related record, wherever this schema happens to keep it. |
| `reconcileWithErasureReceipt` | function | 1 | `apps/admin/app/_components/tenants/tenant-control-plane.client.ts`:708 | Ask the receipt what happened when the response did not arrive. |
| `recordHeaderWritePermission` | function | 1 | `apps/admin/lib/runtime/runtime-permissions.ts`:54 | The permission a header slot's write route is governed by. |
| `relationObjectLabel` | function | 1 | `apps/admin/lib/runtime/reference-display.ts`:46 | The label of an embedded relation object, in the order every renderer already used: explicit label, then the naming fields records actually carry. |
| `requiredSignerFields` | function | 1 | `apps/admin/app/_components/documents/contract-source-eligibility.ts`:88 | The signer inputs a template needs filled before it can be created. |
| `resolveAllowedLookupSource` | function | 1 | `apps/admin/lib/runtime/runtime-lookups.ts`:182 | The API path a lookup request may call: the `path` parameter must be an allowlisted template, and each of its placeholders is filled from the matching `bind.<field>` parameter. |
| `resolveLookupBindings` | function | 1 | `apps/admin/lib/runtime/runtime-lookups.ts`:127 | The values a templated lookup needs, read from the form. |
| `resolveQuickCreateFields` | function | 1 | `apps/admin/lib/runtime/quick-create-model.ts`:30 | The fields the panel renders. |
| `resolveRowActionPath` | function | 1 | `apps/admin/lib/runtime/related-records-model.ts`:218 | The `/api` path a `post` or `delete` row command calls, with its tokens substituted. |
| `rowActionRequest` | function | 1 | `apps/admin/lib/runtime/related-records-model.ts`:204 | The request a `post` or `delete` row command sends: POST with its JSON `body`, or DELETE with none. |
| `shareableUrl` | function | 1 | `apps/admin/lib/runtime/related-records-model.ts`:235 | A referral link's shareable URL — the one the API built from the configured public site (`partnerReferralLinkUrl`). |
| `signerErrors` | function | 1 | `apps/admin/app/_components/documents/contract-source-eligibility.ts`:101 | Client-side check of the signer inputs; the API validates again. |
| `subgridRowLabel` | function | 1 | `apps/admin/lib/runtime/subgrid-selection.ts`:44 | A label for a related row, never its id. |
| `supportCaseEditableActions` | function | 1 | `apps/admin/lib/runtime/support-case-actions.ts`:200 | Edit and Save are hidden on a case that is finished with, because the API refuses every edit there. |
| `supportCaseNextStep` | function | 1 | `apps/admin/lib/runtime/support-case-actions.ts`:219 | One terse line about where the case stands and what moves it on — shown in the case panel. |
| `templateOptionState` | function | 1 | `apps/admin/app/_components/documents/contract-source-eligibility.ts`:60 | How a template appears in the picker for the chosen record. |
| `tenantHeaderTitle` | function | 1 | `apps/admin/app/_components/tenants/tenant-record-header.tsx`:18 | The tenant record header's content, drawn by the shared `RecordHeader`. |
| `togglePage` | function | 1 | `apps/admin/lib/runtime/subgrid-selection.ts`:71 | Header checkbox: select or clear this page, keeping other pages' picks. |
| `useTenantRecordActions` | function | 1 | `apps/admin/app/_components/tenants/use-tenant-record-actions.tsx`:99 | Routes tenant action-bar requests to whichever surface owns the change. |
| `acceptsField` | function | 0 | `apps/admin/lib/runtime/runtime-write-payload.ts`:20 | Whether the runtime will accept this field on this kind of write. |
| `bindRuntimeLookupPath` | function | 0 | `apps/admin/lib/runtime/runtime-lookups.ts`:153 | The API path for an allowlisted template and its bindings, or null when a placeholder is unbound or a value is not id-shaped. |
| `commandPriority` | function | 0 | `apps/admin/lib/runtime/command-overflow.ts`:22 | Lower is more important. |
| `fetchErasureReceipts` | function | 0 | `apps/admin/app/_components/tenants/tenant-control-plane.client.ts`:663 | Erasure receipts for one tenant, read without addressing the tenant itself. |
| `isEmptyFieldValue` | function | 0 | `apps/admin/lib/runtime/field-visibility.ts`:14 | Does a stored value count as "nothing here" for `hideWhenEmpty`? |
| `isIdentifierField` | function | 0 | `apps/admin/lib/runtime/reference-display.ts`:27 | A field that *is* an identifier — "Customer ID" on the System tab, the record's own `id` — rather than a reference to another record. |
| `lookupPathPlaceholders` | function | 0 | `apps/admin/lib/runtime/runtime-lookups.ts`:90 | The `{field}` names a lookup path depends on, in order, without repeats. |
| `mergeVisibleColumns` | function | 0 | `apps/admin/app/_components/runtime/runtime-module-list.tsx`:1442 | Which columns are visible, given a saved preference written against an older version of the module. |
| `normalizeWriteValue` | function | 0 | `apps/admin/lib/runtime/runtime-write-payload.ts`:49 | What an empty optional field should be sent as — or whether to send it. |
| `resolveLookupRecordRoute` | function | 0 | `apps/admin/lib/runtime/lookup-record-href.ts`:55 | The module a lookup reads from, if Platform Admin can show that record. |
| `resolveTableColumnState` | function | 0 | `apps/admin/app/_components/runtime/runtime-module-list.tsx`:1368 | The columns a list shows, from the module definition and the operator's saved table state (or none). |
| `siblingRelationLabel` | function | 0 | `apps/admin/lib/runtime/reference-display.ts`:73 | For a record and the path of an id field (`primaryOwnerUserId`, `subscription.planId`), the sibling relation's label (`primaryOwnerUser`, `subscription.plan`) when the API embedded one. |
| `standardRecordActions` | function | 0 | `apps/admin/lib/runtime/standard-record-commands.ts`:56 | The registry's command bar for a module, with the page's own commands merged in on top — same rule the registry itself uses, so a bespoke page can override a default's label or states without losing the rest. |
| `supportCaseStatesFor` | function | 0 | `apps/admin/lib/runtime/support-case-actions.ts`:36 | Every status from which `to` is a legal move. |
| `tabHasEditableField` | function | 0 | `apps/admin/lib/runtime/edit-tab-selection.ts`:73 | Whether the named tab currently has at least one field the operator could edit. |
| `unresolvedReferenceLabel` | function | 0 | `apps/admin/lib/runtime/reference-display.ts`:32 | The readable stand-in for a reference nothing could resolve. |
| `ConsolePreferencesApplier` | value | 1 | `apps/admin/app/_components/console-preferences-applier.tsx`:23 | Apply the operator's preferences to every page, not just the one that sets them. |
| `LOOKUP_SEARCH_DEBOUNCE_MS` | constant | 3 | `apps/admin/lib/runtime/lookup-search.ts`:14 | How long to wait after the last keystroke before issuing a search request. |
| `CATEGORY_LABEL` | constant | 2 | `apps/admin/app/_components/notifications/notification-model.ts`:44 | Category as a chip — text, so it never relies on colour alone. |
| `NOTIFICATIONS_ENDPOINT` | constant | 2 | `apps/admin/app/_components/notifications/notification-model.ts`:79 | The read endpoint, and the one that clears the unread mark. |
| `NOTIFICATIONS_READ_EVENT` | constant | 2 | `apps/admin/app/_components/notifications/notification-model.ts`:89 | The badge and the page read the same count from the same endpoint, so clearing it in one place has to reach the other. |
| `SEVERITY` | constant | 2 | `apps/admin/app/_components/notifications/notification-model.ts`:99 | Severity as it is drawn. |
| `RELATED_PANEL_CLASS` | constant | 1 | `apps/admin/lib/runtime/related-records-model.ts`:176 | Wide subgrids scroll inside their card, and their row commands stay in view. |
| `SELECT_ALL_LIMIT` | constant | 1 | `apps/admin/lib/runtime/subgrid-selection.ts`:29 | Largest selection "Select all" will gather, in pages of `SELECT_ALL_PAGE`. |
| `SUPPORT_CASE_DIRECT_ACTIONS` | constant | 1 | `apps/admin/lib/runtime/support-case-actions.ts`:74 | Commands that only need a status (Triage) or a reason (Reopen, Cancel) and are posted straight to the support case route — never to the generic platform-runtime action route, which has no support case actions. |
| `TENANT_PANEL_TABS` | constant | 1 | `apps/admin/app/_components/tenants/use-tenant-record-actions.tsx`:21 | Tabs whose content comes from a tenant panel rather than from form fields. |
| `DASHBOARD_WIDGET_REGISTRY` | constant | 0 | `apps/admin/app/_components/dashboard/platform-dashboard.tsx`:295 | Canonical widget capability registry. |
| `EMPTY_VALUE` | constant | 0 | `apps/admin/app/_components/runtime/runtime-form.tsx`:38 | What a read-only field shows when it has no value — one wording everywhere. |
| `MODULES_WITH_DEPENDENCY_CHECK` | constant | 0 | `apps/admin/lib/runtime/http-module-runtime-adapter.ts`:20 | Modules whose API answers `GET :id/dependencies` (EXECPLAN-0055 D5) — the mirror of `dependencyProviders()` in `PlatformRuntimeService`. |
| `QUICK_CREATE_SECTION` | constant | 0 | `apps/admin/lib/runtime/quick-create-model.ts`:18 | The quick-create side panel's rules, without the panel (EXECPLAN-0055 D8). |
| `RUNTIME_ELEVATED_ROLES` | constant | 0 | `apps/admin/lib/runtime/runtime-permissions.ts`:21 | Roles that reach every platform module regardless of the granted key set. |
| `SUPPORT_CASE_DIALOG_ACTIONS` | constant | 0 | `apps/admin/lib/runtime/support-case-actions.ts`:51 | The commands that need more than a reason open a focused dialog (`SupportCaseActionDialog`). |
| `SUPPORT_CASE_TRANSITIONS` | constant | 0 | `apps/admin/lib/runtime/support-case-actions.ts`:14 | Support case commands (WS11). |
| `RuntimeRecordHighlightDefinition` | type | 3 | `apps/admin/lib/runtime/platform-runtime.types.ts`:495 | The record highlight header: the record's name and the handful of values an operator reads first, in one compact strip. |
| `RuntimeQuickCreateDefinition` | type | 2 | `apps/admin/lib/runtime/platform-runtime.types.ts`:437 | A quick-create side panel for a subgrid (EXECPLAN-0055 D8). |
| `RuntimeRelatedRecordDefinition` | type | 2 | `apps/admin/lib/runtime/platform-runtime.types.ts`:406 | One subgrid on a record page — the records related to the one being viewed, read from `GET /platform-runtime/<module>/:id/related/<key>`. |
| `PlatformErrorEvent` | type | 1 | `apps/admin/app/_components/monitoring/error-logs-table.tsx`:50 | The error-log console: what is failing, for whom, and whether anyone is on it. |
| `RecordDependencyPolicy` | type | 1 | `apps/admin/lib/runtime/platform-runtime.types.ts`:634 | What deleting a record would do, relation by relation — the answer of `GET /platform-runtime/:moduleKey/:id/dependencies` (EXECPLAN-0055 D5). |
| `RecordHeaderSecondaryItem` | type | 1 | `apps/admin/app/_components/runtime/record-highlight-header.tsx`:18 | A small contextual value under the main band — Source, Received, Workspace. |
| `AdminMfaChallenge` | type | 0 | `apps/admin/app/_components/security/mfa-security.tsx`:138 | ------------------------------------------------------------------ |
| `DependencyDeleteTarget` | type | 0 | `apps/admin/lib/runtime/dependency-delete-model.ts`:20 | What a dependency-aware delete dialog shows, and whether it lets the operator confirm (EXECPLAN-0055 D5). |
| `Notification` | type | 0 | `apps/admin/app/_components/notifications/notification-model.ts`:11 | One row of the feed, as `platform-notifications.ts` projects it. |
| `OperationsSection` | type | 0 | `apps/admin/app/_components/dashboard/platform-dashboard.tsx`:137 | The Operations view's own data source (TASK-0032 WP-07 / ITEM-0199), `GET /super-admin/dashboard-summary/operations`. |
| `OverviewIncident` | type | 0 | `apps/admin/app/_components/monitoring/monitoring-overview.tsx`:31 | Monitoring, as a place to start work rather than a place to read numbers. |
| `PlanPriceLike` | type | 0 | `apps/admin/lib/runtime/plan-headline-prices.ts`:43 | The one monthly/annual pair a plan's headline tiles may show. |
| `PlatformEventRow` | type | 0 | `apps/admin/app/_components/monitoring/events-table.tsx`:23 | The platform event log — lifecycle activity (sign-ins, provisioning runs, webhooks, emails), successful or not, kept apart from the error log. |
| `RelatedCell` | type | 0 | `apps/admin/lib/runtime/related-records-model.ts`:21 | Subgrid cells, row commands and the referral-link copy action, as data (EXECPLAN-0055 WP-08). |
| `ResolvedHighlight` | type | 0 | `apps/admin/lib/runtime/record-highlight.ts`:15 | One value in the record highlight header, resolved from the record. |
| `SignerField` | type | 0 | `apps/admin/app/_components/documents/contract-source-eligibility.ts`:12 | Pure rules behind the "From record" mode of the Create Agreement launcher. |
| `SubgridSelection` | type | 0 | `apps/admin/lib/runtime/subgrid-selection.ts`:24 | Selected ids → display labels, kept across pages. |
| `TenantWorkspaceHealth` | type | 0 | `apps/admin/app/_components/tenants/tenant-control-plane.client.ts`:174 | What is missing from a workspace, as facts about the tenant rather than about a provisioning run that may never have been recorded. |
| `VisibilityCondition` | type | 0 | `apps/admin/lib/runtime/visibility-condition.ts`:11 | The runtime's one visibility condition, shared by form fields (`visibleWhen`/`visibleWhenAny` — `runtime-form.tsx` and `edit-tab-selection.ts`) and record commands (`RuntimeActionDefinition.visibleWhen`, see `command-visibility.ts`). |

### Tenant product kit — `apps/web`

Metadata-driven UI is the default. New modules are declared through `lib/runtime/` and rendered by the standard runtime pages; a bespoke page needs a stated reason in the plan.

236 documented export(s); 627 undocumented export(s) omitted.

| Export | Kind | Used by | Where | What it is |
|---|---|---|---|---|
| `ConfirmDialog` | component | 9 | `apps/web/app/components/feedback/confirm-dialog.tsx`:41 | This handled Escape but declared neither `role="dialog"` nor `aria-modal`, so it was not announced as a dialog, and Tab walked out of it into the page behind. |
| `ChartEmpty` | component | 7 | `apps/web/app/components/charts/chart-chrome.tsx`:364 | What a chart shows when it has nothing to show. |
| `CustomFieldsSection` | component | 5 | `apps/web/app/components/runtime/custom-fields-section.tsx`:30 | A system module's custom fields inside a bespoke form — TASK-0035, ADR-0024. |
| `ChartSurface` | component | 4 | `apps/web/app/components/charts/chart-chrome.tsx`:146 | The SVG canvas. `role` is deliberately conditional. |
| `ChartCategoryAxis` | component | 3 | `apps/web/app/components/charts/chart-chrome.tsx`:238 | Category labels along the bottom. |
| `ChartValueGrid` | component | 3 | `apps/web/app/components/charts/chart-chrome.tsx`:182 | Horizontal gridlines and their value labels. |
| `AttendanceCorrectionForm` | component | 2 | `apps/web/app/components/attendance-corrections/attendance-correction-form.tsx`:38 | The employee's correction request form. |
| `ChartPatternDefs` | component | 2 | `apps/web/app/components/charts/chart-chrome.tsx`:69 | One `<pattern>` per series: the series colour, overlaid with a hatch whose geometry differs per index. |
| `DialogCloseButton` | component | 2 | `apps/web/app/components/ui/dialog.tsx`:379 | The close affordance most dialogs want in their footer or header. |
| `MfaEnrolmentPanel` | component | 2 | `apps/web/app/components/security/mfa-panels.tsx`:121 | Scan (or type) the key, then prove it with a code. |
| `OneTimeCodeField` | component | 2 | `apps/web/app/components/security/mfa-panels.tsx`:36 | A six-digit authenticator code: numeric keypad, and SMS/app autofill. |
| `PasswordField` | component | 2 | `apps/web/app/components/ui/password-field.tsx`:25 | One password input with a show/hide toggle, so the activation and reset screens stop hand-rolling bare <input type="password"> elements. |
| `RecoveryCodesPanel` | component | 2 | `apps/web/app/components/security/mfa-panels.tsx`:225 | Recovery codes, shown once. |
| `ApprovalChain` | component | 1 | `apps/web/app/components/approvals/approval-chain.tsx`:20 | The approval chain and its history. |
| `AttendanceActionFeedback` | component | 1 | `apps/web/app/components/runtime/attendance-action-feedback.tsx`:15 | The contextual answer to an attendance attempt. |
| `AttendanceCorrectionPanel` | component | 1 | `apps/web/app/components/attendance-corrections/attendance-correction-panel.tsx`:29 | Raising a correction against the record the employee is already reading. |
| `ChartLegend` | component | 1 | `apps/web/app/components/charts/chart-chrome.tsx`:301 | The legend. A list, not a row of divs, because it is a list — and because that is what lets a screen reader announce how many series there are before reading them. |
| `GeofenceMap` | component | 1 | `apps/web/app/components/location/geofence-map.tsx`:37 | A minimal slippy map: raster tiles, one pin, one radius circle. |
| `InboxWorkTable` | component | 1 | `apps/web/app/components/inbox/inbox-work-table.tsx`:25 | The unified work queue. |
| `InheritedOptionChoices` | component | 1 | `apps/web/app/components/runtime/inherited-setting-control.tsx`:132 | The radio group an overridden value itself is chosen with. |
| `InheritedSettingControl` | component | 1 | `apps/web/app/components/runtime/inherited-setting-control.tsx`:18 | "Use the inherited value" versus "Override here", made explicit. |
| `LocationGeofencePicker` | component | 1 | `apps/web/app/components/location/location-geofence-picker.tsx`:51 | Pin, geofence circle and radius, as one control. |
| `ModuleShareDialog` | component | 1 | `apps/web/app/components/runtime/module-share-dialog.tsx`:12 | Escape did nothing here and `aria-labelledby` named nothing; the read-only link input carried no accessible name at all. |
| `SessionExpiredDialog` | component | 1 | `apps/web/app/components/feedback/session-expired-dialog.tsx`:16 | This had no dialog semantics, no focus containment and no Escape at all — which for this one is partly deliberate: there is nothing behind it the user can usefully do. |
| `WorkspaceEnvironmentBanner` | component | 1 | `apps/web/app/components/workspace-environment-banner.tsx`:38 | A persistent marker on non-production workspaces. |
| `CommandRequestError` | component | 0 | `apps/web/lib/runtime/command-failure-message.ts`:77 | An adapter's failed request, carrying the response it failed with. |
| `WorkspaceContextLabel` | component | 0 | `apps/web/app/components/workspace-environment-banner.tsx`:66 | The workspace label for the app shell. |
| `useFormattingContext` | function | 112 | `apps/web/app/components/filters/use-formatting-context.ts`:28 | The tenant's formatting context, safe to use during render. |
| `withRouteCustomFields` | function | 21 | `apps/web/lib/runtime/custom-fields-server.ts`:63 | A generic record page's runtime, with its tenant's custom fields merged in. |
| `useDialogBehavior` | function | 16 | `apps/web/app/components/ui/dialog.tsx`:130 | The behaviour half of {@link Dialog}, on its own. |
| `useSideToast` | function | 12 | `apps/web/app/components/notifications/use-side-toast.tsx`:19 | Local toast state plus the element that renders it. |
| `formatChartValue` | function | 10 | `apps/web/app/components/charts/chart-format.ts`:47 | Render one measured number the way the tenant has asked for numbers to be rendered. |
| `hasChartData` | function | 8 | `apps/web/app/components/charts/chart-types.ts`:97 | `true` when there is nothing to draw: no series, or every series empty. |
| `tenantToday` | function | 8 | `apps/web/app/components/filters/period.ts`:237 | The calendar date it is *right now, where the tenant is*. |
| `toClaimRuntimeRecord` | function | 7 | `apps/web/lib/runtime/modules/claims-runtime-specs.ts`:528 | The claim API nests the employee and each line's type and subtype; the list columns, the record header and the line-item subgrid all read flat names. |
| `customFieldErrors` | function | 6 | `apps/web/lib/runtime/custom-fields.ts`:164 | BUG-3697 — the API reports a custom field's error as `details["customFields.<field>"]`; on a form the field is `<field>`. |
| `customFieldValues` | function | 6 | `apps/web/lib/runtime/custom-fields.ts`:179 | The `customFields` object the API attached to a record, or {}. |
| `pointAccessibleLabel` | function | 6 | `apps/web/app/components/charts/chart-format.ts`:176 | The accessible name for a single plotted point — the BUG-2148 countermeasure. |
| `seriesColor` | function | 6 | `apps/web/app/components/charts/chart-tokens.ts`:62 | Colour for the series (or slice) at `index`, wrapping when there are more series than colours. |
| `withCustomFieldValues` | function | 5 | `apps/web/lib/runtime/custom-fields.ts`:196 | A record with its custom field values lifted to the top level, where the form and the list read every field by its logical name. |
| `activateOnKey` | function | 4 | `apps/web/app/components/charts/chart-chrome.tsx`:392 | Keyboard activation for a plotted point. |
| `analyticsFilterHref` | function | 4 | `apps/web/app/components/filters/analytics-search-params.ts`:207 | Build an href, omitting the `?` when there is nothing to put after it — `/reports/attendance?` is an ugly URL that also breaks naive link equality checks in navigation highlighting. |
| `applyAnalyticsFilters` | function | 4 | `apps/web/app/components/filters/analytics-search-params.ts`:149 | Apply changes to a query string, returning a new one. |
| `buildCustomModuleRuntime` | function | 4 | `apps/web/lib/runtime/custom-modules/custom-module-runtime.ts`:314 | The runtime context a custom-module route renders with. |
| `defaultPrimaryNameFieldForEntity` | function | 4 | `apps/web/lib/runtime/modules/entity-primary-name-field.ts`:18 | The primary display field for an entity a lookup can point at. |
| `filterEmployeeFormTabsByPlan` | function | 4 | `apps/web/lib/runtime/modules/employee-plan-tabs.ts`:29 | Removes the tabs of features the plan does not include. |
| `linearScale` | function | 4 | `apps/web/app/components/charts/chart-geometry.ts`:67 | A linear mapping from a data domain onto a pixel range. |
| `pointActionAccessibleLabel` | function | 4 | `apps/web/app/components/charts/chart-format.ts`:212 | The accessible name for an interactive point. |
| `readAnalyticsFilters` | function | 4 | `apps/web/app/components/filters/analytics-search-params.ts`:115 | Read the recognised filters out of a URL, ignoring everything else. |
| `seriesExtent` | function | 4 | `apps/web/app/components/charts/chart-geometry.ts`:1197 | The `[min, max]` across every point of every series, always including zero. |
| `buildLinePath` | function | 3 | `apps/web/app/components/charts/chart-geometry.ts`:552 | An SVG `d` for a polyline through `points`, in data space, mapped by the given scales. |
| `computeShares` | function | 3 | `apps/web/app/components/charts/chart-geometry.ts`:876 | Percentage shares that add up. |
| `createDebouncedCallback` | function | 3 | `apps/web/lib/runtime/lookup-search.ts`:64 | A debounced wrapper around a callback that takes a single string. |
| `formatPeriodLabel` | function | 3 | `apps/web/app/components/filters/period.ts`:507 | A period, written out for a person, in the tenant's date format. |
| `isVisibleByRules` | function | 3 | `apps/web/lib/runtime/visibility.resolver.ts`:57 | True when every rule passes. |
| `loadLookupOptions` | function | 3 | `apps/web/lib/runtime/custom-lookup-options.ts`:132 | Loads a lookup's options from its target's list endpoint. |
| `niceTicks` | function | 3 | `apps/web/app/components/charts/chart-geometry.ts`:160 | Axis ticks a person would have chosen: round steps, covering `[min, max]`, roughly `count` of them. "Roughly" is honest — the returned length is usually `count` or `count + 1` and is never forced, because forcing an exact count is what produces axes labelled 0, 23.75, 47.5, 71.25, 95. |
| `resolveComparison` | function | 3 | `apps/web/app/components/filters/period.ts`:429 | The window a period should be measured against. |
| `resolvePeriod` | function | 3 | `apps/web/app/components/filters/period.ts`:329 | Turn a preset into a concrete inclusive date range. |
| `resolvePlotArea` | function | 3 | `apps/web/app/components/charts/chart-geometry.ts`:229 | The drawable rectangle inside a viewBox once axis gutters are removed. |
| `useChartIdPrefix` | function | 3 | `apps/web/app/components/charts/chart-chrome.tsx`:51 | A stable, per-instance id prefix for SVG defs. |
| `buildApprovalRecord` | function | 2 | `apps/web/app/components/approvals/approval-record.ts`:15 | One approval, flattened into the shape the runtime record page reads. |
| `buildAreaPath` | function | 2 | `apps/web/app/components/charts/chart-geometry.ts`:592 | The same shape, closed down to a baseline so it can be filled. |
| `collapseToTopN` | function | 2 | `apps/web/app/components/charts/chart-geometry.ts`:791 | Sort descending and roll everything past the first `limit` into one bucket. |
| `customFieldsPayload` | function | 2 | `apps/web/lib/runtime/custom-fields.ts`:209 | Form values → the `customFields` part of a save, taken from the fields the runtime marked as custom — never guessed from key shapes, so a module whose own fields contain underscores is unaffected. |
| `formatShare` | function | 2 | `apps/web/app/components/charts/chart-format.ts`:98 | A proportion, rendered. |
| `formatShares` | function | 2 | `apps/web/app/components/charts/chart-format.ts`:140 | A whole breakdown's shares, rendered with one shared rounding rule. |
| `periodLengthInDays` | function | 2 | `apps/web/app/components/filters/period.ts`:404 | Inclusive day count. A single-day period is 1, never 0. |
| `readMfaError` | function | 2 | `apps/web/app/components/security/mfa-panels.tsx`:309 | Reads `message` from a JSON error body, whatever shape the proxy used. |
| `resolvableLookupTarget` | function | 2 | `apps/web/lib/runtime/custom-lookup-options.ts`:65 | The lookup target this module resolves for a field: always for a custom field, and for any lookup when the page's own adapter has no resolver (a custom module's fields). |
| `supportedCustomFields` | function | 2 | `apps/web/lib/runtime/custom-fields.ts`:48 | A lookup whose target has no list source here would render a dropdown that can never fill; it is left off rather than shown empty. |
| `validateDraft` | function | 2 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:206 | Checks a draft before it is sent. |
| `activeAnalyticsFilterCount` | function | 1 | `apps/web/app/components/filters/analytics-search-params.ts`:196 | How many scope filters are narrowing the data. |
| `buildCreateClaimPayload` | function | 1 | `apps/web/lib/runtime/modules/claim-editor.ts`:51 | `CreateClaimRequestDto` never accepts an empty optional string — omit it. |
| `buildLineItemPayload` | function | 1 | `apps/web/lib/runtime/modules/claim-editor.ts`:180 | `claimCurrencyCode` is always the claim request's own currency — every line must match it (`buildLineItemData` throws `BadRequestException` otherwise), so the form never lets the user pick a different one. |
| `buildQuickCreateValues` | function | 1 | `apps/web/lib/runtime/related-record-create-values.ts`:56 | The dialog's value map, in precedence order: declared inheritance from the parent, then the record being edited, then whatever the user has typed, then the parent foreign key — which is not the user's to change. |
| `buildSubgridQuickCreate` | function | 1 | `apps/web/lib/runtime/quick-create-metadata.ts`:23 | Quick-create metadata and the gate in front of it. |
| `buildUpdateClaimPayload` | function | 1 | `apps/web/lib/runtime/modules/claim-editor.ts`:84 | Only the fields the draft actually changed — `UpdateClaimRequestDto` fields are all optional, and `forbidNonWhitelisted` means every key sent must be one it declares, never a computed total or a status. |
| `buildWorkSiteAssignPayload` | function | 1 | `apps/web/lib/runtime/modules/employee-work-sites.ts`:112 | Body for `POST …/work-sites` (`AssignWorkSiteDto`). |
| `clearAnalyticsFilters` | function | 1 | `apps/web/app/components/filters/analytics-search-params.ts`:175 | Drop every filter this module owns, keeping anything it does not. |
| `commandContextSubtitle` | function | 1 | `apps/web/lib/runtime/command-context-labels.ts`:25 | A shift is only ever called a shift, and a work site only ever a work site. |
| `commandsForPlacement` | function | 1 | `apps/web/lib/runtime/command-catalog.ts`:191 | Commands that make sense on a given bar, for filtering the picker. |
| `commandsForPlan` | function | 1 | `apps/web/lib/runtime/command-plan-gate.ts`:27 | Works on a flat list or on any object whose values are command lists. |
| `composeDashboardNavItems` | function | 1 | `apps/web/lib/runtime/custom-modules/custom-module-navigation.ts`:96 | The full sidebar catalog: the fixed list with custom entries placed just before Settings (the administrative tail), or appended when there is no Settings entry. |
| `correctionChanges` | function | 1 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:530 | What a correction request is asking to change, and only that. |
| `donutArcs` | function | 1 | `apps/web/app/components/charts/chart-geometry.ts`:1119 | Arc paths for a donut, in input order. |
| `employeeCustomFieldsPayload` | function | 1 | `apps/web/lib/runtime/modules/employee-custom-fields.ts`:84 | Form values → the `customFields` part of a create or update payload. |
| `employeeCustomFieldValues` | function | 1 | `apps/web/lib/runtime/modules/employee-custom-fields.ts`:73 | Record → form values: the API returns them under `customFields`. |
| `emptyStateMessage` | function | 1 | `apps/web/app/components/data-table/utils.ts`:278 | Which empty state is true. |
| `fieldValidationErrorsAreVisible` | function | 1 | `apps/web/lib/runtime/command-failure-visibility.ts`:20 | Whether a failed command's field errors will actually appear somewhere the user can see them. |
| `filterToFormFields` | function | 1 | `apps/web/lib/runtime/related-record-create-values.ts`:76 | Drop anything the child form does not declare, which is what gets posted. |
| `funnelStages` | function | 1 | `apps/web/app/components/charts/chart-geometry.ts`:980 | Per-stage width and step-to-step conversion for a funnel. |
| `getResponsiveTabId` | function | 1 | `apps/web/app/components/runtime/responsive-runtime-tabs.tsx`:27 | BUG-3378 — id contract with the panel this strip controls. |
| `hasRequestedChange` | function | 1 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:478 | Whether a seeded draft actually asks for anything. |
| `isLookupResultTruncated` | function | 1 | `apps/web/lib/runtime/lookup-search.ts`:129 | Whether a lookup's result list should say it is incomplete. |
| `isReadOnlyLookupReferenceModule` | function | 1 | `apps/web/app/components/metadata/lookup-reference-route.ts`:54 | A destination whose selected value is rendered as `?reference=<value>` rather than `/<basePath>/<recordId>` — these settings screens navigate by the value itself (an ISO code, an IANA name), not a database id. |
| `isSafeModuleHref` | function | 1 | `apps/web/lib/runtime/module-href.ts`:13 | Whether a module command may navigate to `href`. |
| `lineItemToDraft` | function | 1 | `apps/web/lib/runtime/modules/claim-editor.ts`:215 | An existing line item, as the values an edit-in-place form starts from. |
| `mapEmployeeWorkSiteRows` | function | 1 | `apps/web/lib/runtime/modules/employee-work-sites.ts`:40 | Maps `GET …/work-sites` (`listEmployeeWorkSites`) to subgrid rows. |
| `mapPublishedForm` | function | 1 | `apps/web/lib/runtime/modules/standard-module-route-helpers.ts`:131 | Exported so the custom-module runtime (BUG-3494) turns a published form layout into FormMetadata through this one mapping rather than a second copy that would drift from what system modules render. |
| `omitPrimaryLocationFromEmployeeUpdate` | function | 1 | `apps/web/lib/runtime/modules/employee-work-sites.ts`:130 | ADR-0014 — the employee update request never carries `locationId`: the primary site changes only through Make primary. |
| `otherBucketLabel` | function | 1 | `apps/web/app/components/charts/chart-tokens.ts`:166 | The bucket's label carries the count, because "Other" alone hides whether the reader is looking at two rolled-up rows or two hundred. |
| `pickQuery` | function | 1 | `apps/web/app/components/inbox/inbox-query.ts`:12 | Only the named parameters, first value each. |
| `postEmployeeAction` | function | 1 | `apps/web/lib/runtime/modules/employee-account-actions.ts`:79 | POSTs an employee account action and throws a failure that keeps the response's status and envelope (see `CommandRequestError`), so an expected refusal is classified as one. |
| `resolveAnalyticsPeriod` | function | 1 | `apps/web/app/components/filters/analytics-search-params.ts`:236 | The single interpretation of a URL's period, used by both the filter bar and whatever loads the data. |
| `resolveCommandFailureMessage` | function | 1 | `apps/web/lib/runtime/command-failure-message.ts`:116 | The one line a user reads when a runtime command fails. |
| `resolveCustomModuleRouteTitle` | function | 1 | `apps/web/lib/runtime/custom-modules/custom-module-navigation.ts`:45 | The heading of a custom-module route: the module's own name. |
| `resolveHierarchyCardPosition` | function | 1 | `apps/web/lib/runtime/modules/employee-hierarchy-tree.ts`:97 | Where the card goes, in viewport coordinates, so no scroll container can clip it: below the node when it fits, above when it does not, and always clamped inside the viewport's margins. |
| `resolveHierarchyTapIntent` | function | 1 | `apps/web/lib/runtime/modules/employee-hierarchy-tree.ts`:77 | What activating a node does. |
| `resolveInheritedParentValues` | function | 1 | `apps/web/lib/runtime/related-record-create-values.ts`:35 | The subset of a parent record a subgrid has declared its children inherit. |
| `resolveLookupReferenceRoute` | function | 1 | `apps/web/app/components/metadata/lookup-reference-route.ts`:31 | ITEM-0163 / ITEM-0172 — replaces `LOOKUP_REFERENCE_ROUTES`, a flat, exact-string, hand-maintained allowlist that silently produced no link at all for anything it did not name. |
| `resolveSectionColumnClass` | function | 1 | `apps/web/lib/runtime/form-layout-grid.ts`:58 | ITEM-0184 (H10) — how many columns a record's sections sit in, per breakpoint. |
| `resolveVisibleSelectedOption` | function | 1 | `apps/web/lib/runtime/lookup-search.ts`:107 | Which option should render as "selected" this render. |
| `seedDraftFromEntry` | function | 1 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:454 | A draft that opens showing what the record already says. |
| `serverSearchHref` | function | 1 | `apps/web/app/components/data-table/utils.ts`:293 | BUG-3176. In server mode the search box has to reach the backend: the rows on screen are one page of a larger result, so filtering them locally can only ever find matches that happen to be on the current page. |
| `serverViewKey` | function | 1 | `apps/web/lib/runtime/custom-modules/custom-module-runtime.ts`:192 | The key to send the API for the active view, or undefined when the view is not one the tenant published (the synthetic "all" list of a module published with no views). |
| `stackedExtent` | function | 1 | `apps/web/app/components/charts/chart-geometry.ts`:759 | The `[min, max]` a stacked chart's value axis must cover. |
| `stackSeries` | function | 1 | `apps/web/app/components/charts/chart-geometry.ts`:686 | Turn parallel series into cumulative segments, one column per point key. |
| `suggestedGranularity` | function | 1 | `apps/web/app/components/filters/period.ts`:489 | The bucket size a period should be charted at. |
| `summarizeChartShape` | function | 1 | `apps/web/app/components/charts/chart-format.ts`:256 | A one-line summary of what a chart contains, for the caption beneath it. |
| `timestampFieldFor` | function | 1 | `apps/web/lib/runtime/related-subgrid-rows.ts`:40 | ITEM-0184 (C4) — a column with no field metadata printed its raw value, so the Assign Roles tab's "Assigned On" read `2026-09-12T22:36:04.512Z`. |
| `toLocalDateTimeInput` | function | 1 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:399 | An ISO instant as a `datetime-local` input value, in the viewer's own zone. |
| `validateLineItemDraft` | function | 1 | `apps/web/lib/runtime/modules/claim-editor.ts`:147 | Mirrors the server checks a line-item save will make (`buildLineItemData` in `claims.service.ts`) so the user sees the same rejection before a round trip rather than after one. |
| `visibleRowActions` | function | 1 | `apps/web/lib/runtime/related-subgrid-rows.ts`:19 | ITEM-0179 — the declared row actions this viewer may run on this row. |
| `withCustomFields` | function | 1 | `apps/web/lib/runtime/custom-fields.ts`:222 | Entity and forms of a runtime bundle, with the custom fields merged in. |
| `withCustomFieldSection` | function | 1 | `apps/web/lib/runtime/custom-fields.ts`:110 | A form that already places a custom field (the tenant laid it out in the form designer) is left alone for that field; any field no section places is added to one section on the first field tab, so a published field is never invisible just because nobody opened the designer. |
| `bucketByPeriod` | function | 0 | `apps/web/app/components/charts/chart-geometry.ts`:454 | Group dated measurements into calendar buckets, summing each bucket. |
| `buildClaimCreateBody` | function | 0 | `apps/web/lib/runtime/modules/claims-data.adapter.ts`:88 | The create body: `CreateClaimRequestDto`'s fields, and nothing else. |
| `buildClaimUpdateBody` | function | 0 | `apps/web/lib/runtime/modules/claims-data.adapter.ts`:101 | The update body: only the `UpdateClaimRequestDto` fields that differ from the claim as loaded. |
| `buildCustomModuleForms` | function | 0 | `apps/web/lib/runtime/custom-modules/custom-module-runtime.ts`:266 | The module's published forms as FormMetadata, through the same mapping system modules use. |
| `closeListboxOnEscape` | function | 0 | `apps/web/app/components/ui/form-control.tsx`:194 | BUG-3495 — Escape inside an open listbox closes the listbox, not the dialog around it. |
| `donutLegendItems` | function | 0 | `apps/web/app/components/charts/donut-chart.tsx`:185 | Legend entries for a donut, in the same order and with the same bucketing the chart used. |
| `entryAttendanceDate` | function | 0 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:384 | The day the record belongs to, as YYYY-MM-DD. |
| `fieldsFor` | function | 0 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:100 | The fields a given correction type actually uses. |
| `formatTimeBucketLabel` | function | 0 | `apps/web/app/components/charts/chart-format.ts`:230 | A time bucket's axis label, in the tenant's date format where that is meaningful. |
| `formatValue` | function | 0 | `apps/web/app/components/dashboard/dashboard-widget-renderer.tsx`:540 | Exported only for `dashboard-widget-formatting.spec.ts` — `apps/web` has no jsdom, so this is the widest surface this app's jest can reach directly rather than reading the source for a string. |
| `inferCorrectionType` | function | 0 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:435 | The correction this record most likely needs. |
| `isClaimFormEditable` | function | 0 | `apps/web/lib/runtime/modules/claim-editor.ts`:26 | Whether the claim form takes input: always for a claim not yet created (it has no status), otherwise only while it is a draft. |
| `loadCustomFieldDefinitions` | function | 0 | `apps/web/lib/runtime/custom-fields-server.ts`:56 | A failure leaves the page as it was before custom fields existed rather than failing it: nothing built into the module depends on them. |
| `lookupLabel` | function | 0 | `apps/web/lib/runtime/custom-lookup-options.ts`:98 | A row's label: the target's own name field first, then the common ones. |
| `lookupNeedsHydration` | function | 0 | `apps/web/app/components/metadata/runtime-metadata-form-renderer.tsx`:1565 | Whether a lookup field needs its option list fetched. |
| `lookupSourcePath` | function | 0 | `apps/web/lib/runtime/custom-lookup-options.ts`:53 | Where a target's records are listed. |
| `normalizeRange` | function | 0 | `apps/web/app/components/filters/period.ts`:298 | Put a pair of dates the right way round. |
| `parseAmountInput` | function | 0 | `apps/web/lib/runtime/modules/claim-editor.ts`:130 | `null` when the input is blank or not a finite number — never `NaN`. |
| `polarToCartesian` | function | 0 | `apps/web/app/components/charts/chart-geometry.ts`:1046 | Polar to Cartesian in SVG's coordinate space: `y` grows downward, so a clockwise sweep from twelve o'clock is `(cx + r·sin a, cy − r·cos a)`. |
| `readClaimRejectReason` | function | 0 | `apps/web/lib/runtime/modules/claims-data.adapter.ts`:116 | The reject reason the dialog collected, or null when it is too short. |
| `readFieldErrorNames` | function | 0 | `apps/web/lib/runtime/command-failure-visibility.ts`:39 | Field names from either supported error shape, at the root or under `details`. |
| `resolveNextTabIndex` | function | 0 | `apps/web/app/components/runtime/responsive-runtime-tabs.tsx`:44 | The roving-tabindex arrow-key math, pulled out as a pure function so the wrap-around and Home/End cases have a regression test that does not need a rendered DOM (`apps/web`'s jest has no jsdom — see `jest.config.js`). |
| `resolveVisibleByRules` | function | 0 | `apps/web/lib/runtime/visibility.resolver.ts`:84 | Filters any list of rule-carrying items. |
| `sparklineAriaLabel` | function | 0 | `apps/web/app/components/charts/sparkline.tsx`:169 | A ready-made `ariaLabel` for the common case: a metric over a period. |
| `startOfWeek` | function | 0 | `apps/web/app/components/filters/period.ts`:468 | Start of the week containing `date`. |
| `truncateLabel` | function | 0 | `apps/web/app/components/charts/chart-chrome.tsx`:276 | SVG has no text overflow, so a long department name runs off the canvas and over the next chart. |
| `myClaimRuntimeSpec` | value | 5 | `apps/web/lib/runtime/modules/claims-runtime-specs.ts`:429 | Self-service. Read is claims.read-own; every write route under /me/claims is guarded by claims.create (see claims.controller.ts), which is why `update` and Submit name claims.create rather than claims.update. |
| `employeeAccountActionCommands` | value | 1 | `apps/web/lib/runtime/modules/employee-account-actions.ts`:11 | The employee record's account actions — Reset Password and Send Invitation. |
| `ThemeApplier` | value | 1 | `apps/web/app/components/theme/theme-applier.tsx`:18 | Re-asserts the user's theme after hydration, everywhere in the app. |
| `CHART_FOCUSABLE_CLASS` | constant | 4 | `apps/web/app/components/charts/chart-chrome.tsx`:408 | The focus ring for an in-SVG target. |
| `CHART_VIEWBOX_WIDTH` | constant | 3 | `apps/web/app/components/charts/chart-chrome.tsx`:39 | The nominal drawing width. |
| `LOOKUP_SEARCH_DEBOUNCE_MS` | constant | 3 | `apps/web/lib/runtime/lookup-search.ts`:13 | How long to wait after the last keystroke before issuing a search request. |
| `MAX_CHART_SLICES` | constant | 3 | `apps/web/app/components/charts/chart-tokens.ts`:157 | Beyond seven slices a ranked proportion chart stops ranking anything: the tail is a row of indistinguishable slivers and the legend is longer than the chart. |
| `PERIOD_PRESET_OPTIONS` | constant | 3 | `apps/web/app/components/filters/period.ts`:90 | Labels for the preset dropdown. "This month", "This quarter" and "Year to date" are *to date* — they end today, not at the end of the calendar period. |
| `CUSTOM_RECORDS_READ_PERMISSION` | constant | 2 | `apps/web/lib/runtime/custom-modules/custom-module-navigation.ts`:26 | Derived, not catalogued: the API builds this key from the `custom-records` READ matrix privilege (`auth-access.service.ts`). |
| `EMPLOYEE_WORK_SITES_RELATIONSHIP` | constant | 2 | `apps/web/lib/runtime/modules/employee-work-sites.ts`:14 | ITEM-0179 / ADR-0014 — an employee's authorised work sites as rows of the standard related-records subgrid, on a Work Sites tab. |
| `ENTITY_LOOKUP_PAGE_SIZE` | constant | 2 | `apps/web/lib/runtime/lookup-search.ts`:21 | The page size sent for an entity-backed lookup once a search or an explicit fetch is issued. |
| `MISSING_VALUE_TEXT` | constant | 2 | `apps/web/app/components/charts/chart-format.ts`:38 | What a missing or unmeasurable number reads as. |
| `ACCOUNT_SECURITY_ANCHOR` | constant | 1 | `apps/web/app/components/security/account-security-anchor.ts`:12 | Where a signed-in user manages their own two-factor authentication. |
| `CHART_GRID_OPACITY` | constant | 1 | `apps/web/app/components/charts/chart-tokens.ts`:192 | Axis, gridline and baseline strokes. |
| `CHART_PATTERN_OVERLAY` | constant | 1 | `apps/web/app/components/charts/chart-tokens.ts`:203 | The hatch drawn over a series colour to give it a shape as well as a hue. |
| `CLAIM_EDITABLE_STATUS` | constant | 1 | `apps/web/lib/runtime/modules/claim-editor.ts`:15 | Pure logic for the claim request editor (TASK-0036) — payload building, line-item normalisation and editability, kept out of the client component so it can run under this app's node-only jest (see jest.config.js's own comment: no jsdom, so anything worth asserting on has to be plain functions). |
| `CLAIM_REJECT_REASON_MIN_LENGTH` | constant | 1 | `apps/web/lib/runtime/modules/claims-runtime-specs.ts`:81 | The bespoke panel disabled Reject until the reason had three characters. |
| `COMMAND_ICON_CHOICES` | constant | 1 | `apps/web/lib/runtime/command-catalog.ts`:205 | Icons offered in the picker. |
| `COMMAND_PLACEMENTS` | constant | 1 | `apps/web/lib/runtime/command-catalog.ts`:22 | Where an action bar shows up, in the words someone configuring it would use. "Scope" on its own told an administrator nothing about whether they were editing the toolbar above a list, the one on an open record, or the menu that appears once rows are ticked. |
| `MAX_OVERTIME_MINUTES` | constant | 1 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:297 | A day's worth. Beyond this the request is a data-entry error, not overtime. |
| `MIN_VISIBLE_SHARE_PERCENT` | constant | 1 | `apps/web/app/components/charts/chart-tokens.ts`:183 | A slice worth 0.04% of the total is worth nothing at all on screen, but a zero-width bar reads as missing data rather than as a small value. |
| `OTHER_BUCKET_KEY` | constant | 1 | `apps/web/app/components/charts/chart-tokens.ts`:160 | Reserved key for the rolled-up tail. |
| `REQUESTABLE_WORK_MODES` | constant | 1 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:42 | Modes a single correction may request. |
| `SCOPE_FILTER_PARAMS` | constant | 1 | `apps/web/app/components/filters/analytics-search-params.ts`:64 | The organisational narrowing parameters, as distinct from the period and the grouping. |
| `VALUELESS_FILTER_OPERATORS` | constant | 1 | `apps/web/app/components/data-table/types.ts`:31 | Operators that compare nothing, so the value input is hidden for them. |
| `ANALYTICS_FILTER_PARAMS` | constant | 0 | `apps/web/app/components/filters/analytics-search-params.ts`:38 | The parameter names, as a fixed contract. |
| `AREA_CHART_MARGINS` | constant | 0 | `apps/web/app/components/charts/area-chart.tsx`:43 | A trend with the volume under it filled in. |
| `BAR_CHART_MARGINS` | constant | 0 | `apps/web/app/components/charts/bar-chart.tsx`:46 | Vertical bars, grouped or stacked. |
| `CHART_PATTERN_GEOMETRIES` | constant | 0 | `apps/web/app/components/charts/chart-tokens.ts`:93 | BUG-2148 — severity was conveyed by colour alone and hidden from assistive technology. |
| `CHART_SERIES_COLORS` | constant | 0 | `apps/web/app/components/charts/chart-tokens.ts`:44 | The one palette every chart in the Reports & Analytics workspace draws from. |
| `CLAIM_CANCEL_BLOCKED_STATUSES` | constant | 0 | `apps/web/lib/runtime/modules/claims-runtime-specs.ts`:65 | Statuses past which a claim can no longer be cancelled or rejected. |
| `CLAIM_STATUSES` | constant | 0 | `apps/web/lib/runtime/modules/claims-runtime-specs.ts`:37 | Claims as runtime modules — EXECPLAN-0044 wave 2. |
| `COMMAND_FEATURE_KEYS` | constant | 0 | `apps/web/lib/runtime/command-plan-gate.ts`:12 | Commands whose destination belongs to a paid feature (DP-QA-004 follow-up). |
| `CURRENT_USER_TOKEN` | constant | 0 | `apps/web/lib/runtime/custom-modules/custom-module-runtime.ts`:95 | View filter values the API stores as tokens. |
| `CUSTOM_MODULE_ROUTE_BASE` | constant | 0 | `apps/web/lib/runtime/custom-modules/custom-module-navigation.ts`:19 | Sidebar entries for published custom modules (BUG-3494 / ADR-0016). |
| `DEFAULT_WEEK_STARTS_ON` | constant | 0 | `apps/web/app/components/charts/chart-geometry.ts`:345 | `weekStartsOn` is a parameter and not a constant on purpose. |
| `DEFAULT_WEEK_STARTS_ON` | constant | 0 | `apps/web/app/components/filters/period.ts`:130 | Sunday. This product's default weekend is **Friday/Saturday**, so the working week begins on Sunday and not on Monday. |
| `EMPLOYEE_TAB_FEATURE_KEYS` | constant | 0 | `apps/web/lib/runtime/modules/employee-plan-tabs.ts`:13 | The plan feature each employee-record tab belongs to (DP-QA-015). |
| `LINE_CHART_MARGINS` | constant | 0 | `apps/web/app/components/charts/line-chart.tsx`:36 | A trend over time. A thin renderer: every number on screen was computed by `chart-geometry.ts` and every string was formatted by `chart-format.ts`, both of which are covered by specs. |
| `SMALL_REFERENCE_LOOKUP_ENTITIES` | constant | 0 | `apps/web/lib/runtime/lookup-search.ts`:32 | Small, effectively-fixed reference sets that already fit inside one unfiltered page today (BUG-3376's "Small reference sets should keep the cheap prefetch path, chosen by the spec rather than by accident"). |
| `VisibilityRule` | type | 5 | `apps/web/lib/runtime/visibility.resolver.ts`:27 | One place to ask "should this person see this". |
| `ChartValueFormat` | type | 3 | `apps/web/app/components/charts/chart-types.ts`:50 | How a raw number should read once it reaches a person. |
| `ApprovalDetailResponse` | type | 2 | `apps/web/app/components/approvals/approval-types.ts`:78 | `GET /approvals/:id` wraps its payload in `item`; `GET /approvals` does not wrap its list. |
| `ChartGranularity` | type | 2 | `apps/web/app/components/charts/chart-types.ts`:85 | Time bucketing granularity for `bucketByPeriod`. |
| `ChartSeries` | type | 2 | `apps/web/app/components/charts/chart-types.ts`:35 | A named run of points. |
| `ModuleViewSelectorConfig` | type | 2 | `apps/web/app/components/runtime/module-view-selector.tsx`:48 | The server-side shape pages pass through; kept for callers that build it. |
| `AttendanceEntrySeed` | type | 1 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:347 | The attendance record a correction can be seeded from. |
| `ChartPoint` | type | 1 | `apps/web/app/components/charts/chart-types.ts`:27 | One measured value. `key` identifies the point for React keys, drill-down and stacking across series; it is a record id or a stable slug, never a display string. |
| `CommandFailureContract` | type | 1 | `apps/web/lib/runtime/command-failure-message.ts`:22 | What a failed runtime command means, read out of whatever the adapter threw. |
| `InboxWorkItem` | type | 1 | `apps/web/app/components/inbox/inbox-types.ts`:33 | One row of the unified work queue (`GET /inbox/work`), composed server-side. |
| `ModuleViewType` | type | 1 | `apps/web/app/components/runtime/module-view-selector.tsx`:15 | The one view selector. |
| `AnalyticsScopeFilter` | type | 0 | `apps/web/app/components/filters/analytics-filter-bar.tsx`:39 | The filter bar for every analytics screen. |
| `AnalyticsSearchParamsInput` | type | 0 | `apps/web/app/components/filters/analytics-search-params.ts`:79 | Next's `searchParams` prop, or a real `URLSearchParams`, or a query string. |
| `ApprovalDecisionCapability` | type | 0 | `apps/web/app/components/approvals/approval-types.ts`:7 | What the caller may do with one approval, decided by the API from the module that raised it, the caller's permissions in that module, and whether the pending step is theirs. |
| `AudienceOption` | type | 0 | `apps/web/app/components/runtime/visibility-rules-editor.tsx`:24 | One editor for audience rules, shared by every designer that gates a surface. |
| `BaseChartProps` | type | 0 | `apps/web/app/components/charts/chart-types.ts`:63 | Props shared by every chart component in this directory. |
| `ChartFrameProps` | type | 0 | `apps/web/app/components/charts/chart-frame.tsx`:40 | The wrapper that makes a chart a complete thing rather than a picture. |
| `CollapsedPoint` | type | 0 | `apps/web/app/components/charts/chart-geometry.ts`:773 | ------------------------------------------------------- ranked proportions |
| `CommandContextSource` | type | 0 | `apps/web/lib/runtime/command-context-labels.ts`:14 | Labels for the context line a command surface shows above its form. |
| `CommandFailureKind` | type | 0 | `apps/web/lib/runtime/command-failure-classification.ts`:23 | Whether a failed command is the product refusing, or the product breaking. |
| `CommandPlacementKey` | type | 0 | `apps/web/lib/runtime/command-catalog.ts`:9 | The commands an action bar can carry, and where a bar can appear. |
| `ComparisonSelectorProps` | type | 0 | `apps/web/app/components/filters/comparison-selector.tsx`:31 | What the current period is measured against. |
| `CorrectionOriginals` | type | 0 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:361 | The values the record already holds, as the correction form's own vocabulary. |
| `CorrectionType` | type | 0 | `apps/web/app/components/attendance-corrections/correction-form-fields.ts`:15 | Which fields a correction type needs, and what makes a request valid. |
| `CustomModuleFieldDefinition` | type | 0 | `apps/web/lib/runtime/custom-modules/custom-module-runtime.ts`:35 | Turns a published custom module definition (`GET /metadata/custom-modules/:key`) into the same `StandardModuleRuntimeSpec` system modules declare by hand, so its screens are the standard runtime list and record pages and its writes go through the standard data adapter to `/api/data/<key>`. |
| `CustomModuleLoad` | type | 0 | `apps/web/lib/runtime/custom-modules/custom-module-api.ts`:15 | Server-side loaders for the custom-module routes (BUG-3494). |
| `DateRange` | type | 0 | `apps/web/app/components/filters/period.ts`:38 | Inclusive, `yyyy-MM-dd` at both ends. |
| `DateRangeFilterValue` | type | 0 | `apps/web/app/components/filters/date-range-filter.tsx`:32 | Preset first, custom dates second. |
| `DonutArc` | type | 0 | `apps/web/app/components/charts/chart-geometry.ts`:1029 | ------------------------------------------------------------------- donut |
| `DonutChartProps` | type | 0 | `apps/web/app/components/charts/donut-chart.tsx`:37 | A composition, as a ring. |
| `FunnelChartProps` | type | 0 | `apps/web/app/components/charts/funnel-chart.tsx`:26 | A pipeline, stage by stage. |
| `FunnelStage` | type | 0 | `apps/web/app/components/charts/chart-geometry.ts`:954 | ------------------------------------------------------------------ funnel |
| `GovernedInputRequest` | type | 0 | `apps/web/app/components/feedback/use-governed-input.tsx`:37 | Collect a governed value through the design system, instead of `window.prompt`. |
| `HierarchyCardState` | type | 0 | `apps/web/lib/runtime/modules/employee-hierarchy-tree.ts`:21 | BUG-3499 — the reporting hierarchy dialog's interaction rules, as pure functions so they can be tested without a DOM (`apps/web` jest has none). |
| `HorizontalBarListProps` | type | 0 | `apps/web/app/components/charts/horizontal-bar-list.tsx`:43 | Ranked proportions: "how is this split up, and what is at the top". |
| `InboxBulkPermissions` | type | 0 | `apps/web/app/components/inbox/inbox-table.tsx`:21 | Which bulk actions the caller may offer. |
| `Point2D` | type | 0 | `apps/web/app/components/charts/chart-geometry.ts`:33 | Every calculation a chart in this directory performs, with no React in sight. |
| `QuickCreateSubmission` | type | 0 | `apps/web/lib/runtime/quick-create-metadata.ts`:130 | Whether a quick-create dialog may submit, and what to say when it may not. |
| `RuntimeErrorDisposition` | type | 0 | `apps/web/app/components/errors/runtime-error-classification.ts`:16 | How the global client error handler treats an error the browser raised on its own (a window `error` event or an unhandled rejection), as opposed to a failed API call. |
| `RuntimeTabContentContext` | type | 0 | `apps/web/app/components/metadata/runtime-metadata-form-renderer.tsx`:86 | What a purpose-built tab body gets to work with. |
| `SegmentedControlOption` | type | 0 | `apps/web/app/components/ui/segmented-control.tsx`:17 | Extracted from the subscription Plans screen (BUG-3345) where it was a local, hand-rolled control painted in `bg-foreground` — the body-text colour — instead of the tenant brand accent. |
| `SparklineProps` | type | 0 | `apps/web/app/components/charts/sparkline.tsx`:31 | A trend at the size of a word. |
| `StackedSegment` | type | 0 | `apps/web/app/components/charts/chart-geometry.ts`:650 | ------------------------------------------------------------------ stacks |
| `TimeSeriesPoint` | type | 0 | `apps/web/app/components/charts/chart-geometry.ts`:247 | ------------------------------------------------------------ time buckets |

### Shared package — NOT the design system — `packages/ui`

Button, card and code only. This is not the design system and importing from it in an app is almost always wrong — use the app kit above.

_No documented exports found._

## Where this does not reach

- **Runtime registries are declarations, not components.** The admin command
  bar's contents come from `platform-module-registry.ts`, not from
  `ModuleActionBar` — the component renders what the registry declares. See
  `.agent/context/runtime-module-system.md` for that contract.
- **Bespoke screens are not kit.** A page component under a route group is
  outside these directories by design; this indexes what is meant to be reused.
- **Styling tokens are not here.** `.agent/context/ui-design-system.md` holds
  the theming boundary, the Tailwind v4 setup and the known exceptions.
