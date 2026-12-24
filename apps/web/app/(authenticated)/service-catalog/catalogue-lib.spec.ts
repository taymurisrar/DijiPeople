import { buildAnswers, buildFormFields, EMPTY_FIELD, type FormField } from "./catalogue-lib";

const fields: FormField[] = [
  { key: "reason", label: "Reason", type: "TEXT", required: true },
  { key: "amount", label: "Amount", type: "NUMBER", required: false },
  { key: "agree", label: "I agree", type: "CHECKBOX", required: true },
];

describe("buildAnswers", () => {
  it("types the answers and drops blanks", () => {
    expect(buildAnswers(fields, { reason: " Laptop ", amount: "12.5", agree: true })).toEqual({
      ok: true,
      payload: { reason: "Laptop", amount: 12.5, agree: true },
    });
    expect(buildAnswers(fields, { reason: "x", amount: "", agree: true })).toEqual({ ok: true, payload: { reason: "x", agree: true } });
  });

  it("names the first required answer that is missing", () => {
    expect(buildAnswers(fields, { reason: "", agree: true })).toEqual({ ok: false, message: "Reason is required." });
    expect(buildAnswers(fields, { reason: "x", agree: false })).toEqual({ ok: false, message: "I agree is required." });
  });

  it("refuses a number that is not one", () => {
    expect(buildAnswers(fields, { reason: "x", amount: "abc", agree: true })).toEqual({ ok: false, message: "Amount must be a number." });
  });
});

describe("buildFormFields", () => {
  const row = { ...EMPTY_FIELD, key: "reason", label: "Reason" };

  it("builds fields with options and limits", () => {
    expect(buildFormFields([row, { ...EMPTY_FIELD, key: "kind", label: "Kind", type: "SELECT", options: "A\nB\n", required: true }])).toEqual({
      ok: true,
      payload: [
        { key: "reason", label: "Reason", type: "TEXT", required: false },
        { key: "kind", label: "Kind", type: "SELECT", required: true, options: ["A", "B"] },
      ],
    });
    expect(buildFormFields([{ ...row, maxLength: "200" }])).toMatchObject({ ok: true, payload: [{ maxLength: 200 }] });
  });

  it("names the field and the problem", () => {
    expect(buildFormFields([{ ...row, key: "Bad key" }])).toMatchObject({ ok: false });
    expect(buildFormFields([row, row])).toMatchObject({ ok: false, message: 'Field 2: the key "reason" is used twice.' });
    expect(buildFormFields([{ ...row, label: " " }])).toMatchObject({ ok: false });
    expect(buildFormFields([{ ...row, type: "SELECT" }])).toMatchObject({ ok: false });
    expect(buildFormFields([{ ...row, type: "SELECT", options: "A\nA" }])).toMatchObject({ ok: false });
    expect(buildFormFields([{ ...row, maxLength: "0" }])).toMatchObject({ ok: false });
  });
});
