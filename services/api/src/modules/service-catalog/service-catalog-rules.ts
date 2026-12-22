/*
 * DP-MASTER WP-13.S4. The pure rules of a request form: what a form definition may contain and whether a
 * set of answers satisfies one. The server runs these on every submit, whatever the screen sent, so a
 * request can never carry an answer the form did not ask for or miss one it required.
 */
export const FIELD_TYPES = [
  'TEXT',
  'TEXTAREA',
  'NUMBER',
  'DATE',
  'SELECT',
  'CHECKBOX',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export type FormField = {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  options?: string[];
  maxLength?: number;
};

export const MAX_FIELDS = 30;
export const DEFAULT_TEXT_LENGTH = 500;
export const MAX_TEXT_LENGTH = 5000;
const KEY = /^[a-z][a-zA-Z0-9]{0,39}$/;

/** The reason a form definition is not acceptable, or null. */
export function formDefinitionProblem(
  fields: ReadonlyArray<Partial<FormField>>,
): string | null {
  if (fields.length > MAX_FIELDS) {
    return `A form can have at most ${MAX_FIELDS} fields.`;
  }
  const seen = new Set<string>();
  for (const f of fields) {
    if (!f.key || !KEY.test(f.key)) {
      return 'Each field needs a key of letters and digits that starts with a letter.';
    }
    if (seen.has(f.key)) return `The field key "${f.key}" is used twice.`;
    seen.add(f.key);
    if (!f.label || f.label.trim().length < 1) {
      return `The field "${f.key}" needs a label.`;
    }
    if (!f.type || !FIELD_TYPES.includes(f.type)) {
      return `The field "${f.key}" has an unknown type.`;
    }
    if (f.type === 'SELECT') {
      const options = f.options ?? [];
      if (
        options.length < 1 ||
        options.length > 50 ||
        options.some((o) => !o.trim()) ||
        new Set(options).size !== options.length
      ) {
        return `The field "${f.key}" needs between 1 and 50 different, non-empty options.`;
      }
    } else if (f.options && f.options.length) {
      return `Only a choice field can have options ("${f.key}").`;
    }
    if (
      f.maxLength !== undefined &&
      (f.type !== 'TEXT' && f.type !== 'TEXTAREA'
        ? true
        : !Number.isInteger(f.maxLength) ||
          f.maxLength < 1 ||
          f.maxLength > MAX_TEXT_LENGTH)
    ) {
      return `The field "${f.key}" has a length limit that is not allowed.`;
    }
  }
  return null;
}

export type AnswerValue = string | number | boolean;

/** Every reason a set of answers does not fit the form (empty when it does), keyed by field. */
export function answerProblems(
  fields: ReadonlyArray<FormField>,
  answers: Record<string, unknown>,
): Record<string, string> {
  const problems: Record<string, string> = {};
  const known = new Set(fields.map((f) => f.key));
  for (const key of Object.keys(answers)) {
    if (!known.has(key)) problems[key] = 'This question is not on the form.';
  }
  for (const f of fields) {
    const v = answers[f.key];
    const blank =
      v === undefined || v === null || (typeof v === 'string' && !v.trim());
    if (blank) {
      if (f.required) problems[f.key] = 'Required.';
      continue;
    }
    switch (f.type) {
      case 'TEXT':
      case 'TEXTAREA': {
        const limit =
          f.maxLength ??
          (f.type === 'TEXT' ? DEFAULT_TEXT_LENGTH : MAX_TEXT_LENGTH);
        if (typeof v !== 'string') problems[f.key] = 'Enter text.';
        else if (v.length > limit) {
          problems[f.key] = `At most ${limit} characters.`;
        }
        break;
      }
      case 'NUMBER':
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          problems[f.key] = 'Enter a number.';
        }
        break;
      case 'DATE':
        if (
          typeof v !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
          Number.isNaN(new Date(`${v}T00:00:00.000Z`).getTime())
        ) {
          problems[f.key] = 'Enter a real date.';
        }
        break;
      case 'SELECT':
        if (typeof v !== 'string' || !(f.options ?? []).includes(v)) {
          problems[f.key] = 'Choose one of the options.';
        }
        break;
      case 'CHECKBOX':
        if (typeof v !== 'boolean') problems[f.key] = 'Tick or untick.';
        else if (f.required && v !== true) problems[f.key] = 'Required.';
        break;
    }
  }
  return problems;
}

/** Case-insensitive match used by the catalogue search, over visible items only. */
export function matchesQuery(
  q: string | undefined,
  ...texts: Array<string | null | undefined>
): boolean {
  const needle = (q ?? '').trim().toLowerCase();
  if (!needle) return true;
  return texts.some((t) => (t ?? '').toLowerCase().includes(needle));
}
