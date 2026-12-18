/*
 * Pure decision logic for scripts/check-production-advisories.mjs, split out so
 * it can be tested without running `npm audit`.
 *
 * A disposition used to be keyed on the package NAME alone. That is fail-open:
 * once `tar` was dispositioned, a brand-new critical-in-spirit advisory on the
 * same package (a different GHSA, a wider range, a newly reachable code path)
 * inherited the old argument without anyone having read it. The accepted set is
 * now (package, advisory id, affected dependency, affected range); anything the
 * audit reports that is not in it fails closed.
 */

/** `https://github.com/advisories/GHSA-xxxx` -> `GHSA-xxxx`; numeric sources keep their number. */
export function advisoryId(via) {
  const url = typeof via.url === 'string' ? via.url : '';
  const tail = url.split('/').filter(Boolean).pop();
  return tail || `source:${via.source}`;
}

/** The identity a disposition must match exactly: id, affected dependency, affected range. */
export function advisoryKey(via) {
  return `${advisoryId(via)}|${via.dependency}|${via.range}`;
}

/**
 * @param report   parsed `npm audit --json` output
 * @param accepted { [package]: { advisories: string[] /* advisoryKey values *\/, via: string[] } }
 * @param prose    Set of package names that carry a written argument
 * @param expires  Map<package, 'YYYY-MM-DD'>
 * @param today    'YYYY-MM-DD'
 */
export function evaluateAdvisories({ report, accepted, prose, expires, today }) {
  const found = Object.entries(report.vulnerabilities ?? {});
  const criticals = [];
  const undocumented = [];
  const unscoped = [];

  const seenAdvisories = new Set();
  const seenVia = new Set();

  for (const [name, entry] of found) {
    if (entry.severity === 'critical') {
      criticals.push(name);
      continue;
    }
    if (!prose.has(name) || !accepted[name]) {
      undocumented.push(`${entry.severity} ${name}`);
      continue;
    }
    const expiry = expires.get(name);
    if (expiry && today > expiry) {
      undocumented.push(`${entry.severity} ${name} (disposition expired ${expiry})`);
      continue;
    }

    // Optional install-path scope: a copy of the package anywhere else is a new
    // exposure the disposition never argued about.
    if (accepted[name].nodes) {
      for (const node of entry.nodes ?? []) {
        if (!accepted[name].nodes.includes(node)) {
          unscoped.push(`${name} is installed at ${node}, outside the accepted path(s)`);
        }
      }
    }

    const allowedAdvisories = new Set(accepted[name].advisories ?? []);
    const allowedVia = new Set(accepted[name].via ?? []);
    for (const via of entry.via ?? []) {
      if (typeof via === 'string') {
        seenVia.add(`${name}|${via}`);
        if (!allowedVia.has(via)) {
          unscoped.push(`${name} now depends on flagged package ${via}, which this disposition does not cover`);
        }
        continue;
      }
      const key = advisoryKey(via);
      seenAdvisories.add(`${name}|${key}`);
      if (!allowedAdvisories.has(key)) {
        unscoped.push(
          `${name}: ${advisoryId(via)} (${via.severity}) on ${via.dependency} ${via.range} is not in the accepted set`,
        );
      }
    }
  }

  const foundNames = new Set(found.map(([name]) => name));
  const staleDispositions = [...prose].filter((name) => !foundNames.has(name));

  // Within a package that is still flagged, an accepted advisory or via edge
  // the audit no longer reports is a risk acceptance for something that is gone.
  const staleAdvisories = [];
  for (const [name, spec] of Object.entries(accepted)) {
    if (!foundNames.has(name)) continue;
    for (const key of spec.advisories ?? []) {
      if (!seenAdvisories.has(`${name}|${key}`)) staleAdvisories.push(`${name}: ${key}`);
    }
    for (const via of spec.via ?? []) {
      if (!seenVia.has(`${name}|${via}`)) staleAdvisories.push(`${name}: via ${via}`);
    }
  }

  return { criticals, undocumented, unscoped, staleDispositions, staleAdvisories };
}
