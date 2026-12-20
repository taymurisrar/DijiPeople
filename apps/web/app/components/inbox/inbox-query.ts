type SearchParams = Record<string, string | string[] | undefined>;

export function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Only the named parameters, first value each. `GET /inbox/work` validates its
 * query strictly (an unknown key is a 400), so the page forwards an allow-list
 * rather than the whole URL — a stray `?utm_source=` must not break the screen.
 */
export function pickQuery(params: SearchParams, keys: readonly string[]) {
  const search = new URLSearchParams();
  for (const key of keys) {
    const value = firstValue(params[key]);
    if (value) search.set(key, value);
  }
  return search.toString();
}
