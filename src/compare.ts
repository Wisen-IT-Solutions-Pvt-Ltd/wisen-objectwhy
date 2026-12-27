import { formatDate, formatNumber, plainText, preview, previewChange } from './describe.js';
import {
  arrayLength,
  elementsOf,
  errorText,
  getOwn,
  indexCount,
  isBinary,
  isBoxed,
  isObject,
  kindOf,
  lengthOf,
  mapEntries,
  mayHideState,
  ownKeys,
  samePrototype,
  setValues,
  typeOf,
  unbox,
} from './inspect.js';
import { matchItems, movedPositions } from './match.js';
import type { Settings } from './options.js';
import { formatPath, Noun, type Path, ROOT, segmentsOf } from './paths.js';
import { entryPath, REDACTED, redactValue, setPath } from './redact.js';
import type { ArrayKey, Difference, DifferenceKind } from './types.js';

type Limit = 'maxDepth' | 'maxNodes' | 'maxDifferences';
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** State shared by a comparison and the nested ones that match unordered items. */
interface Shared {
  readonly settings: Settings;
  nodes: number;
  stopped: boolean;
  nesting: number;
  readonly reasons: Map<Limit, string>;
  readonly pairs: PairSet;
}

/** Remembers pairs of objects. Most objects are only ever compared with one other object. */
class PairSet {
  private readonly first = new Map<object, object>();
  private readonly more = new Map<object, Set<object>>();

  has(a: object, b: object): boolean {
    return this.first.get(a) === b || (this.more.get(a)?.has(b) ?? false);
  }

  add(a: object, b: object): void {
    if (!this.first.has(a)) this.first.set(a, b);
    else if (this.more.has(a)) this.more.get(a)!.add(b);
    else this.more.set(a, new Set([b]));
  }

  delete(a: object, b: object): void {
    if (this.first.get(a) === b) this.first.delete(a);
    else this.more.get(a)?.delete(b);
  }
}

/** One step of an array, Map or Set comparison. A missing `a` or `b` means added or removed. */
interface Item {
  readonly path: Path;
  readonly a?: { readonly value: unknown };
  readonly b?: { readonly value: unknown };
  readonly move?: readonly [number, number];
}

/** An opened pair of objects. Its children are visited one by one. */
interface Frame {
  readonly a: object;
  readonly b: object;
  readonly path: Path;
  readonly depth: number;
  /** Number of differences when the frame was opened. */
  readonly start: number;
  /** Elements of dense arrays, visited by index. */
  length: number;
  items: readonly Item[];
  keysA: readonly PropertyKey[];
  keysB: readonly PropertyKey[];
  /** Non-enumerable properties count as well. */
  all: boolean;
  /** A key of `a` was not found in `b`. */
  missing: boolean;
  paired: boolean;
  next: number;
}

const NOUNS = {
  [Noun.Root]: 'Value',
  [Noun.Property]: 'Property',
  [Noun.Element]: 'Array element',
  [Noun.Entry]: 'Map entry',
  [Noun.ObjectKeyEntry]: 'Map entry',
  [Noun.SetValue]: 'Set value',
};

const FLAGS = ['enumerable', 'writable', 'configurable'] as const;
const NONE: readonly never[] = [];

/** Error details that engines add and that differ for every error. */
const ERROR_NOISE = /^(stack|fileName|(line|column)(Number)?|sourceURL|original(Line|Column))$/;

/** What a comparison found. */
export interface Outcome {
  readonly differences: readonly Difference[];
  /** A difference was found. */
  readonly different: boolean;
  /** Something could not be compared. */
  readonly failed: boolean;
  /** Which limits were reached. */
  readonly limits: string | undefined;
}

export function compare(a: unknown, b: unknown, settings: Settings, collect: boolean): Outcome {
  const reasons = new Map<Limit, string>();
  const outcome = comparePair(a, b, ROOT, 0, collect, {
    settings,
    nodes: 0,
    stopped: false,
    nesting: 0,
    reasons,
    pairs: new PairSet(),
  });
  return { ...outcome, limits: reasons.size ? [...reasons.values()].join('; ') : undefined };
}

/**
 * Compares one pair of values. Without `collect` it stops at the first difference.
 * A closure instead of a class, because minifiers can shorten its internal names.
 */
function comparePair(
  first: unknown,
  second: unknown,
  origin: Path,
  level: number,
  collect: boolean,
  shared: Shared,
): Omit<Outcome, 'limits'> {
  const { settings, reasons, pairs } = shared;
  const differences: Difference[] = [];
  const stack: Frame[] = [];
  /** Differences that only say "same content, different object". */
  const references = new Set<Difference>();
  let different = false;
  let failed = false;
  let stopped = false;
  /** Where the comparison is, for errors thrown by proxies and callbacks. */
  let current = origin;

  function run(): void {
    current = origin;
    try {
      count();
      if (!settings.ignored?.(origin)) visit(first, second, origin, level);
    } catch (error) {
      fail(current, error);
    }
    const kept: Frame[] = [];
    while (stack.length && !stopped && !shared.stopped) {
      const frame = stack[stack.length - 1]!;
      let more = true;
      try {
        more = step(frame);
      } catch (error) {
        fail(current, error);
      }
      if (more) continue;
      stack.pop();
      finish(frame);
      if (frame.paired && shared.nesting) kept.push(frame);
    }
    // Pairs found by a nested comparison hold only under its assumptions.
    if (shared.nesting) {
      for (const frame of [...kept, ...stack]) {
        if (frame.paired) pairs.delete(frame.a, frame.b);
      }
    }
  }

  function count(): void {
    if (++shared.nodes > settings.maxNodes) {
      limit('maxNodes', settings.maxNodes);
      shared.stopped = true;
    }
  }

  function limit(name: Limit, value: number, path?: Path): void {
    if (reasons.has(name)) return;
    const where = path ? ` at ${formatPath(path) || 'the top level'}` : '';
    reasons.set(name, `${name} (${value}) reached${where}`);
  }

  /** Visits the next child. Returns false when there are none left. */
  function step(frame: Frame): boolean {
    current = frame.path;
    let index = frame.next++;
    if (index < frame.length) {
      count();
      compareSlots(frame, index, getOwn(frame.a, index), getOwn(frame.b, index));
      return true;
    }
    index -= frame.length;
    if (index < frame.items.length) {
      count();
      compareItem(frame.items[index]!, frame.depth + 1);
      return true;
    }
    index -= frame.items.length;
    const { keysA, keysB, a, b } = frame;
    if (index < keysA.length) {
      count();
      const key = keysA[index]!;
      const inB = getOwn(b, key);
      if (!inB || !(inB.enumerable || frame.all)) frame.missing = true;
      compareSlots(frame, key, getOwn(a, key), inB);
      return true;
    }
    // The same number of keys and none missing: `b` has no others.
    if (!frame.missing && keysA.length === keysB.length) return false;
    index -= keysA.length;
    if (index >= keysB.length) return false;
    count();
    const key = keysB[index]!;
    const inA = getOwn(a, key);
    if (!inA || !(inA.enumerable || frame.all)) {
      compareSlots(frame, key, inA, getOwn(b, key));
    }
    return true;
  }

  function compareSlots(
    frame: Frame,
    key: PropertyKey,
    inA: PropertyDescriptor | undefined,
    inB: PropertyDescriptor | undefined,
  ): void {
    const visible = inA && inB && (frame.all || (inA.enumerable && inB.enumerable));
    if (visible && !settings.descriptors && 'value' in inA && 'value' in inB) {
      if (Object.is(inA.value, inB.value)) return;
    }

    const noun = typeof key === 'number' ? Noun.Element : Noun.Property;
    const path: Path = { parent: frame.path, key, noun };
    current = path;
    if (settings.ignored?.(path)) return;

    const a = settings.invokeGetters ? evaluate(inA, frame.a) : inA;
    const b = settings.invokeGetters ? evaluate(inB, frame.b) : inB;
    if (!a || !b) {
      const only = (a ?? b)!;
      if (settings.ignoreUndefined && 'value' in only && only.value === undefined) return;
      const value: unknown = 'value' in only ? only.value : (only.get ?? only.set);
      const what = 'value' in only ? NOUNS[noun] : 'Accessor property';
      addOrRemove(path, a && { value }, b && { value }, what);
      return;
    }
    if (!visible) {
      const change = a.enumerable ? 'is no longer' : 'became';
      emit('descriptor_changed', path, `Property ${change} enumerable.`);
      return;
    }
    if (settings.descriptors) compareFlags(inA, inB, path);
    if ('value' in a && 'value' in b) {
      visit(a.value, b.value, path, frame.depth + 1);
    } else if (a.get !== b.get || a.set !== b.set) {
      const describe = (d: PropertyDescriptor) => ('value' in d ? 'a value' : 'an accessor');
      const change =
        describe(a) === describe(b)
          ? 'The getter or setter was replaced; it was not called.'
          : `Property changed from ${describe(a)} to ${describe(b)}; the getter was not called.`;
      emit('descriptor_changed', path, change);
    }
  }

  /** Runs a getter, but only for the option `invokeGetters`. */
  function evaluate(
    descriptor: PropertyDescriptor | undefined,
    owner: object,
  ): PropertyDescriptor | undefined {
    if (!descriptor?.get) return descriptor;
    const { enumerable, configurable } = descriptor;
    const value: unknown = descriptor.get.call(owner);
    return { value, enumerable: enumerable!, configurable: configurable! };
  }

  function compareFlags(a: PropertyDescriptor, b: PropertyDescriptor, path: Path): void {
    const changed = FLAGS.filter((flag) => a[flag] !== b[flag]);
    if (!changed.length) return;
    const text = changed.map((flag) => `${flag} ${String(a[flag])} → ${String(b[flag])}`);
    emit('descriptor_changed', path, `Property flags changed: ${text.join(', ')}`);
  }

  function compareItem({ path, a, b, move }: Item, depth: number): void {
    current = path;
    if (settings.ignored?.(path)) return;
    if (move) {
      const difference = emit(
        'array_order_changed',
        path,
        `Array element moved from index ${move[0]} to index ${move[1]}.`,
      );
      if (difference) [difference.before, difference.after] = move;
    } else if (a && b) {
      visit(a.value, b.value, path, depth);
    } else {
      addOrRemove(path, a, b, NOUNS[path.noun]);
    }
  }

  function addOrRemove(
    path: Path,
    a: { value: unknown } | undefined,
    b: { value: unknown } | undefined,
    noun: string,
  ): void {
    emit(a ? 'removed' : 'added', path, `${noun} ${a ? 'removed' : 'added'}.`, a, b);
  }

  /** Compares two values that exist on both sides. */
  function visit(a: unknown, b: unknown, path: Path, depth: number): void {
    if (Object.is(a, b)) return;

    if (collect && settings.redacted?.(path)) {
      // Nothing below a redacted path is reported, not even property names.
      if (equalWithin(a, b, path, depth)) return;
      const message = `Value changed from ${REDACTED} to ${REDACTED}.`;
      emit('value_changed', path, message, { value: a }, { value: b });
      return;
    }

    for (const { matches, test, compare } of settings.comparators) {
      if ((matches && !matches(path)) || (test && !test(a, b))) continue;
      const outcome = compare(a, b);
      if (outcome === undefined) continue;
      const { equal, message = 'Value changed' } =
        typeof outcome === 'boolean' ? { equal: outcome } : outcome;
      if (!equal) change('value_changed', path, a, b, message.replace(/[.:]$/, ''));
      return;
    }

    const kind = kindOf(a);
    if (kind !== kindOf(b)) {
      if (collect) {
        const message = `Type changed: ${typeOf(a)} → ${typeOf(b)}`;
        emit('type_changed', path, message, { value: a }, { value: b });
      } else different = stopped = true;
      return;
    }
    if (isObject(a)) {
      open(kind, a, b as object, path, depth);
    } else if (kind === 'function') {
      const message = 'Function changed: not the same function.';
      emit('reference_changed', path, message, { value: a }, { value: b });
    } else if (
      !(kind === 'number' && settings.hasTolerance && isClose(a as number, b as number)) &&
      !(
        kind === 'string' &&
        settings.normalize &&
        settings.normalize(a as string) === settings.normalize(b as string)
      )
    ) {
      const what = path.noun === Noun.Element ? 'Array element' : 'Value';
      change('value_changed', path, a, b, `${what} changed`);
    }
  }

  function isClose(a: number, b: number): boolean {
    const gap = Math.abs(a - b);
    const { tolerance, relativeTolerance } = settings;
    return (
      Number.isFinite(gap) &&
      (gap <= tolerance || gap <= relativeTolerance * Math.max(Math.abs(a), Math.abs(b)))
    );
  }

  /** Reports `text: a → b`. */
  function change(kind: DifferenceKind, path: Path, a: unknown, b: unknown, text: string): void {
    if (!collect) {
      different = stopped = true;
      return;
    }
    const { redacted } = settings;
    const shown = redacted
      ? [redactValue(a, path, redacted), redactValue(b, path, redacted)]
      : [a, b];
    const message = `${text}: ${previewChange(shown[0], shown[1])}`;
    emit(kind, path, message, { value: a }, { value: b });
  }

  /** Compares two objects of the same kind and prepares their children. */
  function open(kind: string, a: object, b: object, path: Path, depth: number): void {
    if (!collect && settings.references && !shared.nesting) {
      different = stopped = true;
      return;
    }
    // Only objects that contain objects can be part of a cycle, so a pair is remembered when a
    // child is opened. Arrays, Maps and Sets may be matched before their children are visited.
    const parent = stack[stack.length - 1];
    if (parent && !parent.paired) pair(parent);
    if (pairs.has(a, b)) return;
    if (depth >= settings.maxDepth) {
      limit('maxDepth', settings.maxDepth, path);
      return;
    }

    const start = differences.length;
    if (settings.prototypes && !samePrototype(a, b)) {
      const message = `Prototype changed: ${typeOf(a)} → ${typeOf(b)}`;
      emit('prototype_changed', path, message, undefined, undefined, [typeOf(a), typeOf(b)]);
      if (stopped) return;
    }

    const frame: Frame = {
      a,
      b,
      path,
      depth,
      start,
      length: 0,
      items: NONE,
      keysA: NONE,
      keysB: NONE,
      all: settings.nonEnumerable || kind === 'Error',
      missing: false,
      paired: false,
      next: 0,
    };

    stack.push(frame);
    if (/^(array|Map|Set)$/.test(kind)) pair(frame);

    if (kind === 'opaque') {
      opaque(a, b, path);
      return;
    }
    if (isBoxed(kind) || isBinary(kind) || kind === 'Map' || kind === 'Set') {
      let same: boolean;
      try {
        same = compareContent(kind, frame);
      } catch (error) {
        if (!(error instanceof TypeError) || current !== path) throw error;
        fail(
          path,
          new TypeError(
            `the content of this ${kind} cannot be read. It may be a Proxy or a detached buffer`,
          ),
        );
        return;
      }
      if (!same) return;
    }

    if (kind === 'array') {
      openArray(frame);
    } else if (!isBinary(kind)) {
      frame.keysA = keysOf(a, frame.all);
      frame.keysB = keysOf(b, frame.all);
      if (kind === 'Error') {
        const isUseful = (owner: object) => (key: PropertyKey) =>
          typeof key !== 'string' ||
          !ERROR_NOISE.test(key) ||
          (key !== 'stack' && getOwn(owner, key)!.enumerable!);
        frame.keysA = frame.keysA.filter(isUseful(a));
        frame.keysB = frame.keysB.filter(isUseful(b));
      } else if (
        kind === 'object' &&
        !frame.keysA.length &&
        !frame.keysB.length &&
        mayHideState(a) &&
        !Reflect.ownKeys(a).length
      ) {
        opaque(a, b, path);
      }
    }
  }

  function pair(frame: Frame): void {
    pairs.add(frame.a, frame.b);
    frame.paired = true;
  }

  function opaque(a: object, b: object, path: Path): void {
    const message = `${typeOf(a)} is not the same object, and its content cannot be inspected.`;
    emit('reference_changed', path, message, { value: a }, { value: b });
  }

  function keysOf(value: object, all: boolean): PropertyKey[] {
    return ownKeys(value, settings.symbols, all);
  }

  /** Dates, buffers, Maps and so on. Returns false when the difference is already reported. */
  function compareContent(kind: string, frame: Frame): boolean {
    const { a, b, path } = frame;
    if (kind === 'Map') {
      frame.items = mapItems(mapEntries(a), mapEntries(b), path, frame.depth + 1);
      return true;
    }
    if (kind === 'Set') {
      const at = (index: number) => setPath(path, index);
      frame.items = unorderedItems(setValues(a), setValues(b), at, at, frame.depth + 1);
      return true;
    }
    if (isBinary(kind)) {
      const message = compareBinary(kind, a, b);
      if (message) emit('value_changed', path, message, { value: a }, { value: b });
      return !message;
    }
    const x = unbox(kind, a);
    const y = unbox(kind, b);
    if (Object.is(x, y)) return true;
    if (kind === 'Date') {
      const message = `Date changed: ${formatDate(x as number)} → ${formatDate(y as number)}`;
      emit('value_changed', path, message, { value: a }, { value: b });
    } else {
      change('value_changed', path, a, b, `${kind} changed`);
    }
    return false;
  }

  function compareBinary(kind: string, a: object, b: object): string | undefined {
    const x = elementsOf(kind, a);
    const y = elementsOf(kind, b);
    const length = lengthOf(x);
    if (length !== lengthOf(y)) return `${kind} length changed: ${length} → ${lengthOf(y)}`;
    const { hasTolerance } = settings;
    let changed = 0;
    let first = 0;
    for (let i = 0; i < length; i++) {
      const [p, q] = [x[i], y[i]];
      if (p === q ? p !== 0 || Object.is(p, q) : p !== p && q !== q) continue;
      if (hasTolerance && typeof p === 'number' && isClose(p, q as number)) continue;
      if (!changed++) first = i;
      if (!collect) break;
    }
    if (!changed) return undefined;
    const text = (value: unknown) =>
      typeof value === 'number' ? formatNumber(value) : preview(value);
    return `${kind} changed: ${changed} of ${length} elements differ, first at index ${first} (${text(x[first])} → ${text(y[first])})`;
  }

  function openArray(frame: Frame): void {
    const { a, b, path } = frame;
    const plan = settings.arrayRules.find((rule) => rule.matches(path)) ?? settings.arrays;
    const lengths = [arrayLength(a), arrayLength(b)] as const;
    const keys = [a, b].map((array) =>
      // Only a list with hidden properties contains `length`.
      frame.all ? keysOf(array, true).filter((key) => key !== 'length') : keysOf(array, false),
    ) as [PropertyKey[], PropertyKey[]];
    const counts = [indexCount(keys[0], lengths[0]), indexCount(keys[1], lengths[1])] as const;
    const shorter = Math.min(...lengths);

    if (plan.mode === 'ordered') {
      if (counts[0] === lengths[0] && counts[1] === lengths[1]) {
        frame.length = Math.max(...lengths);
        frame.keysA = keys[0].slice(counts[0]);
        frame.keysB = keys[1].slice(counts[1]);
      } else {
        // With holes, only the indexes that exist are visited.
        const numeric = (side: 0 | 1) =>
          keys[side].map((key, i) => (i < counts[side] ? Number(key) : key));
        frame.keysA = numeric(0);
        frame.keysB = numeric(1);
        frame.missing = true;
      }
    } else {
      const read = (array: object, side: 0 | 1) =>
        keys[side].slice(0, counts[side]).flatMap((key) => {
          const index = Number(key);
          if (settings.ignored?.({ parent: path, key: index, noun: Noun.Element })) return [];
          const descriptor = getOwn(array, index)!;
          const slot = settings.invokeGetters ? evaluate(descriptor, array)! : descriptor;
          return [{ index, value: 'value' in slot ? (slot.value as unknown) : slot.get }];
        });
      const [x, y] = [read(a, 0), read(b, 1)];
      if (plan.mode === 'keyed') {
        frame.items = keyedItems(x, y, path, plan.key!);
      } else {
        const at = (side: typeof x) => (i: number) => ({
          parent: path,
          key: side[i]!.index,
          noun: Noun.Element,
        });
        const values = (side: typeof x) => side.map((element) => element.value);
        frame.items = unorderedItems(values(x), values(y), at(x), at(y), frame.depth + 1);
      }
      frame.keysA = keys[0].slice(counts[0]);
      frame.keysB = keys[1].slice(counts[1]);
    }

    // Added and removed elements already explain a new length; trailing holes do not.
    if (lengths[0] !== lengths[1]) {
      const side = lengths[0] > lengths[1] ? 0 : 1;
      const last = counts[side] ? Number(keys[side][counts[side] - 1]) : -1;
      const explained =
        plan.mode === 'ordered' ? last >= shorter : frame.items.some((item) => !item.a || !item.b);
      if (!explained) {
        const difference = emit(
          'array_length_changed',
          path,
          `Array length changed: ${lengths[0]} → ${lengths[1]}`,
        );
        if (difference) [difference.before, difference.after] = lengths;
      }
    }
  }

  function keyedItems(
    a: readonly { index: number; value: unknown }[],
    b: readonly { index: number; value: unknown }[],
    parent: Path,
    arrayKey: ArrayKey,
  ): Item[] {
    const keyOf = (value: unknown): unknown => {
      if (typeof arrayKey === 'function') return arrayKey(value);
      return isObject(value) ? getOwn(value, arrayKey)?.value : undefined;
    };
    const at = (index: number): Path => ({ parent, key: index, noun: Noun.Element });
    // Elements with the same key, or without a key, are paired in their order of appearance.
    const waiting = new Map<unknown, number[]>();
    for (let j = b.length - 1; j >= 0; j--) {
      const key = keyOf(b[j]!.value) ?? undefined;
      const queue = waiting.get(key);
      if (queue) queue.push(j);
      else waiting.set(key, [j]);
    }
    const used = new Set<number>();
    const matched: [number, number][] = [];
    const items = a.map((element, i): Item => {
      const j = waiting.get(keyOf(element.value) ?? undefined)?.pop();
      if (j === undefined) return { path: at(element.index), a: element };
      used.add(j);
      matched.push([i, j]);
      return { path: at(element.index), a: element, b: b[j]! };
    });
    b.forEach((element, j) => {
      if (!used.has(j)) items.push({ path: at(element.index), b: element });
    });
    if (!settings.ignoreOrder) {
      for (const position of movedPositions(matched.map(([, j]) => j))) {
        const [i, j] = matched[position]!;
        const from = a[i]!.index;
        items.push({ path: at(from), move: [from, b[j]!.index] });
      }
    }
    return items;
  }

  /** The items of `a` and `b` that have no equal partner. */
  function unorderedItems(
    a: readonly unknown[],
    b: readonly unknown[],
    pathInA: (index: number) => Path,
    pathInB: (index: number) => Path,
    depth: number,
  ): Item[] {
    const equal = (i: number, j: number) => equalWithin(a[i], b[j], pathInA(i), depth);
    const partners = matchItems(a, b, equal, settings.fuzzy);
    const used = new Set(partners);
    const items: Item[] = [];
    a.forEach((value, i) => {
      if (partners[i] === -1) items.push({ path: pathInA(i), a: { value } });
    });
    b.forEach((value, j) => {
      if (!used.has(j)) items.push({ path: pathInB(j), b: { value } });
    });
    return items;
  }

  function mapItems(
    a: readonly [unknown, unknown][],
    b: readonly [unknown, unknown][],
    path: Path,
    depth: number,
  ): Item[] {
    const indexInB = new Map(b.map(([key], j) => [key, j]));
    const partners = a.map(([key]) => indexInB.get(key) ?? -1);
    const isFree = (side: readonly [unknown, unknown][], used: (i: number) => boolean) =>
      [...side.keys()].filter((i) => !used(i) && isObject(side[i]![0]));

    // Object keys that are not identical are paired by content: first together with an equal
    // value, then by the key alone.
    for (const withValue of [true, false]) {
      const used = new Set(partners);
      const freeA = isFree(a, (i) => partners[i] !== -1);
      const freeB = isFree(b, (j) => used.has(j));
      if (!freeA.length || !freeB.length) break;
      const equal = (i: number, j: number) => {
        const [x, y] = [a[freeA[i]!]!, b[freeB[j]!]!];
        const at = entryPath(path, x[0], freeA[i]!);
        return (
          equalWithin(x[0], y[0], at, depth) && (!withValue || equalWithin(x[1], y[1], at, depth))
        );
      };
      const keys = (side: readonly [unknown, unknown][], free: number[]) =>
        free.map((i) => side[i]![0]);
      matchItems(keys(a, freeA), keys(b, freeB), equal, settings.fuzzy).forEach((j, i) => {
        if (j !== -1) partners[freeA[i]!] = freeB[j]!;
      });
    }

    const used = new Set(partners);
    const items = a.map(([key, value], i): Item => {
      const partner = b[partners[i]!];
      const at = entryPath(path, key, i);
      return partner
        ? { path: at, a: { value }, b: { value: partner[1] } }
        : { path: at, a: { value } };
    });
    b.forEach(([key, value], j) => {
      if (!used.has(j)) items.push({ path: entryPath(path, key, j), b: { value } });
    });
    return items;
  }

  /**
   * A nested comparison that only asks whether two values are equal. When that cannot be
   * found out, the whole comparison is incomplete, and no difference is claimed here.
   */
  function equalWithin(a: unknown, b: unknown, path: Path, depth: number): boolean {
    if (shared.stopped) return true;
    // Nested matching uses the call stack, unlike everything else.
    if (shared.nesting >= 100) {
      limit('maxDepth', 100, path);
      return true;
    }
    shared.nesting++;
    const nested = comparePair(a, b, path, depth, false, shared);
    shared.nesting--;
    if (nested.different) return false;
    if (nested.failed) fail(path, undefined);
    return true;
  }

  function fail(path: Path, error: unknown): void {
    failed = true;
    if (!collect) return;
    let reason = 'a part of this value could not be compared';
    // An error message may repeat values, so it is left out when something must be redacted.
    if (error !== undefined && !settings.redacted) {
      try {
        reason = isObject(error)
          ? errorText(error, 'message')
          : preview(error).replace(/^"|"$/g, '');
      } catch {
        // Keep the general reason.
      }
    }
    emit('comparison_error', path, `Comparison failed: ${plainText(reason)}.`);
  }

  function emit(
    kind: DifferenceKind,
    path: Path,
    message: string,
    a?: { value: unknown },
    b?: { value: unknown },
    types?: readonly [string, string],
  ): Mutable<Difference> | undefined {
    if (kind !== 'comparison_error') different = true;
    if (!collect) {
      stopped = different;
      return undefined;
    }
    const { maxDifferences, redacted } = settings;
    if (differences.length >= maxDifferences) {
      limit('maxDifferences', maxDifferences);
      stopped = true;
      return undefined;
    }
    const difference: Mutable<Difference> = {
      kind,
      path: formatPath(path),
      pathSegments: segmentsOf(path),
      message,
    };
    const hide = redacted?.(path) ?? false;
    const capture = (value: unknown) => (redacted ? redactValue(value, path, redacted) : value);
    if (a) {
      difference.before = capture(a.value);
      if (!hide) difference.beforeType = typeOf(a.value);
    }
    if (b) {
      difference.after = capture(b.value);
      if (!hide) difference.afterType = typeOf(b.value);
    }
    if (types) [difference.beforeType, difference.afterType] = types;
    if (hide) difference.redacted = true;
    differences.push(difference);
    return difference;
  }

  function finish(frame: Frame): void {
    const found = differences.length - frame.start;
    if (
      settings.references &&
      collect &&
      !reasons.size &&
      differences.slice(frame.start).every((difference) => references.has(difference))
    ) {
      differences.length = frame.start;
      const message = 'Same content, but not the same object.';
      const difference = emit(
        'reference_changed',
        frame.path,
        message,
        { value: frame.a },
        {
          value: frame.b,
        },
      );
      if (difference) references.add(difference);
    }
    // An equal pair stays known, so shared objects are compared once. A different pair is
    // forgotten, so that it is reported at every path where it appears.
    if (
      frame.paired &&
      (settings.dependsOnPath || found || failed || differences.length > frame.start)
    ) {
      pairs.delete(frame.a, frame.b);
      frame.paired = false;
    }
  }

  run();
  return { differences, different, failed };
}
