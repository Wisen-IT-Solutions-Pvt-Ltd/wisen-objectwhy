import { compileMatcher, compileMatchers, type Matcher } from './paths.js';
import type { ArrayKey, ArrayMode, ComparatorOutcome, ObjectWhyOptions } from './types.js';

export interface ArrayPlan {
  readonly mode: ArrayMode;
  readonly key?: ArrayKey | undefined;
}

/** Checked options with defaults and compiled path rules. */
export interface Settings {
  readonly maxDepth: number;
  readonly maxDifferences: number;
  readonly maxNodes: number;
  readonly arrays: ArrayPlan;
  readonly arrayRules: readonly (ArrayPlan & { readonly matches: Matcher })[];
  readonly ignoreOrder: boolean;
  readonly ignored: Matcher | undefined;
  readonly redacted: Matcher | undefined;
  readonly tolerance: number;
  readonly relativeTolerance: number;
  readonly hasTolerance: boolean;
  readonly normalize: ((text: string) => string) | undefined;
  readonly ignoreUndefined: boolean;
  readonly prototypes: boolean;
  readonly descriptors: boolean;
  readonly references: boolean;
  readonly nonEnumerable: boolean;
  readonly symbols: boolean;
  readonly invokeGetters: boolean;
  readonly comparators: readonly {
    readonly matches: Matcher | undefined;
    readonly test: ((a: unknown, b: unknown) => boolean) | undefined;
    readonly compare: (a: unknown, b: unknown) => ComparatorOutcome;
  }[];
  /** The result for a pair of objects depends on where the pair is. */
  readonly dependsOnPath: boolean;
  /** Values that are not identical in their direct properties may still be equal. */
  readonly fuzzy: boolean;
}

function limit(name: string, value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (value === Infinity || (Number.isInteger(value) && value >= 1)) return value;
  throw new TypeError(`${name} must be a positive integer or Infinity.`);
}

function tolerance(name: string, value: number | undefined): number {
  if (value === undefined) return 0;
  if (Number.isFinite(value) && value >= 0) return value;
  throw new TypeError(`${name} must be a finite number of at least 0.`);
}

function plan(mode: ArrayMode, key: ArrayKey | undefined): ArrayPlan {
  if (!['ordered', 'unordered', 'keyed'].includes(mode)) {
    throw new TypeError("The array mode must be 'ordered', 'unordered' or 'keyed'.");
  }
  if (mode === 'keyed' && typeof key !== 'function' && (typeof key !== 'string' || !key)) {
    throw new TypeError("The array mode 'keyed' needs a key: a property name or a function.");
  }
  return { mode, key };
}

function compile(options: ObjectWhyOptions): Settings {
  const { arrayMode, arrayKey, stringOptions = {} } = options;
  const { ignoreCase, trim, normalizeUnicode } = stringOptions;
  const absolute = tolerance('numericTolerance', options.numericTolerance);
  const relative = tolerance('relativeTolerance', options.relativeTolerance);
  const hasTolerance =
    options.numericTolerance !== undefined || options.relativeTolerance !== undefined;
  const ignored = compileMatchers(options.ignorePaths);
  const arrayRules = (options.arrayRules ?? []).map((rule) => ({
    ...plan(rule.mode, rule.key),
    matches: compileMatcher(rule.path),
  }));
  const comparators = (options.comparators ?? []).map(({ path, test, compare }) => {
    if (typeof compare !== 'function' || (path === undefined && typeof test !== 'function')) {
      throw new TypeError("A comparator needs a 'compare' function and a 'test' or a 'path'.");
    }
    return { matches: path === undefined ? undefined : compileMatcher(path), test, compare };
  });
  const normalize =
    ignoreCase || trim || normalizeUnicode
      ? (text: string) => {
          if (trim) text = text.trim();
          if (ignoreCase) text = text.toLowerCase();
          return normalizeUnicode ? text.normalize() : text;
        }
      : undefined;
  return {
    maxDepth: limit('maxDepth', options.maxDepth, 1000),
    maxDifferences: limit('maxDifferences', options.maxDifferences, 10_000),
    maxNodes: limit('maxNodes', options.maxNodes, 1_000_000),
    arrays: plan(arrayMode ?? (arrayKey === undefined ? 'ordered' : 'keyed'), arrayKey),
    arrayRules,
    ignoreOrder: options.ignoreOrder ?? false,
    ignored,
    redacted: compileMatchers(options.redactPaths),
    tolerance: absolute,
    relativeTolerance: relative,
    hasTolerance,
    normalize,
    ignoreUndefined: options.ignoreUndefined ?? false,
    prototypes: options.comparePrototypes ?? true,
    descriptors: options.compareDescriptors ?? false,
    references: options.compareReferences ?? false,
    nonEnumerable: options.includeNonEnumerable ?? false,
    symbols: options.includeSymbols ?? true,
    invokeGetters: options.invokeGetters ?? false,
    comparators,
    dependsOnPath:
      ignored !== undefined || arrayRules.length > 0 || comparators.some((c) => c.matches),
    fuzzy:
      ignored !== undefined ||
      hasTolerance ||
      normalize !== undefined ||
      comparators.length > 0 ||
      (options.ignoreUndefined ?? false) ||
      (options.invokeGetters ?? false),
  };
}

let defaults: Settings | undefined;

export const settingsFor = (options?: ObjectWhyOptions): Settings =>
  options ? compile(options) : (defaults ??= compile({}));
