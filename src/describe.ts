import {
  arrayLength,
  elementsOf,
  errorText,
  isBinary,
  isBoxed,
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
import { formatKey, Noun } from './paths.js';

const MAX_TEXT = 100;
const MAX_ITEMS = 5;

/** Quoted, with control and text-direction characters escaped so they cannot affect a terminal. */
export const quote = (text: string): string =>
  JSON.stringify(text).replace(
    /[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

const clip = (text: string): string =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;

const quoteClipped = (text: string): string =>
  text.length > MAX_TEXT
    ? `${quote(text.slice(0, MAX_TEXT))}… (${text.length} characters)`
    : quote(text);

/** One line of foreign text, for example an error message. */
export const plainText = (text: string): string => clip(quote(clip(text)).slice(1, -1));

export const formatNumber = (value: number): string => (Object.is(value, -0) ? '-0' : `${value}`);

export function formatDate(time: number): string {
  if (Number.isNaN(time)) return 'Invalid Date';
  return new Date(time).toISOString().replace('T00:00:00.000Z', '');
}

const list = (parts: string[], total: number): string => {
  if (total > parts.length) parts.push(`… ${total - parts.length} more`);
  return parts.join(', ');
};

const slotText = (value: object, key: PropertyKey, depth: number): string => {
  const slot = readSlot(value, key);
  if (!slot) return '<empty>';
  return 'value' in slot ? show(slot.value, depth) : '[Getter]';
};

const propertyName = (key: PropertyKey): string =>
  formatKey(key, Noun.Property, true).replace(/^\["(.*)"\]$/, '"$1"');

function show(value: unknown, depth: number): string {
  const kind = kindOf(value);
  switch (kind) {
    case 'string':
      return quoteClipped(value as string);
    case 'number':
      return formatNumber(value as number);
    case 'bigint':
      return clip(`${value as bigint}n`);
    case 'symbol':
      return plainText(String(value));
    case 'function':
      return `[Function ${plainText(nameOfFunction(value)) || '(anonymous)'}]`;
    case 'null':
    case 'undefined':
    case 'boolean':
      return String(value);
  }
  const object = value as object;
  const name = plainText(typeOf(value));
  if (kind === 'opaque') return `[${name}]`;
  if (kind === 'Date') return formatDate(unbox(kind, object) as number);
  if (kind === 'RegExp') return plainText(unbox(kind, object) as string);
  if (isBoxed(kind)) return `[${name} ${show(unbox(kind, object), depth)}]`;
  if (isBinary(kind)) return `${name}(${lengthOf(elementsOf(kind, object))})`;
  if (kind === 'Error') {
    const message = errorText(object, 'message');
    return `${name}${message && `: ${plainText(message)}`}`;
  }
  if (kind === 'array') {
    const length = arrayLength(object);
    if (length && !depth) return `[… ${length} elements]`;
    const parts: string[] = [];
    for (let i = 0; i < length && i < MAX_ITEMS; i++) parts.push(slotText(object, i, depth - 1));
    return `[${list(parts, length)}]`;
  }
  if (kind === 'Map') {
    const entries = mapEntries(object);
    if (!depth) return `${name}(${entries.length})`;
    const parts = entries
      .slice(0, MAX_ITEMS)
      .map(([key, item]) => `${show(key, 0)} => ${show(item, depth - 1)}`);
    return `${name}(${entries.length}) {${list(parts, entries.length)}}`;
  }
  if (kind === 'Set') {
    const values = setValues(object);
    if (!depth) return `${name}(${values.length})`;
    const parts = values.slice(0, MAX_ITEMS).map((item) => show(item, depth - 1));
    return `${name}(${values.length}) {${list(parts, values.length)}}`;
  }
  const keys = ownKeys(object);
  const prefix = name === 'object' ? '' : `${name} `;
  if (keys.length && !depth) return `${prefix}{…}`;
  const parts = keys
    .slice(0, MAX_ITEMS)
    .map((key) => `${propertyName(key)}: ${slotText(object, key, depth - 1)}`);
  return `${prefix}{${list(parts, keys.length)}}`;
}

/** Short, bounded, single-line text for any value. */
export function preview(value: unknown, depth = 2): string {
  try {
    return show(value, depth);
  } catch {
    return '[Unreadable]';
  }
}

export function firstDifference(a: string, b: string): number {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i;
}

/** `a → b`. Long strings are cut around the first difference. */
export function previewChange(a: unknown, b: unknown): string {
  if (typeof a === 'string' && typeof b === 'string' && Math.max(a.length, b.length) > MAX_TEXT) {
    const start = Math.max(0, firstDifference(a, b) - 20);
    const cut = (text: string) =>
      `${start ? '…' : ''}${quote(text.slice(start, start + 60))}${text.length > start + 60 ? '…' : ''}`;
    return `${cut(a)} → ${cut(b)}`;
  }
  return `${preview(a)} → ${preview(b)}`;
}
