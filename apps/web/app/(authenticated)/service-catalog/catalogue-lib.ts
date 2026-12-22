/*
 * WP-13.S4. The service catalogue on the client. The API decides what is visible, validates every form
 * and keeps every request to its requester; this holds the shapes, labels and the checks that give a
 * person a reason before the request is sent.
 */
export type FieldType = "TEXT" | "TEXTAREA" | "NUMBER" | "DATE" | "SELECT" | "CHECKBOX";

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  TEXT: "Short text",
  TEXTAREA: "Long text",
  NUMBER: "Number",
  DATE: "Date",
  SELECT: "Choice",
  CHECKBOX: "Tick box",
};

export type FormField = { key: string; label: string; type: FieldType; required: boolean; options?: string[]; maxLength?: number };

export type RequestTypeSummary = { id: string; name: string; description: string | null; revision: number };
export type ManagedType = RequestTypeSummary & {
  isActive: boolean;
  formFields: FormField[];
  slaPolicyId: string | null;
  workflowId: string | null;
};

export type CatalogItem<T = RequestTypeSummary> = {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  sortOrder: number;
  isVisible?: boolean;
  types: T[];
};

export type TypeForm = { id: string; name: string; description: string | null; revision: number; formFields: FormField[]; item: { id: string; name: string } };

export type MyRequest = { id: string; typeName: string; status: "SUBMITTED" | "CANCELLED"; submittedAt: string; catalogItem: { id: string; name: string } };
export type ManagedRequest = MyRequest & { requesterName: string | null };
export type RequestDetail = {
  id: string;
  typeName: string;
  typeRevision: number;
  status: "SUBMITTED" | "CANCELLED";
  submittedAt: string;
  cancelledAt: string | null;
  formSnapshot: FormField[];
  answers: Record<string, string | number | boolean>;
  catalogItem: { id: string; name: string };
  requesterName?: string | null;
};

export const STATUS_LABELS = { SUBMITTED: "Submitted", CANCELLED: "Cancelled" } as const;

export type Answers = Record<string, string | boolean>;

export type PayloadResult<T> = { ok: true; payload: T } | { ok: false; message: string };

/** Turn what the person typed into the typed answers the API expects, naming the first thing wrong. */
export function buildAnswers(fields: FormField[], values: Answers): PayloadResult<Record<string, string | number | boolean>> {
  const answers: Record<string, string | number | boolean> = {};
  for (const f of fields) {
    const raw = values[f.key];
    if (f.type === "CHECKBOX") {
      if (f.required && raw !== true) return { ok: false, message: `${f.label} is required.` };
      if (raw === true) answers[f.key] = true;
      continue;
    }
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) {
      if (f.required) return { ok: false, message: `${f.label} is required.` };
      continue;
    }
    if (f.type === "NUMBER") {
      const n = Number(text);
      if (!Number.isFinite(n)) return { ok: false, message: `${f.label} must be a number.` };
      answers[f.key] = n;
    } else {
      answers[f.key] = text;
    }
  }
  return { ok: true, payload: answers };
}

export type FieldRow = { key: string; label: string; type: FieldType; required: boolean; options: string; maxLength: string };

export const EMPTY_FIELD: FieldRow = { key: "", label: "", type: "TEXT", required: false, options: "", maxLength: "" };

export const rowFromField = (f: FormField): FieldRow => ({
  key: f.key,
  label: f.label,
  type: f.type,
  required: f.required,
  options: (f.options ?? []).join("\n"),
  maxLength: f.maxLength ? String(f.maxLength) : "",
});

export function buildFormFields(rows: FieldRow[]): PayloadResult<FormField[]> {
  const out: FormField[] = [];
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const key = r.key.trim();
    if (!/^[a-z][a-zA-Z0-9]{0,39}$/.test(key)) return { ok: false, message: `Field ${i + 1}: the key needs letters and digits and must start with a lower-case letter.` };
    if (seen.has(key)) return { ok: false, message: `Field ${i + 1}: the key "${key}" is used twice.` };
    seen.add(key);
    if (!r.label.trim()) return { ok: false, message: `Field ${i + 1}: give it a label.` };
    const field: FormField = { key, label: r.label.trim(), type: r.type, required: r.required };
    if (r.type === "SELECT") {
      const options = r.options.split("\n").map((o) => o.trim()).filter(Boolean);
      if (options.length < 1) return { ok: false, message: `Field ${i + 1}: list at least one option.` };
      if (new Set(options).size !== options.length) return { ok: false, message: `Field ${i + 1}: options must differ.` };
      field.options = options;
    }
    if ((r.type === "TEXT" || r.type === "TEXTAREA") && r.maxLength.trim()) {
      const n = Number(r.maxLength);
      if (!Number.isInteger(n) || n < 1 || n > 5000) return { ok: false, message: `Field ${i + 1}: the length limit is a whole number up to 5000.` };
      field.maxLength = n;
    }
    out.push(field);
  }
  return { ok: true, payload: out };
}
