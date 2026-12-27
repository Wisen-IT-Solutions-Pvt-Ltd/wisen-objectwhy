import {
  arrayLength,
  isObject,
  kindOf,
  mapEntries,
  ownKeys,
  readSlot,
  setValues,
} from './inspect.js';
import { type Matcher, Noun, type Path } from './paths.js';

export const REDACTED = '[REDACTED]';

const MAX_DEPTH = 100;
const MAX_NODES = 10_000;

export const isNameable = (key: unknown): key is PropertyKey => /^(st|nu|sy)/.test(typeof key);

export const entryPath = (parent: Path, key: unknown, index: number): Path =>
  isNameable(key)
    ? { parent, key, noun: Noun.Entry }
    : { parent, key: `<key ${index}>`, noun: Noun.ObjectKeyEntry };

export const setPath = (parent: Path, index: number): Path => ({
  parent,
  key: `<value ${index}>`,
  noun: Noun.SetValue,
});

/**
 * Returns the value itself when nothing below it is redacted, otherwise a copy.
 * Whatever cannot be checked completely is redacted as a whole.
 */
export function redactValue(root: unknown, rootPath: Path, matches: Matcher): unknown {
  let nodes = 0;
  const ancestors = new Set<object>();

  const copy = (value: unknown, path: Path): unknown => {
    if (matches(path)) return REDACTED;
    if (!isObject(value)) return value;
    if (ancestors.has(value)) return '[Circular]';
    if (++nodes > MAX_NODES || ancestors.size >= MAX_DEPTH) return REDACTED;
    ancestors.add(value);
    const result = copyObject(value, path);
    ancestors.delete(value);
    return result;
  };

  const copyObject = (value: object, path: Path): unknown => {
    const kind = kindOf(value);
    if (kind === 'Map') {
      const entries = mapEntries(value).map(([key, item], i): [unknown, unknown, boolean] => {
        const at = entryPath(path, key, i);
        // An object used as a key can hold redacted properties as well.
        const newKey = isObject(key) ? copy(key, at) : key;
        const newItem = copy(item, at);
        return [newKey, newItem, newKey !== key || newItem !== item];
      });
      return entries.some((entry) => entry[2])
        ? new Map(entries.map(([key, item]) => [key, item]))
        : value;
    }
    if (kind === 'Set') {
      const values = setValues(value);
      const copies = values.map((item, i) => copy(item, setPath(path, i)));
      return copies.some((item, i) => item !== values[i] && item === item)
        ? new Set(copies)
        : value;
    }
    const isArray = kind === 'array';
    const target = (isArray ? [] : {}) as Record<PropertyKey, unknown>;
    if (isArray) (target as unknown as unknown[]).length = arrayLength(value);
    let changed = false;
    // Hidden properties count too: the caller of the library could read them from the original.
    for (const key of ownKeys(value, true, true)) {
      // The stack of an error repeats its message.
      if ((isArray && key === 'length') || (kind === 'Error' && key === 'stack')) continue;
      if (++nodes > MAX_NODES) return REDACTED;
      const element = isArray && typeof key === 'string' && String(Number(key) >>> 0) === key;
      const at: Path = element
        ? { parent: path, key: Number(key), noun: Noun.Element }
        : { parent: path, key, noun: Noun.Property };
      const slot = readSlot(value, key);
      const readable = slot !== undefined && 'value' in slot;
      const item = readable ? slot.value : '[Getter]';
      const newItem = readable ? copy(item, at) : matches(at) ? REDACTED : item;
      if (!Object.is(newItem, item)) changed = true;
      Object.defineProperty(target, key, {
        value: newItem,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return changed ? target : value;
  };

  try {
    return copy(root, rootPath);
  } catch {
    return REDACTED;
  }
}
