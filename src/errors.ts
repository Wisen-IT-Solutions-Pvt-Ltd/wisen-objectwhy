import type { ComparisonResult, Difference } from './types.js';

/** Thrown by `assertEqual()`. `result` has the details. */
export class ObjectDifferenceError extends Error {
  readonly result: ComparisonResult;

  constructor(message: string, result: ComparisonResult) {
    super(message);
    this.name = 'ObjectDifferenceError';
    // Test runners print stack and message; the result would repeat them.
    Object.defineProperty(this, 'result', { enumerable: false, writable: true });
    this.result = result;
  }
}

/**
 * Thrown by `diff()` when a limit or an unreadable value made the comparison incomplete, and
 * by `isEqual()` when that leaves the answer open.
 */
export class IncompleteComparisonError extends Error {
  /** What `diff()` found until then. */
  readonly differences: readonly Difference[];

  constructor(reason: string | undefined, differences: readonly Difference[]) {
    super(`Incomplete comparison: ${reason ?? 'a value could not be compared'}.`);
    this.name = 'IncompleteComparisonError';
    Object.defineProperty(this, 'differences', { enumerable: false, writable: true });
    this.differences = differences;
  }
}
