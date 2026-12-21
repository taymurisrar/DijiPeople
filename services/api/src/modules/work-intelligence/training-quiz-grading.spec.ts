import { gradeAttempt, isPassing, percentOf } from './training-quiz-grading';

const Q = [
  {
    id: 'q1',
    points: 2,
    options: [
      { id: 'a', isCorrect: true },
      { id: 'b', isCorrect: false },
    ],
  },
  {
    id: 'q2',
    points: 3,
    options: [
      { id: 'c', isCorrect: true },
      { id: 'd', isCorrect: true },
      { id: 'e', isCorrect: false },
    ],
  },
];

describe('training quiz grading', () => {
  it('awards a question only when the chosen options equal the correct ones', () => {
    const full = gradeAttempt(Q, [
      { questionId: 'q1', optionIds: ['a'] },
      { questionId: 'q2', optionIds: ['c', 'd'] },
    ]);
    expect([full.score, full.maxScore]).toEqual([5, 5]);
    const partial = gradeAttempt(Q, [
      { questionId: 'q1', optionIds: ['a'] },
      { questionId: 'q2', optionIds: ['c'] }, // one of two correct: no credit
    ]);
    expect(partial.score).toBe(2);
    const everything = gradeAttempt(Q, [
      { questionId: 'q1', optionIds: ['a', 'b'] },
      { questionId: 'q2', optionIds: ['c', 'd', 'e'] }, // ticking all earns nothing
    ]);
    expect(everything.score).toBe(0);
    const blank = gradeAttempt(Q, []);
    expect(blank.score).toBe(0);
    expect(blank.graded.every((g) => !g.correct)).toBe(true);
  });

  it('compares the pass mark without rounding up', () => {
    expect(isPassing(7, 10, 70)).toBe(true);
    expect(isPassing(699, 1000, 70)).toBe(false);
    expect(isPassing(2, 3, 67)).toBe(false); // 66.66 < 67
    expect(isPassing(2, 3, 66)).toBe(true);
    expect(isPassing(0, 0, 50)).toBe(false);
    expect(percentOf(2, 3)).toBe(66);
    expect(percentOf(0, 0)).toBe(0);
  });
});
