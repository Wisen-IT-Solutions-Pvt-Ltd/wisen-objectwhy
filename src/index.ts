import { compare, type Outcome } from './compare.js';
import { IncompleteComparisonError, ObjectDifferenceError } from './errors.js';
import { settingsFor } from './options.js';
import { Result } from './result.js';
import type { ComparisonResult, Difference, ExplainOptions, ObjectWhyOptions } from './types.js';

export { IncompleteComparisonError, ObjectDifferenceError };
export type * from './types.js';

// `isEqual()` and `diff()` do not use `Result`, so bundlers can leave out the report code.
function assertComplete({ failed, limits, differences }: Outcome): void {
  if (failed || limits !== undefined) throw new IncompleteComparisonError(limits, differences);
}

/** Compares two values and explains every difference. */
export function objectWhy(
  before: unknown,
  after: unknown,
  options?: ObjectWhyOptions,
): ComparisonResult {
  return new Result(compare(before, after, settingsFor(options), true));
}

/**
 * True when `objectWhy()` would report no difference; stops at the first one.
 * Throws an `IncompleteComparisonError` when a limit or an unreadable value leaves the
 * answer open.
 */
export function isEqual(before: unknown, after: unknown, options?: ObjectWhyOptions): boolean {
  if (Object.is(before, after)) return true;
  const outcome = compare(before, after, settingsFor(options), false);
  if (outcome.different) return false;
  assertComplete(outcome);
  return true;
}

/** The differences as an array. Throws an `IncompleteComparisonError` when some may be missing. */
export function diff(
  before: unknown,
  after: unknown,
  options?: ObjectWhyOptions,
): readonly Difference[] {
  const outcome = compare(before, after, settingsFor(options), true);
  assertComplete(outcome);
  return outcome.differences;
}

/** The explanation as text. */
export function explain(
  before: unknown,
  after: unknown,
  options?: ObjectWhyOptions & ExplainOptions,
): string {
  // `maxDifferences` limits the comparison here; the text shows everything that was found.
  const { style, hints, labels, ...compareOptions } = options ?? {};
  return objectWhy(before, after, compareOptions).explain({
    ...(style && { style }),
    ...(hints && { hints }),
    ...(labels && { labels }),
    ...(options?.maxDifferences !== undefined && { maxDifferences: options.maxDifferences }),
  });
}

/**
 * Throws an `ObjectDifferenceError` unless both values are equal and the comparison is
 * complete. In the report, `expected` is the first value: "added" means that `actual` has more.
 */
export function assertEqual(actual: unknown, expected: unknown, options?: ObjectWhyOptions): void {
  const result = objectWhy(expected, actual, options);
  if (result.equal) return;
  const labels = { before: 'Expected value', after: 'Actual value' };
  throw new ObjectDifferenceError(result.explain({ maxDifferences: 20, labels }), result);
}

/** Checks the options once and returns `objectWhy()` with these options. */
export function createComparator(
  options: ObjectWhyOptions = {},
): (before: unknown, after: unknown) => ComparisonResult {
  const settings = settingsFor(options);
  return (before, after) => new Result(compare(before, after, settings, true));
}
