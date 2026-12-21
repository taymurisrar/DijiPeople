import { thresholdProblem } from "./operations-alert-thresholds";

describe("thresholdProblem", () => {
  const range = { min: 1, max: 100 };

  it("accepts a whole number inside the range, both ends included", () => {
    expect(thresholdProblem(1, range)).toBeNull();
    expect(thresholdProblem(100, range)).toBeNull();
  });

  it("refuses an empty, fractional or out-of-range value", () => {
    expect(thresholdProblem(null, range)).toBe("Enter a whole number.");
    expect(thresholdProblem(1.5, range)).toBe("Enter a whole number.");
    expect(thresholdProblem(0, range)).toBe("Must be from 1 to 100.");
    expect(thresholdProblem(101, range)).toBe("Must be from 1 to 100.");
  });
});
