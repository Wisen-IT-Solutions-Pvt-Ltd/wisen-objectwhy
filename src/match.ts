import { arrayLength, getOwn, isObject, kindOf } from './inspect.js';

const MINUS_ZERO = {};
const mapKey = (value: unknown): unknown => (Object.is(value, -0) ? MINUS_ZERO : value);

/** Equal values always have equal signatures; different values mostly have different ones. */
function signature(value: unknown): string {
  const kind = kindOf(value);
  if (kind === 'array') return `array ${arrayLength(value as object)}`;
  if (kind !== 'object') return kind;
  const parts = Object.keys(value as object)
    .sort()
    .slice(0, 50)
    .map((key) => {
      const item: unknown = getOwn(value, key)?.value;
      if (isObject(item) || typeof item === 'function' || typeof item === 'symbol') return key;
      const text = Object.is(item, -0) ? '-0' : String(item);
      return `${key}=${typeof item} ${text.length} ${text.slice(0, 50)}`;
    });
  return parts.join('\n');
}

/**
 * Pairs equal items of two lists regardless of order and returns, for every item of `a`,
 * the index of its partner in `b` or -1. Identical values are paired through a Map, objects
 * are only compared with objects that have the same signature.
 */
export function matchItems(
  a: readonly unknown[],
  b: readonly unknown[],
  equal: (i: number, j: number) => boolean,
  fuzzy: boolean,
): number[] {
  const identical = new Map<unknown, number[]>();
  // Backwards, so that pop() returns the first index.
  for (let j = b.length - 1; j >= 0; j--) {
    const key = mapKey(b[j]);
    const queue = identical.get(key);
    if (queue) queue.push(j);
    else identical.set(key, [j]);
  }
  const partners = a.map((item) => identical.get(mapKey(item))?.pop() ?? -1);

  const canMatch = (item: unknown) => fuzzy || isObject(item);
  if (!a.some((item, i) => partners[i] === -1 && canMatch(item))) return partners;

  const free = [...identical.values()].flat().sort((x, y) => x - y);
  const buckets = new Map<string, number[]>();
  for (const j of free) {
    if (!canMatch(b[j])) continue;
    const key = fuzzy ? '' : signature(b[j]);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(j);
    else buckets.set(key, [j]);
  }
  for (let i = 0; i < a.length; i++) {
    if (partners[i] !== -1 || !canMatch(a[i])) continue;
    const bucket = buckets.get(fuzzy ? '' : signature(a[i])) ?? [];
    const found = bucket.findIndex((j) => equal(i, j));
    if (found >= 0) partners[i] = bucket.splice(found, 1)[0]!;
  }
  return partners;
}

/**
 * Positions that must move to turn the sequence into an ascending one: everything outside
 * the longest increasing subsequence. This is the smallest possible set of moves.
 */
export function movedPositions(sequence: readonly number[]): Set<number> {
  const tails: number[] = [];
  const previous: number[] = [];
  sequence.forEach((value, i) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sequence[tails[middle]!]! < value) low = middle + 1;
      else high = middle;
    }
    previous[i] = low ? tails[low - 1]! : -1;
    tails[low] = i;
  });
  const moved = new Set(sequence.keys());
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = previous[i]!) {
    moved.delete(i);
  }
  return moved;
}
