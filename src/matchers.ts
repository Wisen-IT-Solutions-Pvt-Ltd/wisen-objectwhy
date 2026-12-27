import { findHints } from './hints.js';
import { objectWhy, type ObjectWhyOptions } from './index.js';

/**
 * A matcher for `expect.extend()` in Vitest and Jest:
 * `expect(actual).toEqualWhy(expected, options)`.
 */
export function toEqualWhy(
  actual: unknown,
  expected: unknown,
  options?: ObjectWhyOptions,
): { pass: boolean; message: () => string } {
  const result = objectWhy(expected, actual, options);
  return {
    pass: result.equal,
    message: () =>
      result.equal
        ? 'Expected the values to be different, but they are equal.'
        : result.explain({
            hints: findHints,
            maxDifferences: 20,
            labels: { before: 'Expected value', after: 'Actual value' },
          }),
  };
}
