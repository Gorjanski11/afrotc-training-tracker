function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

/** Recurses into plain objects/arrays so a nested `undefined` (e.g. AccessOverride.group when the tier doesn't need one) gets converted too, not just a top-level field. */
function deepSanitize(value: unknown): unknown {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(deepSanitize);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepSanitize(v)]));
  return value;
}

/** Firestore rejects an explicit `undefined` field value (throws "Unsupported field value: undefined") but accepts `null` -- every hook's create/update input goes through this before being written. */
export function sanitizeForFirestore<T extends object>(input: T): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    result[key] = deepSanitize(value);
  }
  return result;
}
