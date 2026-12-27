/**
 * Reads values without running code that belongs to them: own properties through
 * descriptors, internal state through the built-in methods. Works across realms.
 * Only Proxy traps cannot be avoided.
 */

type Getter = (this: unknown) => unknown;

export const getOwn = Object.getOwnPropertyDescriptor;
const protoOf = Object.getPrototypeOf as (value: object) => object | null;

const getterOf = (proto: object, name: PropertyKey): Getter | undefined => getOwn(proto, name)?.get;

const typedArrayProto = /* @__PURE__ */ protoOf(Uint8Array.prototype)!;
const typedArrayName = /* @__PURE__ */ getterOf(typedArrayProto, Symbol.toStringTag)!;
const typedArrayLength = /* @__PURE__ */ getterOf(typedArrayProto, 'length')!;

export const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null;

const isNative = (fn: unknown): boolean =>
  /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(fn));

/** Built-in classes whose internal state can be read. Typed arrays are recognized separately. */
const READABLE = /* @__PURE__ */ new Set(
  'Date RegExp Map Set Error ArrayBuffer SharedArrayBuffer Number String Boolean Symbol BigInt URL URLSearchParams'.split(
    ' ',
  ),
);

interface ProtoInfo {
  /** Name of the nearest class. */
  name: string;
  /** `object`, a readable built-in class, or `opaque`. */
  kind: string;
  /** The prototype itself belongs to a built-in class. */
  builtin: boolean;
  /** State may be hidden although the kind is `object`. */
  hidden: boolean;
}

const protoCache = /* @__PURE__ */ new WeakMap<object, ProtoInfo>();

const functionName = (fn: unknown): string => {
  const name: unknown = getOwn(fn, 'name')?.value;
  return typeof name === 'string' ? name.slice(0, 80) : '';
};

function protoInfo(proto: object): ProtoInfo {
  const cached = protoCache.get(proto);
  if (cached) return cached;
  const info: ProtoInfo = { name: '', kind: 'object', builtin: false, hidden: false };
  let named = false;
  // The limit stops a Proxy that answers getPrototypeOf with ever new objects.
  for (let p: object | null = proto, steps = 0; p && steps < 100; p = protoOf(p), steps++) {
    if (typeof getOwn(p, Symbol.toStringTag)?.value === 'string') info.hidden = true;
    const ctor: unknown = getOwn(p, 'constructor')?.value;
    if (typeof ctor !== 'function') continue;
    const name = functionName(ctor);
    if (!named) info.name = name || '(anonymous class)';
    named = true;
    const native = isNative(ctor);
    if (p === proto) info.builtin = native;
    if (native || (globalThis as Record<string, unknown>)[name] === ctor) {
      if (READABLE.has(name)) {
        info.kind = name;
        break;
      }
      if (name === 'Object') break;
      if (native) info.kind = 'opaque';
      info.hidden = true;
    }
  }
  protoCache.set(proto, info);
  return info;
}

const PLAIN: ProtoInfo = { name: 'Object', kind: 'object', builtin: true, hidden: false };

const infoOf = (value: object): ProtoInfo => {
  const proto = protoOf(value);
  return proto === null || proto === Object.prototype ? PLAIN : protoInfo(proto);
};

/** What decides how a value is compared: `number`, `null`, `array`, `object`, `Date`, … */
export function kindOf(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value !== 'object') return typeof value;
  if (Array.isArray(value)) return 'array';
  if (ArrayBuffer.isView(value)) return (typedArrayName.call(value) as string) ?? 'DataView';
  return infoOf(value).kind;
}

/** The name shown to people: like the kind, but with the class name for instances. */
export function typeOf(value: unknown): string {
  try {
    const kind = kindOf(value);
    if (kind !== 'object' && kind !== 'opaque' && !READABLE.has(kind)) return kind;
    const { name } = infoOf(value as object);
    return name === 'Object' || name === '' ? 'object' : name;
  } catch {
    return 'unreadable'; // For example a revoked Proxy.
  }
}

/** Instances of platform classes such as Headers show no properties but do have state. */
export const mayHideState = (value: object): boolean => infoOf(value).hidden;

/** Prototypes of the same built-in class from different realms count as the same. */
export function samePrototype(a: object, b: object): boolean {
  if (protoOf(a) === protoOf(b)) return true;
  const x = infoOf(a);
  const y = infoOf(b);
  return x.builtin && y.builtin && x.name === y.name;
}

const FLAGS = {
  d: 'hasIndices',
  g: 'global',
  i: 'ignoreCase',
  m: 'multiline',
  s: 'dotAll',
  u: 'unicode',
  v: 'unicodeSets',
  y: 'sticky',
};

const callGetter = (proto: object, name: string, self: unknown): unknown =>
  getterOf(proto, name)?.call(self);

/** The content of a Date, RegExp, URL or boxed primitive as a primitive value. */
export function unbox(kind: string, value: object): unknown {
  switch (kind) {
    case 'Date':
      return Date.prototype.getTime.call(value);
    case 'RegExp': {
      const flags = Object.entries(FLAGS).filter(([, n]) => callGetter(RegExp.prototype, n, value));
      const source = callGetter(RegExp.prototype, 'source', value) as string;
      return `/${source}/${flags.map(([flag]) => flag).join('')}`;
    }
    case 'URL':
    case 'URLSearchParams': {
      const ctor = (globalThis as Record<string, unknown>)[kind] as { prototype: object };
      const toText = getOwn(ctor.prototype, 'toString')!.value as Getter;
      return toText.call(value);
    }
    case 'Number':
      return Number.prototype.valueOf.call(value);
    case 'String':
      return String.prototype.valueOf.call(value);
    case 'Boolean':
      return Boolean.prototype.valueOf.call(value);
    case 'Symbol':
      return Symbol.prototype.valueOf.call(value);
    default:
      return BigInt.prototype.valueOf.call(value);
  }
}

export const isBoxed = (kind: string): boolean =>
  /^(Date|RegExp|URL|URLSearchParams|Number|String|Boolean|Symbol|BigInt)$/.test(kind);

export const isBinary = (kind: string): boolean => /Array$|^DataView$|Buffer$/.test(kind);

/** The numbers in a typed array, or the bytes of a buffer or DataView. */
export function elementsOf(kind: string, value: object): ArrayLike<number | bigint> {
  if (kind === 'DataView') {
    const read = (name: string) => callGetter(DataView.prototype, name, value);
    return new Uint8Array(
      read('buffer') as ArrayBuffer,
      read('byteOffset') as number,
      read('byteLength') as number,
    );
  }
  return kind.endsWith('Buffer')
    ? new Uint8Array(value as ArrayBuffer)
    : (value as unknown as ArrayLike<number>);
}

export const lengthOf = (elements: ArrayLike<unknown>): number =>
  typedArrayLength.call(elements) as number;

export function mapEntries(map: object): [unknown, unknown][] {
  const entries: [unknown, unknown][] = [];
  Map.prototype.forEach.call(map as Map<unknown, unknown>, (value, key) => {
    entries.push([key, value]);
  });
  return entries;
}

export function setValues(set: object): unknown[] {
  const values: unknown[] = [];
  Set.prototype.forEach.call(set as Set<unknown>, (value) => {
    values.push(value);
  });
  return values;
}

export const arrayLength = (array: object): number => getOwn(array, 'length')!.value as number;

const enumerableSymbols = (value: object): symbol[] => {
  const symbols = Object.getOwnPropertySymbols(value);
  return symbols.length ? symbols.filter((key) => getOwn(value, key)?.enumerable) : symbols;
};

export function ownKeys(value: object, symbols = true, hidden = false): PropertyKey[] {
  if (hidden) {
    const keys = Reflect.ownKeys(value);
    return symbols ? keys : keys.filter((key) => typeof key === 'string');
  }
  const keys: PropertyKey[] = Object.keys(value);
  if (symbols) {
    const extra = enumerableSymbols(value);
    if (extra.length) keys.push(...extra);
  }
  return keys;
}

/** How many of the leading keys of an array are indexes. */
export function indexCount(keys: readonly PropertyKey[], length: number): number {
  if (length === 0 || keys[length - 1] === String(length - 1)) return length;
  let count = 0;
  while (count < keys.length) {
    const key = keys[count] as string;
    if (typeof key === 'symbol' || String(Number(key) >>> 0) !== key || Number(key) >= length)
      break;
    count++;
  }
  return count;
}

/** A property without running getters. */
export type Slot = { value: unknown } | { accessor: true } | undefined;

export function readSlot(value: object, key: PropertyKey): Slot {
  const descriptor = getOwn(value, key);
  if (!descriptor) return undefined;
  return 'value' in descriptor ? { value: descriptor.value } : { accessor: true };
}

/** `name` and `message` of an error, from own or inherited data properties. */
export function errorText(error: object, name: string): string {
  for (let o: object | null = error, steps = 0; o && steps < 100; o = protoOf(o), steps++) {
    const descriptor = getOwn(o, name);
    if (descriptor) return typeof descriptor.value === 'string' ? descriptor.value : '';
  }
  return '';
}

export const nameOfFunction = functionName;
