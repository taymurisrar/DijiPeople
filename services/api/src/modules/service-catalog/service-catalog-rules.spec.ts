import {
  answerProblems,
  formDefinitionProblem,
  matchesQuery,
  type FormField,
} from './service-catalog-rules';

const form: FormField[] = [
  {
    key: 'reason',
    label: 'Reason',
    type: 'TEXT',
    required: true,
    maxLength: 10,
  },
  { key: 'amount', label: 'Amount', type: 'NUMBER', required: false },
  { key: 'when', label: 'When', type: 'DATE', required: false },
  {
    key: 'kind',
    label: 'Kind',
    type: 'SELECT',
    required: true,
    options: ['A', 'B'],
  },
  { key: 'agree', label: 'Agree', type: 'CHECKBOX', required: true },
];
const good = { reason: 'Laptop', kind: 'A', agree: true };

describe('form definitions', () => {
  it('accepts a sound form', () => {
    expect(formDefinitionProblem(form)).toBeNull();
    expect(formDefinitionProblem([])).toBeNull();
  });

  it.each([
    ['a bad key', [{ ...form[0], key: 'Bad key' }]],
    ['a repeated key', [form[0], form[0]]],
    ['no label', [{ ...form[0], label: ' ' }]],
    ['an unknown type', [{ ...form[0], type: 'FILE' as never }]],
    ['a choice without options', [{ ...form[3], options: [] }]],
    ['repeated options', [{ ...form[3], options: ['A', 'A'] }]],
    ['options on a text field', [{ ...form[0], options: ['A'] }]],
    ['a length limit on a number', [{ ...form[1], maxLength: 5 }]],
    ['a zero length limit', [{ ...form[0], maxLength: 0 }]],
  ])('refuses %s', (_name, fields) => {
    expect(formDefinitionProblem(fields)).not.toBeNull();
  });

  it('refuses more than thirty fields', () => {
    const many = Array.from({ length: 31 }, (_, i) => ({
      key: `f${i}`,
      label: 'F',
      type: 'TEXT' as const,
      required: false,
    }));
    expect(formDefinitionProblem(many)).not.toBeNull();
  });
});

describe('answers', () => {
  it('accepts answers that fit', () => {
    expect(
      answerProblems(form, { ...good, amount: 12.5, when: '2026-05-01' }),
    ).toEqual({});
  });

  it('names every missing required answer', () => {
    expect(answerProblems(form, {})).toEqual({
      reason: 'Required.',
      kind: 'Required.',
      agree: 'Required.',
    });
    expect(answerProblems(form, { ...good, reason: '   ' })).toEqual({
      reason: 'Required.',
    });
  });

  it('refuses an answer that is not on the form', () => {
    expect(answerProblems(form, { ...good, extra: 1 })).toEqual({
      extra: 'This question is not on the form.',
    });
  });

  it('checks each type', () => {
    expect(
      answerProblems(form, { ...good, reason: 'too long for ten' }).reason,
    ).toMatch(/At most 10/);
    expect(answerProblems(form, { ...good, reason: 5 }).reason).toMatch(/text/);
    expect(answerProblems(form, { ...good, amount: '5' }).amount).toMatch(
      /number/,
    );
    expect(
      answerProblems(form, { ...good, amount: Number.POSITIVE_INFINITY })
        .amount,
    ).toMatch(/number/);
    expect(answerProblems(form, { ...good, when: '2026-13-45' }).when).toMatch(
      /date/,
    );
    expect(answerProblems(form, { ...good, when: 'tomorrow' }).when).toMatch(
      /date/,
    );
    expect(answerProblems(form, { ...good, kind: 'C' }).kind).toMatch(
      /options/,
    );
    expect(answerProblems(form, { ...good, agree: false }).agree).toBe(
      'Required.',
    );
    expect(answerProblems(form, { ...good, agree: 'yes' }).agree).toMatch(
      /Tick/,
    );
  });
});

describe('search matching', () => {
  it('matches case-insensitively over any text, and everything when empty', () => {
    expect(matchesQuery('LAP', 'Laptop request')).toBe(true);
    expect(matchesQuery('lap', null, 'other')).toBe(false);
    expect(matchesQuery('', 'x')).toBe(true);
    expect(matchesQuery(undefined, 'x')).toBe(true);
  });
});
