import { firstDifference } from './describe.js';
import { isObject, kindOf, unbox } from './inspect.js';
import { matchItems } from './match.js';
import type { Difference, HintFinder } from './types.js';

export type { HintFinder };

const HALF_HOUR = 1_800_000;

function stringHint(a: string, b: string): string | undefined {
  const same = (change: (text: string) => string) => change(a) === change(b);
  if (same((s) => s.replace(/\r\n?/g, '\n'))) return 'Only the line endings differ.';
  if (same((s) => s.trim())) return 'Only spaces at the start or end differ.';
  if (same((s) => s.replace(/\s+/g, ' '))) return 'Only whitespace differs.';
  if (same((s) => s.normalize())) return 'Same characters in a different Unicode form.';
  if (same((s) => s.toLowerCase())) return 'Only upper and lower case differ.';
  if (Math.min(a.length, b.length) <= 40) return undefined;
  const index = firstDifference(a, b);
  const lines = a.slice(0, index).split('\n');
  const place =
    lines.length > 1
      ? ` (line ${lines.length}, column ${lines[lines.length - 1]!.length + 1})`
      : '';
  return `First difference at index ${index}${place}.`;
}

/** Why two values may differ, when there is a well-known reason. */
function valueHint(a: unknown, b: unknown): string | undefined {
  const kindA = kindOf(a);
  const kindB = kindOf(b);
  if (kindA !== kindB) {
    if (a == null && b == null) return 'null and undefined are different values.';
    if (kindA === 'Date' || kindB === 'Date') {
      const [date, other] = (kindA === 'Date' ? [a, b] : [b, a]) as [object, unknown];
      const time = unbox('Date', date);
      if (time === other || (typeof other === 'string' && Date.parse(other) === time))
        return 'Both are the same point in time; JSON turns dates into strings.';
      return undefined;
    }
    const isBasic = (kind: string) => /^(string|number|bigint|boolean)$/.test(kind);
    return isBasic(kindA) && isBasic(kindB) && String(a) === String(b)
      ? `Both print as ${String(a).slice(0, 40)}; only the type differs.`
      : undefined;
  }
  switch (kindA) {
    case 'string':
      return stringHint(a as string, b as string);
    case 'number': {
      const [x, y] = [a as number, b as number];
      if (x === y) return '0 and -0 are different values here; numericTolerance treats them alike.';
      return Math.abs(x - y) <= 1e-12 * Math.max(Math.abs(x), Math.abs(y)) && Number.isFinite(x - y)
        ? 'Probably a floating-point rounding error; consider numericTolerance.'
        : undefined;
    }
    case 'symbol':
      return String(a) === String(b)
        ? 'Two different symbols with the same description.'
        : undefined;
    case 'function': {
      const source = (fn: unknown) => Function.prototype.toString.call(fn);
      return source(a) === source(b)
        ? 'Both functions have the same source code but were created separately.'
        : undefined;
    }
    case 'Date': {
      const gap = Math.abs(
        (unbox(kindA, a as object) as number) - (unbox(kindA, b as object) as number),
      );
      return gap && gap % HALF_HOUR === 0 && gap <= 28 * HALF_HOUR
        ? `Exactly ${gap / 2 / HALF_HOUR} hours apart; possibly a time-zone problem.`
        : undefined;
    }
    default:
      return undefined;
  }
}

const isTelling = (value: unknown): boolean =>
  (typeof value === 'string' && value.length > 2) ||
  (typeof value === 'number' && Math.abs(value) > 1) ||
  isObject(value);

const sameParent = (a: Difference, b: Difference): boolean =>
  a.pathSegments.length === b.pathSegments.length &&
  a.pathSegments.slice(0, -1).every((key, i) => key === b.pathSegments[i]);

/** Properties that disappeared while a new one next to them has the same value. */
function addRenames(differences: readonly Difference[], hints: Map<Difference, string>): void {
  const added = differences.filter((d) => d.kind === 'added' && isTelling(d.after));
  const removed = differences.filter((d) => d.kind === 'removed' && isTelling(d.before));
  // Every pair is compared, so this is only done for lists that people can read.
  if (added.length * removed.length > 10_000) return;
  for (const old of removed) {
    const same = added.filter((d) => Object.is(d.after, old.before) && sameParent(d, old));
    if (same.length !== 1 || hints.has(same[0]!)) continue;
    hints.set(old, `Possibly renamed to ${same[0]!.path}, which has the same value.`);
    hints.set(same[0]!, `Possibly renamed from ${old.path}, which had the same value.`);
  }
}

/** Neighbouring array elements that only changed places. */
function addReorders(differences: readonly Difference[], hints: Map<Difference, string>): void {
  const isElement = (d: Difference) =>
    /^(value|type)_changed$/.test(d.kind) &&
    typeof d.pathSegments[d.pathSegments.length - 1] === 'number' &&
    !isObject(d.before) &&
    !isObject(d.after);
  for (let start = 0, end: number; start < differences.length; start = end) {
    const first = differences[start]!;
    end = start + 1;
    if (!isElement(first)) continue;
    while (end < differences.length) {
      const next = differences[end]!;
      if (!isElement(next) || !sameParent(first, next)) break;
      end++;
    }
    const group = differences.slice(start, end);
    const partners = matchItems(
      group.map((d) => d.before),
      group.map((d) => d.after),
      () => false,
      false,
    );
    if (group.length > 1 && !partners.includes(-1)) {
      hints.set(first, `These ${group.length} elements have the same values in a different order.`);
    }
  }
}

/**
 * Finds likely reasons for differences: a changed type with the same text, whitespace, letter
 * case, rounding, time zones, renamed properties, reordered elements and so on. It only
 * looks at the reported values, so redacted ones stay hidden.
 *
 * `result.explain({ hints: findHints })`
 */
export const findHints: HintFinder = (differences) => {
  const hints = new Map<Difference, string>();
  const visible = differences.filter((difference) => !difference.redacted);
  addReorders(visible, hints);
  addRenames(visible, hints);
  for (const difference of visible) {
    if (hints.has(difference)) continue;
    let hint: string | undefined;
    if (difference.kind === 'prototype_changed') {
      if (difference.beforeType === difference.afterType)
        hint = 'Two different classes with the same name, perhaps two copies of a package.';
    } else if ('before' in difference && 'after' in difference) {
      try {
        hint = valueHint(difference.before, difference.after);
      } catch {
        // An unreadable Proxy: no hint.
      }
    }
    if (hint) hints.set(difference, hint);
  }
  return hints;
};
