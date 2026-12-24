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

/**
 * WP-22.S5 - locale and number completeness.
 *
 * A formatter given no locale uses the host's, so the server and the browser
 * disagree (the hydration class above) and a French or Arabic tenant sees the
 * developer's English. A formatter given a hard-coded `"en-US"` / `"en-GB"` /
 * `"en"` ignores the tenant altogether. Both are banned outside
 * `lib/formatting-context.ts`, the one module that owns locale resolution.
 *
 * Two files carry a recorded exception, with the reason. The map must only
 * shrink: raising a count or adding a file fails the test.
 */
const LOCALE_LESS_OR_PINNED =
  /(?:toLocale(?:Date|Time)?String|Intl\.(?:DateTimeFormat|NumberFormat))\(\s*(?:undefined\s*[,)]|["'][A-Za-z-]+["']|\))/;

/**
 * Remaining pinned call sites, by file -> count.
 * - billing-settings-client: invoice money/dates for the platform plan screen;
 *   threading the context through its eight subcomponents is ITEM follow-up.
 * - work/_lib/duties.ts, digests.ts: `Intl.DateTimeFormat("en-US", {timeZone})`
 *   only probes whether an IANA zone is valid; no text is rendered.
 * - work dialogs: read the device zone as the default for a schedule zone input.
 */
const PINNED_LOCALE_BASELINE: Record<string, number> = {
  "(authenticated)/settings/billing/_components/billing-settings-client.tsx": 2,
  "(authenticated)/work/_lib/duties.ts": 1,
  "(authenticated)/work/_lib/digests.ts": 1,
  "(authenticated)/work/_components/contribution-form-dialog.tsx": 1,
  "(authenticated)/work/_components/digest-subscription-dialog.tsx": 1,
  "(authenticated)/work/_components/duties-manager.tsx": 1,
};

describe("locale completeness (WP-22.S5)", () => {
  it("pins no locale and omits no locale outside the recorded exceptions", () => {
    const found: Record<string, number> = {};
    for (const file of [...walk(APP, /\.tsx?$/)]) {
      let count = 0;
      for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
        if (/^\s*(\*|\/\/|\/\*)/.test(line)) continue;
        if (LOCALE_LESS_OR_PINNED.test(line)) count += 1;
      }
      if (count) found[rel(file)] = count;
    }
    expect(found).toEqual(PINNED_LOCALE_BASELINE);
  });

  it("resolves organisation before system for date format and timezone", () => {
    // The API answers organisation first (resolveAppContext / resolveTimezone). A page
    // that tried the system value first showed a different zone or format from the
    // one the rest of the app settled on once the resolved context landed.
    const wrongOrder =
      /system\??\.dateFormat\s*\|\|\s*(?:resolved\w*\??\.)?organization|system\??\.defaultTimezone\s*\|\|\s*(?:resolved\w*\??\.)?organization\??\.timezone|system\??\.dateFormat\s*\?\?\s*organization/;
    const offenders: string[] = [];
    for (const file of walk(APP, /\.tsx?$/)) {
      if (wrongOrder.test(readFileSync(file, "utf8"))) offenders.push(rel(file));
    }
    expect(offenders).toEqual([]);
  });

  it("never reads the UTC date as 'today'", () => {
    const offenders: string[] = [];
    for (const file of [...walk(APP, /\.tsx?$/)]) {
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
          if (/new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/.test(line)) {
            offenders.push(`${rel(file)}:${index + 1}`);
          }
        });
    }
    expect(offenders).toEqual([]);
  });
});
