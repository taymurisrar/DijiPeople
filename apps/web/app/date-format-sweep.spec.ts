/**
 * WP-22.S1 — date-format sweep regression (approved owner item).
 *
 * Two classes of defect, one root: a date rendered from the host's locale or
 * zone instead of the tenant's formatting context.
 *
 *  1. `toLocaleDateString()`, `toLocaleTimeString()` and `Date#toLocaleString()`
 *     with no explicit locale render with the server's locale and zone on the
 *     first pass and the browser's on the second (BUG-4441 React #418). They are
 *     banned everywhere in the app. A number's `toLocaleString()` is out of scope.
 *
 *  2. A client component that calls `formatDate/formatDateTime/formatTime` with
 *     no context argument formats with the module default, which an effect
 *     installs after the first render - the BUG-4789 hydration mismatch. ITEM-0265
 *     swept every existing call, so the ratchet is now ZERO: pass
 *     `useFormattingContext()` as the second argument. An aliased import
 *     (`formatDate as formatTenantDate`) is the same call and is counted too.
 *
 * Source is read on purpose: the failure needs a server and a browser with
 * different locales, which no unit environment has.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const APP = path.join(__dirname);
const LIB = path.join(__dirname, "..", "lib");

function walk(dir: string, extensions: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, extensions));
    else if (extensions.test(name) && !/\.spec\./.test(name)) out.push(full);
  }
  return out;
}

const rel = (file: string) => path.relative(APP, file).split(path.sep).join("/");

const BANNED_DATE_LOCALE = /toLocale(Date|Time)String\((undefined)?\s*[,)]/;
const BANNED_DATETIME_LOCALE = /new Date\([^)]*\)\.toLocaleString\(\s*(undefined)?\s*[,)]/;

describe("date-format sweep (WP-22.S1)", () => {
  it("renders no date or time from the host default locale or zone", () => {
    const offenders: string[] = [];
    for (const file of [...walk(APP, /\.tsx?$/), ...walk(LIB, /\.tsx?$/)]) {
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (BANNED_DATE_LOCALE.test(line) || BANNED_DATETIME_LOCALE.test(line)) {
            offenders.push(`${rel(file)}:${index + 1}`);
          }
        });
    }
    expect(offenders).toEqual([]);
  });

  it("formats no client-component date without a formatting context", () => {
    const offenders: string[] = [];
    for (const file of walk(APP, /\.tsx$/)) {
      const text = readFileSync(file, "utf8");
      if (!/^\s*["']use client["']/m.test(text.slice(0, 300))) continue;
      if (!/formatting-context/.test(text)) continue;
      // The imported names, including any alias the file gives them.
      const names = new Set<string>(["formatDate", "formatDateTime", "formatTime"]);
      for (const m of text.matchAll(/format(?:Date|DateTime|Time)\s+as\s+(\w+)/g)) {
        names.add(m[1]);
      }
      const call = new RegExp(
        `(?<![.\\w])(?:${[...names].join("|")})\\(((?:[^(),]|\\([^()]*\\))*)\\)`,
        "g",
      );
      const matches = [...text.matchAll(call)].filter(
        (match) => !match[1].includes(","),
      );
      if (matches.length) offenders.push(`${rel(file)}: ${matches.length}`);
    }
    expect(offenders).toEqual([]);
  });
});
