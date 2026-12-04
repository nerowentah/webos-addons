// Guards for walking YouTube's untyped JSON payloads: every value is `unknown` until checked.

export type JsonObject = Record<string, unknown>;

/** A plain (non-array) object. */
export function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An array of unknown elements (`Array.isArray` alone narrows to `any[]`). */
export function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/** An object or an array: anything a payload walk may descend into. */
export function isContainer(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/** Follows `parts` through nested objects; `undefined` as soon as a step is not an object. */
export function getByPath(obj: unknown, parts: readonly string[]): unknown {
  let current = obj;
  for (const part of parts) {
    if (!isRecord(current)) return undefined;
    current = current[part];
  }
  return current;
}

/** The text of a `{ simpleText }` / `{ runs: [{ text }] }` node, or '' when it has none. */
export function readText(text: unknown): string {
  if (!isRecord(text)) return '';
  const simple = text['simpleText'];
  if (typeof simple === 'string') return simple;
  const runs = text['runs'];
  if (!isArray(runs)) return '';
  return runs
    .map((run) => {
      const part = isRecord(run) ? run['text'] : undefined;
      return typeof part === 'string' ? part : '';
    })
    .join('');
}

/** Subtrees no tile filter needs: playerResponse can carry the markers but holds no tile, and both are pure traversal cost. */
export const SKIP_KEYS: ReadonlySet<string> = new Set([
  'playerResponse',
  'responseContext'
]);

/** Renderers that are a list owning a heading (shelf, section, grid, bare horizontal list), not a leaf tile. */
export const LIST_CONTAINER_KEYS: ReadonlySet<string> = new Set([
  'shelfRenderer',
  'itemSectionRenderer',
  'gridRenderer',
  'horizontalListRenderer'
]);

/** An object with at least one of `keys` as its own key. */
export function hasAnyKey(
  item: unknown,
  keys: ReadonlySet<string>
): item is JsonObject {
  if (!isRecord(item)) return false;
  for (const key of Object.keys(item)) {
    if (keys.has(key)) return true;
  }
  return false;
}

/**
 * Whether `test` holds for any object in the subtree, `depth` hops in; stops at
 * `maxDepth` and never descends into SKIP_KEYS.
 */
export function someNode(
  node: unknown,
  test: (record: JsonObject) => boolean,
  maxDepth: number,
  depth = 0
): boolean {
  if (!isContainer(node) || depth > maxDepth) return false;
  if (isArray(node)) {
    for (const item of node) {
      if (someNode(item, test, maxDepth, depth + 1)) return true;
    }
    return false;
  }
  const record = node as JsonObject;
  if (test(record)) return true;
  for (const key in record) {
    if (SKIP_KEYS.has(key)) continue;
    if (someNode(record[key], test, maxDepth, depth + 1)) return true;
  }
  return false;
}
