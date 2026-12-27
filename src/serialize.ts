import {
  arrayLength,
  elementsOf,
  errorText,
  isBinary,
  isBoxed,
  isObject,
  kindOf,
  lengthOf,
  mapEntries,
  nameOfFunction,
  ownKeys,
  readSlot,
  setValues,
  typeOf,
  unbox,
} from './inspect.js';
import type {
  ComparisonResult,
  Difference,
  SerializableComparisonResult,
  SerializableDifference,
} from './types.js';

const MAX_DEPTH = 20;
const MAX_ITEMS = 1000;
const MAX_NODES = 100_000;

const tag = (type: string, extra?: object) => ({ $type: type, ...extra });

/** Turns any value into data for JSON. What JSON cannot express becomes `{ $type: … }`. */
export function createEncoder(): (value: unknown) => unknown {
  let nodes = 0;
  const ancestors = new Set<object>();

  const slot = (owner: object, key: PropertyKey): unknown => {
    const found = readSlot(owner, key);
    if (!found) return tag('hole');
    return 'value' in found ? encode(found.value) : tag('accessor');
  };

  const items = <T>(all: readonly T[], convert: (item: T) => unknown): unknown[] => {
    const result = all.slice(0, MAX_ITEMS).map(convert);
    if (all.length > MAX_ITEMS) result.push(tag('truncated', { omitted: all.length - MAX_ITEMS }));
    return result;
  };

  const properties = (owner: object): Record<string, unknown> => {
    const target: Record<string, unknown> = {};
    const set = (key: string, value: unknown) =>
      // defineProperty, because `target.__proto__ = value` would change the prototype.
      Object.defineProperty(target, key, { value, enumerable: true, configurable: true });
    const keys = ownKeys(owner);
    for (const key of keys.slice(0, MAX_ITEMS)) set(String(key), slot(owner, key));
    if (keys.length > MAX_ITEMS) set('…', tag('truncated', { omitted: keys.length - MAX_ITEMS }));
    return target;
  };

  const encodeObject = (value: object, kind: string): unknown => {
    if (kind === 'array') {
      const length = arrayLength(value);
      const indexes = Array.from({ length: Math.min(length, MAX_ITEMS) }, (_, i) => i);
      const result = indexes.map((i) => slot(value, i));
      if (length > MAX_ITEMS) result.push(tag('truncated', { omitted: length - MAX_ITEMS }));
      return result;
    }
    const type = typeOf(value);
    if (kind === 'opaque') return tag(type);
    if (kind === 'Date') {
      const time = unbox(kind, value) as number;
      return tag(type, { value: Number.isNaN(time) ? null : new Date(time).toISOString() });
    }
    if (isBoxed(kind)) return tag(type, { value: encode(unbox(kind, value)) });
    if (isBinary(kind)) {
      const elements = elementsOf(kind, value);
      const length = lengthOf(elements);
      const values = Array.from({ length: Math.min(length, MAX_ITEMS) }, (_, i) =>
        encode(elements[i]),
      );
      return tag(type, { length, values });
    }
    if (kind === 'Map') {
      const pair = ([key, item]: [unknown, unknown]) => [encode(key), encode(item)];
      return tag(type, { entries: items(mapEntries(value), pair) });
    }
    if (kind === 'Set') return tag(type, { values: items(setValues(value), encode) });
    if (kind === 'Error') {
      const message = errorText(value, 'message');
      return tag(type, { message, properties: properties(value) });
    }
    // An object that has a property `$type` itself is wrapped, so the result stays unambiguous.
    return type === 'object' && !readSlot(value, '$type')
      ? properties(value)
      : tag(type, { properties: properties(value) });
  };

  const encode = (value: unknown): unknown => {
    if (++nodes > MAX_NODES) return tag('truncated');
    if (!isObject(value)) {
      switch (typeof value) {
        case 'number':
          if (Number.isFinite(value) && !Object.is(value, -0)) return value;
          return tag('number', { value: Object.is(value, -0) ? '-0' : String(value) });
        case 'undefined':
          return tag('undefined');
        case 'bigint':
          return tag('bigint', { value: String(value) });
        case 'symbol':
          return tag('symbol', { value: String(value) });
        case 'function':
          return tag('function', { name: nameOfFunction(value) });
        default:
          return value;
      }
    }
    if (ancestors.has(value)) return tag('circular');
    if (ancestors.size >= MAX_DEPTH) return tag('truncated');
    ancestors.add(value);
    try {
      return encodeObject(value, kindOf(value));
    } catch {
      return tag('unreadable');
    } finally {
      ancestors.delete(value);
    }
  };

  return encode;
}

export function serializeResult(result: ComparisonResult): SerializableComparisonResult {
  const encode = createEncoder();
  const serializeDifference = (difference: Difference): SerializableDifference => {
    const { before, after, pathSegments, ...rest } = difference;
    return {
      ...rest,
      pathSegments: pathSegments.map((key) =>
        typeof key === 'string' || Number.isFinite(key) ? (key as string | number) : String(key),
      ),
      ...('before' in difference && { before: encode(before) }),
      ...('after' in difference && { after: encode(after) }),
    };
  };
  const { equal, complete, truncated, truncationReason, summary, differences } = result;
  return {
    equal,
    complete,
    truncated,
    ...(truncationReason !== undefined && { truncationReason }),
    summary,
    differences: differences.map(serializeDifference),
  };
}
