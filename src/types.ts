export type DifferenceKind =
  | 'added'
  | 'removed'
  | 'value_changed'
  | 'type_changed'
  | 'array_length_changed'
  | 'array_order_changed'
  | 'prototype_changed'
  | 'reference_changed'
  | 'descriptor_changed'
  | 'comparison_error';

export interface Difference {
  readonly kind: DifferenceKind;
  /** Readable path such as `users[0].name`. Empty for the compared values themselves. */
  readonly path: string;
  /** The same path as separate keys. Array indexes are numbers. */
  readonly pathSegments: readonly PropertyKey[];
  /** Only present when there is a first value, so a missing property differs from `undefined`. */
  readonly before?: unknown;
  /** Only present when there is a second value. */
  readonly after?: unknown;
  readonly beforeType?: string;
  readonly afterType?: string;
  readonly message: string;
  /** Set when `before` and `after` were replaced because of `redactPaths`. */
  readonly redacted?: true;
}

export interface DifferenceSummary {
  readonly total: number;
  readonly added: number;
  readonly removed: number;
  /** `value_changed` */
  readonly modified: number;
  readonly typeChanged: number;
  readonly reordered: number;
  /** Length, prototype, reference and descriptor changes, and comparison errors. */
  readonly other: number;
}

/**
 * - string: a path, where `*` is one segment and `**` any number of segments
 * - RegExp: tested against the readable path
 * - function: receives the path segments and the readable path
 */
export type PathMatcher =
  string | RegExp | ((segments: readonly PropertyKey[], path: string) => boolean);

export type ArrayMode = 'ordered' | 'unordered' | 'keyed';
export type ArrayKey = string | ((value: unknown) => unknown);

export interface ArrayRule {
  /** The path of the array itself, for example `users` or `orders[*].items`. */
  readonly path: PathMatcher;
  readonly mode: ArrayMode;
  /** Required for `keyed`. */
  readonly key?: ArrayKey;
}

export interface StringComparisonOptions {
  readonly ignoreCase?: boolean;
  readonly trim?: boolean;
  /** Compare in Unicode normalization form NFC. */
  readonly normalizeUnicode?: boolean;
}

export type ComparatorOutcome =
  boolean | { readonly equal: boolean; readonly message?: string } | undefined;

/* eslint-disable @typescript-eslint/no-explicit-any -- callers narrow the values in `test` */
export interface CustomComparator {
  /** Use this comparator only at matching paths. */
  readonly path?: PathMatcher;
  /** Use this comparator only for these values. */
  readonly test?: (before: any, after: any) => boolean;
  /** Return `undefined` to leave the decision to the next comparator or the default rules. */
  readonly compare: (before: any, after: any) => ComparatorOutcome;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface ObjectWhyOptions {
  /** How many levels of nested objects to open. Default 1000. */
  readonly maxDepth?: number;
  /** Default 10000. */
  readonly maxDifferences?: number;
  /** How many pairs of values to visit. Default 1000000. */
  readonly maxNodes?: number;

  /** Default `ordered`, or `keyed` when `arrayKey` is given. */
  readonly arrayMode?: ArrayMode;
  readonly arrayKey?: ArrayKey;
  /** Array modes for single paths. The first match wins over `arrayMode`. */
  readonly arrayRules?: readonly ArrayRule[];
  /** Do not report moved elements of `keyed` arrays. Default false. */
  readonly ignoreOrder?: boolean;

  readonly ignorePaths?: readonly PathMatcher[];
  readonly redactPaths?: readonly PathMatcher[];

  /** Largest accepted absolute difference between two numbers. */
  readonly numericTolerance?: number;
  /** Largest accepted difference relative to the larger number, for example 0.01 for 1 %. */
  readonly relativeTolerance?: number;
  readonly stringOptions?: StringComparisonOptions;
  /** Treat a missing property like one that is `undefined`. Default false. */
  readonly ignoreUndefined?: boolean;

  /** Default true. */
  readonly comparePrototypes?: boolean;
  /** Compare the writable, enumerable and configurable flags. Default false. */
  readonly compareDescriptors?: boolean;
  /** Report objects with the same content that are not the same object. Default false. */
  readonly compareReferences?: boolean;
  /** Default false. */
  readonly includeNonEnumerable?: boolean;
  /** Default true. */
  readonly includeSymbols?: boolean;
  /** Run own getters and compare what they return. Default false. */
  readonly invokeGetters?: boolean;

  readonly comparators?: readonly CustomComparator[];
}

/** Returns a note for some of the differences. */
export type HintFinder = (differences: readonly Difference[]) => ReadonlyMap<Difference, string>;

export type ExplainStyle = 'detailed' | 'compact' | 'summary' | 'tree' | 'json' | 'markdown';

export interface ExplainOptions {
  /** Default `detailed`. */
  readonly style?: ExplainStyle;
  /** How many differences to print; the rest is counted. Default 100. Not used by `json`. */
  readonly maxDifferences?: number;
  /** Adds likely reasons: pass `findHints` from `wisen-objectwhy/hints`. */
  readonly hints?: HintFinder;
  /** Default `Previous value` and `Current value`. */
  readonly labels?: { readonly before: string; readonly after: string };
}

export interface SerializableDifference {
  readonly kind: DifferenceKind;
  readonly path: string;
  readonly pathSegments: readonly (string | number)[];
  readonly before?: unknown;
  readonly after?: unknown;
  readonly beforeType?: string;
  readonly afterType?: string;
  readonly message: string;
  readonly redacted?: true;
}

export interface SerializableComparisonResult {
  readonly equal: boolean;
  readonly complete: boolean;
  readonly truncated: boolean;
  readonly truncationReason?: string;
  readonly summary: DifferenceSummary;
  readonly differences: readonly SerializableDifference[];
}

export interface ComparisonResult {
  /** True only when the comparison is complete and found nothing. */
  readonly equal: boolean;
  /** False when a limit was reached or a part could not be compared. */
  readonly complete: boolean;
  readonly differences: readonly Difference[];
  readonly summary: DifferenceSummary;
  /** True when `maxDepth`, `maxNodes` or `maxDifferences` was reached. */
  readonly truncated: boolean;
  readonly truncationReason?: string;

  explain(options?: ExplainOptions): string;
  /** Plain data that `JSON.stringify()` can always write. */
  toJSON(): SerializableComparisonResult;
  toMarkdown(): string;
}
