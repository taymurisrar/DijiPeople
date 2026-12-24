"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField, DateField, NumberField, SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatCalendarDate, formatDateTime } from "@/lib/formatting-context";
import { workRequest } from "../work/_lib/work-client";
import {
  EMPTY_FIELD,
  FIELD_TYPE_LABELS,
  STATUS_LABELS,
  buildAnswers,
  buildFormFields,
  rowFromField,
  type Answers,
  type CatalogItem,
  type FieldRow,
  type FieldType,
  type FormField,
  type ManagedRequest,
  type ManagedType,
  type MyRequest,
  type RequestDetail,
  type TypeForm,
} from "./catalogue-lib";

const RES = "service-catalog" as const;
const failure = (e: unknown) => (e instanceof Error ? e.message : "The request failed.");
type Ctx = ReturnType<typeof useFormattingContext>;

/**
 * What you can ask for and your own requests; for the people who run the catalogue, the place to shape it
 * (items, request types and their forms, the SLA policy and workflow each follows) and to see every
 * request. The API decides what is visible and validates every form.
 */
export function CatalogueBoard({ canManage }: { canManage: boolean }) {
  const context = useFormattingContext();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [mine, setMine] = useState<MyRequest[] | null>(null);
  const [managed, setManaged] = useState<CatalogItem<ManagedType>[] | null>(null);
  const [all, setAll] = useState<ManagedRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ id: string; manage: boolean } | null>(null);
  const [itemDialog, setItemDialog] = useState<CatalogItem<ManagedType> | "new" | null>(null);
  const [typeDialog, setTypeDialog] = useState<{ item: CatalogItem<ManagedType>; type: ManagedType | null } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const q = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
      setItems((await workRequest<{ items: CatalogItem[] }>(RES, `/items${q}`)).items);
      setMine((await workRequest<{ items: MyRequest[] }>(RES, "/requests/mine")).items);
      if (canManage) {
        setManaged((await workRequest<{ items: CatalogItem<ManagedType>[] }>(RES, "/manage/items")).items);
        setAll((await workRequest<{ items: ManagedRequest[] }>(RES, "/manage/requests")).items);
      }
    } catch (e) {
      setError(failure(e));
    }
  }, [canManage, query]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const cancel = async (id: string) => {
    setError(null);
    try {
      await workRequest(RES, `/requests/mine/${id}/cancel`, { method: "POST", body: {} });
      await load();
    } catch (e) {
      setError(failure(e));
    }
  };

  const when = (v: string | null) => (v ? formatDateTime(v, context) : "");

  const mineColumns: DataTableColumn<MyRequest>[] = [
    { key: "what", header: "Request", sortable: true, sortAccessor: (r) => r.typeName, searchAccessor: (r) => `${r.catalogItem.name} ${r.typeName}`, render: (r) => `${r.catalogItem.name}: ${r.typeName}` },
    { key: "when", header: "Submitted", render: (r) => when(r.submittedAt) },
    { key: "status", header: "Status", render: (r) => <StatusPill tone={r.status === "SUBMITTED" ? "warning" : "muted"}>{STATUS_LABELS[r.status]}</StatusPill> },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setViewing({ id: r.id, manage: false })} variant="secondary">
            View
          </Button>
          {r.status === "SUBMITTED" ? (
            <Button onClick={() => void cancel(r.id)} variant="secondary">
              Cancel request
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const itemColumns: DataTableColumn<CatalogItem<ManagedType>>[] = [
    { key: "name", header: "Item", sortable: true, sortAccessor: (i) => i.name, searchAccessor: (i) => i.name, render: (i) => i.name },
    { key: "category", header: "Category", render: (i) => i.category ?? "" },
    { key: "types", header: "Request types", render: (i) => i.types.map((t) => `${t.name}${t.isActive ? "" : " (retired)"}`).join(", ") },
    { key: "visible", header: "Visibility", render: (i) => <StatusPill tone={i.isVisible ? "good" : "muted"}>{i.isVisible ? "Visible" : "Hidden"}</StatusPill> },
    {
      key: "actions",
      header: "Actions",
      render: (i) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setItemDialog(i)} variant="secondary">
            Edit item
          </Button>
          <Button onClick={() => setTypeDialog({ item: i, type: null })} variant="secondary">
            Add request type
          </Button>
          {i.types.map((t) => (
            <Button key={t.id} onClick={() => setTypeDialog({ item: i, type: t })} variant="secondary">
              {`Edit ${t.name}`}
            </Button>
          ))}
        </div>
      ),
    },
  ];

  const allColumns: DataTableColumn<ManagedRequest>[] = [
    { key: "who", header: "Requested by", sortable: true, sortAccessor: (r) => r.requesterName ?? "", searchAccessor: (r) => `${r.requesterName ?? ""} ${r.typeName}`, render: (r) => r.requesterName ?? "" },
    { key: "what", header: "Request", render: (r) => `${r.catalogItem.name}: ${r.typeName}` },
    { key: "when", header: "Submitted", render: (r) => when(r.submittedAt) },
    { key: "status", header: "Status", render: (r) => <StatusPill tone={r.status === "SUBMITTED" ? "warning" : "muted"}>{STATUS_LABELS[r.status]}</StatusPill> },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <Button onClick={() => setViewing({ id: r.id, manage: true })} variant="secondary">
          Open request
        </Button>
      ),
    },
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void load()} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      <SectionCard title="Request a service">
        <div className="grid min-w-0 gap-4">
          <TextField label="Search the catalogue" onChange={setQuery} type="search" value={query} />
          {items ? (
            items.length === 0 ? (
              <EmptyState description="" title="Nothing matches." />
            ) : (
              <ul className="grid gap-3">
                {items.map((item) => (
                  <li className="grid gap-2 rounded-2xl border border-border p-4" key={item.id}>
                    <p className="font-semibold">{item.name}</p>
                    {item.description ? <p className="text-sm">{item.description}</p> : null}
                    <div className="flex flex-wrap gap-2">
                      {item.types.map((t) => (
                        <Button key={t.id} onClick={() => setRequesting(t.id)} variant="secondary">
                          {`Request ${t.name}`}
                        </Button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : !error ? (
            <div aria-busy="true" aria-label="Loading the catalogue" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
          ) : null}
        </div>
      </SectionCard>

      <SectionCard title="My requests">
        {mine ? (
          <DataTable columns={mineColumns} emptyState={<EmptyState description="" title="No requests yet." />} entityLogicalName="service-requests-mine" getRowKey={(r) => r.id} rows={mine} />
        ) : null}
      </SectionCard>

      {canManage ? (
        <>
          <SectionCard title="Manage the catalogue">
            <div className="grid min-w-0 gap-4">
              <div>
                <Button onClick={() => setItemDialog("new")}>New item</Button>
              </div>
              {managed ? (
                <DataTable columns={itemColumns} emptyState={<EmptyState description="" title="No items yet." />} entityLogicalName="service-catalog-items" getRowKey={(i) => i.id} rows={managed} />
              ) : null}
            </div>
          </SectionCard>
          <SectionCard title="All requests">
            {all ? (
              <DataTable columns={allColumns} emptyState={<EmptyState description="" title="No requests yet." />} entityLogicalName="service-requests-all" getRowKey={(r) => r.id} rows={all} />
            ) : null}
          </SectionCard>
        </>
      ) : null}

      {requesting ? (
        <RequestDialog
          onClose={() => setRequesting(null)}
          onDone={async () => {
            setRequesting(null);
            await load();
          }}
          typeId={requesting}
        />
      ) : null}
      {viewing ? <ViewDialog context={context} manage={viewing.manage} id={viewing.id} onClose={() => setViewing(null)} /> : null}
      {itemDialog ? (
        <ItemDialog
          existing={itemDialog === "new" ? null : itemDialog}
          onClose={() => setItemDialog(null)}
          onDone={async () => {
            setItemDialog(null);
            await load();
          }}
        />
      ) : null}
      {typeDialog ? (
        <TypeDialog
          item={typeDialog.item}
          onClose={() => setTypeDialog(null)}
          onDone={async () => {
            setTypeDialog(null);
            await load();
          }}
          type={typeDialog.type}
        />
      ) : null}
    </div>
  );
}

/** One form field in the shared form kit. The answers stay strings until the payload is built. */
function FieldInput({ field, value, onChange }: { field: FormField; value: string | boolean | undefined; onChange: (v: string | boolean) => void }) {
  const text = typeof value === "string" ? value : "";
  switch (field.type) {
    case "TEXTAREA":
      return <TextAreaField label={field.label} onChange={onChange} required={field.required} value={text} />;
    case "NUMBER":
      return <NumberField label={field.label} onChange={(n) => onChange(n === null ? "" : String(n))} required={field.required} value={text.trim() && Number.isFinite(Number(text)) ? Number(text) : null} />;
    case "DATE":
      return <DateField label={field.label} onChange={onChange} required={field.required} value={text} />;
    case "SELECT":
      return <SelectField label={field.label} onChange={onChange} options={(field.options ?? []).map((o) => ({ value: o, label: o }))} required={field.required} value={text} />;
    case "CHECKBOX":
      return <CheckboxField checked={value === true} label={field.label} onChange={onChange} />;
    default:
      return <TextField label={field.label} maxLength={field.maxLength} onChange={onChange} required={field.required} value={text} />;
  }
}

function RequestDialog({ typeId, onClose, onDone }: { typeId: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [form, setForm] = useState<TypeForm | null>(null);
  const [values, setValues] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    workRequest<TypeForm>(RES, `/types/${typeId}`)
      .then((f) => live && setForm(f))
      .catch((e) => live && setError(failure(e)));
    return () => {
      live = false;
    };
  }, [typeId]);

  const submit = async () => {
    if (!form) return;
    const built = buildAnswers(form.formFields, values);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest(RES, "/requests", { method: "POST", body: { typeId, answers: built.payload } });
      await onDone();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button disabled={!form} loading={busy} onClick={() => void submit()}>
            Submit request
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={form ? `${form.item.name}: ${form.name}` : "Request"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {form ? (
          <>
            {form.description ? <p className="text-sm">{form.description}</p> : null}
            {form.formFields.map((f) => (
              <FieldInput field={f} key={f.key} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} value={values[f.key]} />
            ))}
          </>
        ) : !error ? (
          <div aria-busy="true" aria-label="Loading the form" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
      </div>
    </Dialog>
  );
}

function ViewDialog({ id, manage, context, onClose }: { id: string; manage: boolean; context: Ctx; onClose: () => void }) {
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    workRequest<RequestDetail>(RES, manage ? `/manage/requests/${id}` : `/requests/mine/${id}`)
      .then((d) => live && setDetail(d))
      .catch((e) => live && setError(failure(e)));
    return () => {
      live = false;
    };
  }, [id, manage]);

  const show = (f: FormField, v: string | number | boolean | undefined) => {
    if (v === undefined) return "No answer";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (f.type === "DATE" && typeof v === "string") return formatCalendarDate(v, "day-year", context);
    return String(v);
  };

  return (
    <Dialog
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      title={detail ? `${detail.catalogItem.name}: ${detail.typeName}` : "Request"}
    >
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : detail ? (
        <div className="grid gap-3 text-sm">
          <p>{`${STATUS_LABELS[detail.status]}, submitted ${formatDateTime(detail.submittedAt, context)}${detail.requesterName ? ` by ${detail.requesterName}` : ""}.`}</p>
          <dl className="grid gap-2">
            {detail.formSnapshot.map((f) => (
              <div className="rounded-2xl border border-border p-3" key={f.key}>
                <dt className="font-semibold">{f.label}</dt>
                <dd>{show(f, detail.answers[f.key])}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <div aria-busy="true" aria-label="Loading the request" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
      )}
    </Dialog>
  );
}

function ItemDialog({ existing, onClose, onDone }: { existing: CatalogItem<ManagedType> | null; onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [category, setCategory] = useState(existing?.category ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [visible, setVisible] = useState(existing?.isVisible ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (name.trim().length < 2) {
      setError("Give the item a name.");
      return;
    }
    setBusy(true);
    setError(null);
    const body = { name: name.trim(), category: category.trim(), description: description.trim(), isVisible: visible };
    try {
      if (existing) await workRequest(RES, `/items/${existing.id}`, { method: "PATCH", body });
      else await workRequest(RES, "/items", { method: "POST", body });
      await onDone();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Save
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={existing ? "Edit item" : "New item"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Name" onChange={setName} required value={name} />
        <TextField label="Category" onChange={setCategory} value={category} />
        <TextAreaField label="Description" onChange={setDescription} value={description} />
        <CheckboxField checked={visible} label="Visible to everyone" onChange={setVisible} />
      </div>
    </Dialog>
  );
}

function TypeDialog({ item, type, onClose, onDone }: { item: CatalogItem<ManagedType>; type: ManagedType | null; onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState(type?.name ?? "");
  const [description, setDescription] = useState(type?.description ?? "");
  const [rows, setRows] = useState<FieldRow[]>(type ? type.formFields.map(rowFromField) : []);
  const [sla, setSla] = useState(type?.slaPolicyId ?? "");
  const [workflow, setWorkflow] = useState(type?.workflowId ?? "");
  const [active, setActive] = useState(type?.isActive ?? true);
  const [options, setOptions] = useState<{ slaPolicies: Array<{ id: string; name: string }>; workflows: Array<{ id: string; name: string }> }>({ slaPolicies: [], workflows: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setRow = (i: number, change: Partial<FieldRow>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...change } : r)));

  useEffect(() => {
    let live = true;
    workRequest<typeof options>(RES, "/manage/options")
      .then((o) => live && setOptions(o))
      .catch((e) => live && setError(failure(e)));
    return () => {
      live = false;
    };
  }, []);

  const submit = async () => {
    if (name.trim().length < 2) {
      setError("Give the request type a name.");
      return;
    }
    const fields = buildFormFields(rows);
    if (!fields.ok) {
      setError(fields.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (type) {
        await workRequest(RES, `/types/${type.id}`, {
          method: "PATCH",
          body: { name: name.trim(), description: description.trim(), formFields: fields.payload, slaPolicyId: sla || null, workflowId: workflow || null, isActive: active },
        });
      } else {
        await workRequest(RES, `/items/${item.id}/types`, {
          method: "POST",
          body: { name: name.trim(), description: description.trim(), formFields: fields.payload, ...(sla ? { slaPolicyId: sla } : {}), ...(workflow ? { workflowId: workflow } : {}) },
        });
      }
      await onDone();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };

  const typeOptions = (Object.keys(FIELD_TYPE_LABELS) as FieldType[]).map((t) => ({ value: t, label: FIELD_TYPE_LABELS[t] }));
  const none = { value: "", label: "None" };

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Save
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={type ? `Edit ${type.name}` : `Add request type to ${item.name}`}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Name" onChange={setName} required value={name} />
        <TextAreaField label="Description" onChange={setDescription} value={description} />
        <SelectField label="SLA policy" onChange={setSla} options={[none, ...options.slaPolicies.map((p) => ({ value: p.id, label: p.name }))]} value={sla} />
        <SelectField label="Workflow" onChange={setWorkflow} options={[none, ...options.workflows.map((w) => ({ value: w.id, label: w.name }))]} value={workflow} />
        {type ? <CheckboxField checked={active} label="Active" onChange={setActive} /> : null}
        {rows.map((r, i) => (
          <fieldset className="grid gap-3 rounded-2xl border border-border p-3" key={i}>
            <legend className="px-1 text-sm font-semibold">{`Field ${i + 1}`}</legend>
            <TextField label={`Field ${i + 1} key`} onChange={(v) => setRow(i, { key: v })} value={r.key} />
            <TextField label={`Field ${i + 1} label`} onChange={(v) => setRow(i, { label: v })} value={r.label} />
            <SelectField label={`Field ${i + 1} type`} onChange={(v) => setRow(i, { type: v as FieldType })} options={typeOptions} value={r.type} />
            {r.type === "SELECT" ? <TextAreaField label={`Field ${i + 1} options, one per line`} onChange={(v) => setRow(i, { options: v })} value={r.options} /> : null}
            <CheckboxField checked={r.required} label={`Field ${i + 1} required`} onChange={(v) => setRow(i, { required: v })} />
            <div>
              <Button onClick={() => setRows((all) => all.filter((_, j) => j !== i))} variant="secondary">
                {`Remove field ${i + 1}`}
              </Button>
            </div>
          </fieldset>
        ))}
        <div>
          <Button onClick={() => setRows((all) => [...all, EMPTY_FIELD])} variant="secondary">
            Add field
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
