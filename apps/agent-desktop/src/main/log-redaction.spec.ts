import { REDACTED, redactLogData, redactString } from "./log-redaction";

const JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEiLCJleHAiOjE3MDAwMDAwMDB9.c2lnbmF0dXJlLXZhbHVl";

describe("log redaction (WP-16.S3: no tokens or content in logs)", () => {
  it("redacts secret-named keys at any depth", () => {
    const out = redactLogData({
      ok: "fine",
      refreshToken: "abc",
      nested: { password: "p", deep: { Authorization: "Bearer x" } },
    });
    expect(out).toEqual({
      ok: "fine",
      refreshToken: REDACTED,
      nested: { password: REDACTED, deep: { Authorization: REDACTED } },
    });
  });

  it("scrubs a JWT interpolated into a free-text reason", () => {
    const out = redactLogData({ reason: `refresh failed for ${JWT} on host` });
    expect(JSON.stringify(out)).not.toContain("eyJ");
    expect(JSON.stringify(out)).toContain(REDACTED);
  });

  it("scrubs a bearer header value in a string", () => {
    expect(redactString("sent Authorization: Bearer abcdefghijklmnop")).not.toContain(
      "abcdefghijklmnop",
    );
  });

  it("never lets window titles, clipboard text or app paths through", () => {
    const out = redactLogData({
      windowTitle: "Payroll Q3.xlsx - Excel",
      clipboardText: "ssn 123",
      appPath: "C:/Program Files/x.exe",
      count: 12,
    });
    expect(out).toEqual({
      windowTitle: REDACTED,
      clipboardText: REDACTED,
      appPath: REDACTED,
      count: 12,
    });
  });

  it("reduces an Error to its scrubbed message, never its stack", () => {
    const err = new Error(`bad token ${JWT}`);
    const out = redactLogData({ error: err });
    expect(JSON.stringify(out)).not.toContain("eyJ");
    expect(JSON.stringify(out)).not.toContain("at ");
  });

  it("bounds depth and string length", () => {
    const out = redactLogData({ long: "x".repeat(5000), a: { b: { c: { d: { e: 1 } } } } });
    expect((out?.long as string).length).toBeLessThan(600);
    expect(JSON.stringify(out)).toContain("[TRUNCATED]");
  });
});
