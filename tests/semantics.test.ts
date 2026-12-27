import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { diff, isEqual, objectWhy, type ObjectWhyOptions } from '../src/index.js';

/** `kind path` for every difference, and a check that all functions agree. */
function kinds(a: unknown, b: unknown, options?: ObjectWhyOptions): string[] {
  const result = objectWhy(a, b, options);
  if (result.complete) {
    expect(isEqual(a, b, options)).toBe(result.equal);
    expect(result.equal).toBe(result.differences.length === 0);
  }
  return result.differences.map((d) => `${d.kind} ${d.path}`.trim());
}
const message = (a: unknown, b: unknown, options?: ObjectWhyOptions) =>
  objectWhy(a, b, options).differences.map((d) => d.message);

class Money {
  constructor(
    public amount: number,
    public currency = 'INR',
  ) {}
}

describe('primitives', () => {
  const symbol = Symbol('s');
  it.each([
    [1, 1],
    [NaN, NaN],
    [Infinity, Infinity],
    ['a', 'a'],
    [10n, 10n],
    [null, null],
    [undefined, undefined],
    [symbol, symbol],
  ])('%s equals itself', (a, b) => expect(kinds(a, b)).toEqual([]));

  it.each([
    [1, 2],
    [0, -0],
    [NaN, 0],
    [Infinity, -Infinity],
    ['a', 'b'],
    [true, false],
    [10n, 11n],
    [Symbol('a'), Symbol('a')],
    [2 ** 53, 2 ** 53 + 2],
  ])('reports a changed value for %s and %s', (a, b) =>
    expect(kinds(a, b)).toEqual(['value_changed']),
  );

  it.each([
    [1, '1', 'number → string'],
    [1, 1n, 'number → bigint'],
    [0, false, 'number → boolean'],
    [null, undefined, 'null → undefined'],
    [{}, null, 'object → null'],
    [{}, [], 'object → array'],
    [new Date(0), 0, 'Date → number'],
    [new Money(1), new Map(), 'Money → Map'],
    [new Uint8Array(1), new Int8Array(1), 'Uint8Array → Int8Array'],
    [() => 1, {}, 'function → object'],
  ])('never converts types: %s and %s', (a, b, text) => {
    expect(kinds(a, b)).toEqual(['type_changed']);
    expect(message(a, b)).toEqual([`Type changed: ${text}`]);
  });

  it('compares functions by reference', () => {
    const f = () => 1;
    expect(kinds({ f }, { f })).toEqual([]);
    expect(kinds({ f }, { f: () => 1 })).toEqual(['reference_changed f']);
  });
});

describe('objects', () => {
  it('reports nested, added and removed properties in a fixed order', () => {
    const a = { z: 1, user: { address: { city: 'Chennai' } }, gone: 1 };
    const b = { added: 1, user: { address: { city: 'Madurai' } }, z: 2 };
    expect(kinds(a, b)).toEqual([
      'value_changed z',
      'value_changed user.address.city',
      'removed gone',
      'added added',
    ]);
  });

  it('ignores the order of properties', () => {
    expect(kinds({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual([]);
  });

  it('separates missing from undefined', () => {
    const [difference] = diff({ a: undefined }, {});
    expect(difference).toMatchObject({ kind: 'removed', path: 'a', beforeType: 'undefined' });
    expect(difference).toHaveProperty('before', undefined);
    expect('after' in difference!).toBe(false);
    expect(kinds({ a: undefined }, { b: undefined })).toEqual(['removed a', 'added b']);
    expect(kinds({ a: undefined }, { b: undefined }, { ignoreUndefined: true })).toEqual([]);
    expect(kinds({ a: 1 }, {}, { ignoreUndefined: true })).toEqual(['removed a']);
  });

  it('does not repeat differences below an added, removed or retyped parent', () => {
    expect(kinds({ a: { b: { c: 1 } }, x: { y: 1 } }, { a: 'text', n: { m: 1 } })).toEqual([
      'type_changed a',
      'removed x',
      'added n',
    ]);
  });

  it('compares symbol keys unless disabled', () => {
    const key = Symbol('token');
    expect(kinds({ [key]: 1 }, { [key]: 2 })).toEqual(['value_changed [Symbol(token)]']);
    expect(kinds({ [key]: 1 }, { [key]: 2 }, { includeSymbols: false })).toEqual([]);
    const all = { includeSymbols: false, includeNonEnumerable: true };
    expect(kinds({ [key]: 1 }, { [key]: 2 }, all)).toEqual([]);
  });

  it('handles non-enumerable properties', () => {
    const hidden = (value: number) => Object.defineProperty({}, 'x', { value });
    expect(kinds(hidden(1), hidden(2))).toEqual([]);
    expect(kinds(hidden(1), hidden(2), { includeNonEnumerable: true })).toEqual([
      'value_changed x',
    ]);
    expect(kinds({ x: 1 }, hidden(1))).toEqual(['descriptor_changed x']);
    expect(message(hidden(1), { x: 1 })).toEqual(['Property became enumerable.']);
    expect(message({ x: 1 }, hidden(1))).toEqual(['Property is no longer enumerable.']);
  });

  it('compares descriptors on request', () => {
    const a = { x: 1 };
    const b = Object.freeze({ x: 1 });
    expect(kinds(a, b)).toEqual([]);
    expect(message(a, b, { compareDescriptors: true })).toEqual([
      'Property flags changed: writable true → false, configurable true → false',
    ]);
    expect(kinds(a, { x: 1 }, { compareDescriptors: true })).toEqual([]);
  });

  it('never runs getters by default', () => {
    let calls = 0;
    const get = () => ++calls;
    const define = (getter: () => number) =>
      Object.defineProperty({}, 'x', { get: getter, enumerable: true });
    expect(kinds(define(get), define(get))).toEqual([]);
    expect(
      message(
        define(get),
        define(() => ++calls),
      ),
    ).toEqual(['The getter or setter was replaced; it was not called.']);
    expect(message(define(get), { x: 1 })[0]).toContain('from an accessor to a value');
    expect(message(define(get), {})).toEqual(['Accessor property removed.']);
    objectWhy(define(get), {}).explain();
    objectWhy({ a: define(get) }, {}).toJSON();
    expect(calls).toBe(0);
  });

  it('runs getters with invokeGetters', () => {
    const make = (v: number) => ({
      v,
      get double() {
        return this.v * 2;
      },
    });
    const options = { invokeGetters: true, ignorePaths: ['v'] };
    expect(kinds(make(1), make(1), options)).toEqual([]);
    expect(kinds(make(1), make(2), options)).toEqual(['value_changed double']);
    const failing = {
      get x(): number {
        throw new Error('no');
      },
    };
    expect(message(failing, { x: 1 }, options)).toEqual(['Comparison failed: no.']);
    const elements = [Object.defineProperty([0], 0, { get: () => 5, enumerable: true })];
    expect(kinds(elements, [[5]], { invokeGetters: true, arrayMode: 'unordered' })).toEqual([]);
  });

  it('compares classes and prototypes', () => {
    expect(kinds(new Money(1), new Money(1))).toEqual([]);
    expect(kinds(new Money(1), new Money(2))).toEqual(['value_changed amount']);
    const plain = { amount: 1, currency: 'INR' };
    expect(message(new Money(1), plain)).toEqual(['Prototype changed: Money → object']);
    expect(kinds(new Money(1), plain, { comparePrototypes: false })).toEqual([]);
    expect(kinds(Object.assign(Object.create(null), { a: 1 }), { a: 1 })).toEqual([]);
    const Anonymous = (() => class {})();
    expect(message(new Anonymous(), {})[0]).toBe('Prototype changed: (anonymous class) → object');
    expect(message(Object.create({ x: 1 }), Object.create({ x: 2 }))).toEqual([
      'Prototype changed: object → object',
    ]);
  });

  it('compares references on request', () => {
    const shared = { x: 1 };
    const options = { compareReferences: true };
    expect(kinds({ a: shared }, { a: shared, b: 1 }, options)).toEqual(['added b']);
    expect(kinds({ a: { x: 1 }, b: 1 }, { a: { x: 1 }, b: 2 }, options)).toEqual([
      'reference_changed a',
      'value_changed b',
    ]);
    // Only the outermost object is reported.
    expect(kinds({ a: { b: {} } }, { a: { b: {} } }, options)).toEqual(['reference_changed']);
    expect(kinds(shared, shared, options)).toEqual([]);
  });
});

describe('arrays by index', () => {
  it('reports changed, added and removed elements', () => {
    expect(kinds([1, 2, 3], [1, 5])).toEqual(['value_changed [1]', 'removed [2]']);
    expect(kinds({ a: ['x'] }, { a: ['x', 'y'] })).toEqual(['added a[1]']);
    expect(message(['apple'], ['orange'])).toEqual(['Array element changed: "apple" → "orange"']);
    expect(kinds([[1, 2]], [[2, 1]])).toEqual(['value_changed [0][0]', 'value_changed [0][1]']);
  });

  it('separates holes from undefined', () => {
    expect(kinds([, 1], [undefined, 1])).toEqual(['added [0]']);
    expect(kinds([1, , 3], [1, , 3])).toEqual([]);
    expect(kinds([1, , 3], [1, 2, 3])).toEqual(['added [1]']);
    expect(kinds([1, ,], [1])).toEqual(['array_length_changed']);
    expect(diff([1, ,], [1])[0]).toMatchObject({ before: 2, after: 1 });
    expect(kinds([], new Array(3))).toEqual(['array_length_changed']);
    expect(kinds([1, ,], [1], { arrayMode: 'unordered' })).toEqual(['array_length_changed']);
  });

  it('visits only existing elements of huge sparse arrays', () => {
    const make = (value: number) => {
      const array: number[] = [];
      array[4_000_000_000] = value;
      return array;
    };
    expect(kinds(make(1), make(2))).toEqual(['value_changed [4000000000]']);
  });

  it('compares extra properties of arrays', () => {
    expect(kinds(Object.assign([1], { x: 1 }), Object.assign([1], { x: 2 }))).toEqual([
      'value_changed x',
    ]);
    expect(kinds(Object.assign([1], { x: 1 }), [1], { arrayMode: 'unordered' })).toEqual([
      'removed x',
    ]);
    expect(kinds([1], [1], { includeNonEnumerable: true })).toEqual([]);
  });
});

describe('unordered arrays', () => {
  const options = { arrayMode: 'unordered' } as const;

  it('ignores the order but counts duplicates', () => {
    expect(kinds([1, 2, 2], [2, 1, 2], options)).toEqual([]);
    expect(kinds([1, 2, 2], [2, 1, 1], options)).toEqual(['removed [2]', 'added [2]']);
    expect(kinds([0], [-0], options)).toEqual(['removed [0]', 'added [0]']);
    expect(kinds([NaN], [NaN], options)).toEqual([]);
  });

  it('matches objects by content, also nested', () => {
    const a = [{ id: 1, tags: ['a', 'b'] }, { id: 2 }, { id: 3, f: null }];
    const b = [{ id: 3, f: null }, { id: 1, tags: ['b', 'a'] }, { id: 4 }];
    expect(kinds(a, b, options)).toEqual(['removed [1]', 'added [2]']);
    expect(kinds([[1, 2], [3]], [[3], [2, 1]], options)).toEqual([]);
  });

  it('applies tolerance and ignore rules while matching', () => {
    expect(kinds([1, 2], [2.001, 1.001], { ...options, numericTolerance: 0.01 })).toEqual([]);
    const ignorePaths = ['[*].seen'];
    const a = [
      { id: 1, seen: 1 },
      { id: 2, seen: 1 },
    ];
    const b = [
      { id: 2, seen: 9 },
      { id: 1, seen: 9 },
    ];
    expect(kinds(a, b, { ...options, ignorePaths })).toEqual([]);
    expect(kinds([1, 2], [1, 3], { ...options, ignorePaths: ['[1]'] })).toEqual([]);
  });

  it('can be chosen for single paths', () => {
    const arrayRules = [{ path: 'tags', mode: 'unordered' as const }];
    const a = { tags: [1, 2], steps: [1, 2] };
    const b = { tags: [2, 1], steps: [2, 1] };
    expect(kinds(a, b, { arrayRules })).toEqual([
      'value_changed steps[0]',
      'value_changed steps[1]',
    ]);
  });
});

describe('keyed arrays', () => {
  const options = { arrayKey: 'id' };
  const users = (...ids: number[]) => ids.map((id) => ({ id }));

  it('compares elements with the same key', () => {
    const a = [
      { id: 1, name: 'A' },
      { id: 2, name: 'B' },
    ];
    const b = [
      { id: 0, name: 'Z' },
      { id: 1, name: 'A' },
      { id: 2, name: 'C' },
    ];
    expect(kinds(a, b, options)).toEqual(['value_changed [1].name', 'added [0]']);
    expect(kinds(b, a, { arrayMode: 'keyed', ...options })).toEqual([
      'removed [0]',
      'value_changed [2].name',
    ]);
  });

  it('reports the smallest set of moved elements', () => {
    expect(kinds(users(1, 2, 3, 4), users(4, 1, 2, 3), options)).toEqual([
      'array_order_changed [3]',
    ]);
    expect(diff(users(1, 2, 3), users(2, 3, 1), options)[0]).toMatchObject({
      before: 0,
      after: 2,
      message: 'Array element moved from index 0 to index 2.',
    });
    // Removing an element shifts the others but does not move them.
    expect(kinds(users(1, 2, 3), users(2, 3), options)).toEqual(['removed [0]']);
    expect(kinds(users(1, 2), users(2, 1), { ...options, ignoreOrder: true })).toEqual([]);
  });

  it('pairs duplicate and missing keys in order of appearance', () => {
    const a = [{ id: 1, v: 'a' }, { id: 1, v: 'b' }, { v: 'x' }, 'text'];
    const b = [{ id: 1, v: 'a' }, { v: 'y' }, 'text', { id: 1, v: 'c' }];
    expect(kinds(a, b, options)).toEqual([
      'value_changed [1].v',
      'value_changed [2].v',
      'array_order_changed [1]',
    ]);
    expect(kinds(users(1, 1), users(1), options)).toEqual(['removed [1]']);
    expect(kinds([{ id: null }], [{}], options)).toEqual(['removed [0].id']);
  });

  it('accepts a key function', () => {
    const arrayKey = (value: any) => value.meta.key;
    const a = [{ meta: { key: 'x' }, n: 1 }];
    const b = [{ meta: { key: 'y' } }, { meta: { key: 'x' }, n: 2 }];
    expect(kinds(a, b, { arrayKey })).toEqual(['value_changed [0].n', 'added [0]']);
    expect(message([1], [2], { arrayKey })[0]).toMatch(/^Comparison failed/);
  });
});

describe('Map and Set', () => {
  it('compares Map entries by key', () => {
    const a = new Map<unknown, unknown>([
      ['x', 1],
      [1, 'one'],
      ['gone', 0],
    ]);
    const b = new Map<unknown, unknown>([
      [1, 'ONE'],
      ['x', 1],
      ['1', 0],
    ]);
    expect(kinds({ m: a }, { m: b })).toEqual([
      'value_changed m[1]',
      'removed m.gone',
      'added m["1"]',
    ]);
    expect(message(a, b)[1]).toBe('Map entry removed.');
  });

  it('matches object keys by content', () => {
    const a = new Map([
      [{ k: 1 }, 'a'],
      [{ k: 2 }, 'b'],
    ]);
    const b = new Map([
      [{ k: 2 }, 'b'],
      [{ k: 1 }, 'c'],
    ]);
    expect(kinds(a, b)).toEqual(['value_changed [<key 0>]']);
    // Equal keys with swapped values are still the same content.
    const twins = (x: string, y: string) =>
      new Map([
        [{}, x],
        [{}, y],
      ]);
    expect(kinds(twins('a', 'b'), twins('b', 'a'))).toEqual([]);
    expect(kinds(new Map([[{ k: 1 }, 1]]), new Map([[{ k: 2 }, 1]]))).toEqual([
      'removed [<key 0>]',
      'added [<key 0>]',
    ]);
  });

  it('compares Sets by content', () => {
    expect(kinds(new Set([1, 2]), new Set([2, 1]))).toEqual([]);
    expect(kinds(new Set([{ a: 1 }, 1]), new Set([1, { a: 1 }]))).toEqual([]);
    expect(kinds({ s: new Set(['a', 'b']) }, { s: new Set(['b', 'c']) })).toEqual([
      'removed s[<value 0>]',
      'added s[<value 1>]',
    ]);
  });

  it('sees subclasses and own properties', () => {
    class Registry extends Map {}
    expect(message(new Registry(), new Map())).toEqual(['Prototype changed: Registry → Map']);
    expect(kinds(Object.assign(new Set(), { x: 1 }), new Set())).toEqual(['removed x']);
  });
});

describe('other built-in objects', () => {
  const url = (text: string) => new URL(text);
  it.each<[string, unknown, unknown, string]>([
    [
      'Date',
      new Date('2025-01-01'),
      new Date('2025-02-01'),
      'Date changed: 2025-01-01 → 2025-02-01',
    ],
    ['invalid Date', new Date(NaN), new Date(0), 'Date changed: Invalid Date → 1970-01-01'],
    ['RegExp', /a/g, /a/gi, 'RegExp changed: /a/g → /a/gi'],
    [
      'URL',
      url('http://a.b/x'),
      url('http://a.b/y'),
      'URL changed: [URL "http://a.b/x"] → [URL "http://a.b/y"]',
    ],
    ['boxed number', Object(1), Object(2), 'Number changed: [Number 1] → [Number 2]'],
    ['boxed string', Object('a'), Object('b'), 'String changed: [String "a"] → [String "b"]'],
    [
      'boxed boolean',
      Object(true),
      Object(false),
      'Boolean changed: [Boolean true] → [Boolean false]',
    ],
    ['boxed bigint', Object(1n), Object(2n), 'BigInt changed: [BigInt 1n] → [BigInt 2n]'],
    [
      'boxed symbol',
      Object(Symbol('a')),
      Object(Symbol('b')),
      'Symbol changed: [Symbol Symbol(a)] → [Symbol Symbol(b)]',
    ],
    [
      'typed array',
      new Uint8Array([1, 2, 3]),
      new Uint8Array([1, 9, 9]),
      'Uint8Array changed: 2 of 3 elements differ, first at index 1 (2 → 9)',
    ],
    [
      'typed array length',
      new Uint8Array(1),
      new Uint8Array(2),
      'Uint8Array length changed: 1 → 2',
    ],
    [
      'float array',
      new Float64Array([0]),
      new Float64Array([-0]),
      'Float64Array changed: 1 of 1 elements differ, first at index 0 (0 → -0)',
    ],
    [
      'bigint array',
      new BigInt64Array([1n]),
      new BigInt64Array([2n]),
      'BigInt64Array changed: 1 of 1 elements differ, first at index 0 (1n → 2n)',
    ],
    [
      'ArrayBuffer',
      new Uint8Array([1]).buffer,
      new Uint8Array([2]).buffer,
      'ArrayBuffer changed: 1 of 1 elements differ, first at index 0 (1 → 2)',
    ],
    [
      'DataView',
      new DataView(new ArrayBuffer(4), 1),
      new DataView(new ArrayBuffer(4)),
      'DataView length changed: 3 → 4',
    ],
  ])('%s', (_name, a, b, text) => {
    expect(message(a, b)).toEqual([text]);
    expect(kinds(a, b)).toEqual(['value_changed']);
    expect(kinds(a, a)).toEqual([]);
  });

  it('accepts separate objects with the same content', () => {
    const make = () => [
      new Date(5),
      new Date(NaN),
      /x/y,
      Object(1),
      Object('text'),
      new Float32Array([NaN, 1, 0]),
      new ArrayBuffer(3),
      new SharedArrayBuffer(3),
      new DataView(new ArrayBuffer(3)),
      new URL('http://a.b/'),
      new URLSearchParams('a=1'),
      new BigUint64Array([5n]),
    ];
    expect(kinds(make(), make())).toEqual([]);
  });

  it('compares errors without their stack', () => {
    const make = (text: string, extra = {}) => Object.assign(new Error(text), extra);
    expect(kinds(make('a'), make('a'))).toEqual([]);
    expect(kinds(make('a', { code: 1 }), make('b', { code: 2 }))).toEqual([
      'value_changed message',
      'value_changed code',
    ]);
    expect(message(new TypeError('a'), new RangeError('a'))).toEqual([
      'Prototype changed: TypeError → RangeError',
    ]);
    const nested = (n: number) => new Error('x', { cause: new Error('y', { cause: n }) });
    expect(kinds(nested(1), nested(2))).toEqual(['value_changed cause.cause']);
    expect(kinds(make('a', { line: 1 }), make('a', { line: 2 }))).toEqual(['value_changed line']);
    // Bun and other engines store positions in hidden properties.
    const placed = (line: number) =>
      Object.defineProperty(make('a'), 'originalLine', { value: line });
    expect(kinds(placed(1), placed(2))).toEqual([]);
    const symbol = Symbol('x');
    expect(kinds(make('a', { [symbol]: 1 }), make('a'))).toEqual(['removed [Symbol(x)]']);
  });

  it('does not call values equal whose content it cannot see', () => {
    const generator = function* () {
      yield 1;
    };
    const pairs: [unknown, unknown][] = [
      [Promise.resolve(1), Promise.resolve(1)],
      [new WeakMap(), new WeakMap()],
      [new Headers({ a: '1' }), new Headers({ a: '2' })],
      [new Blob(['a']), new Blob(['b'])],
      [generator(), generator()],
      [[1].values(), [2].values()],
    ];
    for (const [a, b] of pairs) {
      expect(kinds(a, b)[0]).toMatch(/^reference_changed/);
      expect(kinds(a, a)).toEqual([]);
    }
    expect(message(pairs[0]![0], pairs[0]![1])[0]).toContain('cannot be inspected');
  });

  it('compares objects from another realm', () => {
    const code = `({ d: new Date(5), r: /x/g, m: new Map([[1, { a: 1 }]]), s: new Set([1]),
      a: [1, { b: 2 }], u: new Uint8Array([1, 2]), e: new TypeError('x'), n: null })`;
    const foreign: any = runInNewContext(code);
    const local: any = runInNewContext(code); // Another realm again.
    const own = {
      d: new Date(5),
      r: /x/g,
      m: new Map([[1, { a: 1 }]]),
      s: new Set([1]),
      a: [1, { b: 2 }],
      u: new Uint8Array([1, 2]),
      e: new TypeError('x'),
      n: null,
    };
    expect(kinds(foreign, own)).toEqual([]);
    expect(kinds(foreign, local)).toEqual([]);
    expect(kinds({ ...foreign, d: new Date(6) }, own)).toEqual(['value_changed d']);
  });

  it('detects a class that only has the name of a built-in one', () => {
    const Fake = {
      Map: class Map {
        x = 1;
      },
    }.Map;
    expect(kinds(new Fake(), new Fake())).toEqual([]);
    expect(kinds(new Fake(), new Map())).toEqual(['type_changed']);
  });
});

describe('circular and shared references', () => {
  const loop = (name: string) => {
    const value: any = { name };
    value.self = value;
    return value;
  };

  it('ends for self references', () => {
    expect(kinds(loop('John'), loop('Jane'))).toEqual(['value_changed name']);
    expect(kinds(loop('John'), loop('John'))).toEqual([]);
  });

  it('compares pairs, not single objects', () => {
    const a: any = { v: 1 };
    a.next = { v: 1, next: a };
    const b: any = { v: 1 };
    b.next = b; // Unrolled, both are the same endless list.
    expect(kinds(a, b)).toEqual([]);
    a.next.v = 2;
    expect(kinds(a, b)).toEqual(['value_changed next.v']);
  });

  it('ends for cycles through arrays, Maps and Sets in every mode', () => {
    const make = (n: number) => {
      const root: any = { list: [], n };
      root.list.push({ root }, { root, x: 1 });
      root.set = new Set([{ root }, root]);
      root.map = new Map([[{ root }, root]]);
      return root;
    };
    for (const arrayMode of ['ordered', 'unordered'] as const) {
      expect(kinds(make(1), make(1), { arrayMode })).toEqual([]);
      expect(kinds(make(1), make(2), { arrayMode })).toContain('value_changed n');
    }
    expect(kinds(make(1), make(1), { ignorePaths: ['**.zzz'] })).toEqual([]);
  });

  it('reports a shared object at every path', () => {
    const [x, y] = [{ v: { n: 1 } }, { v: { n: 2 } }];
    expect(kinds({ a: x, b: x }, { a: y, b: y })).toEqual([
      'value_changed a.v.n',
      'value_changed b.v.n',
    ]);
  });

  it('compares one object with several partners', () => {
    const x = { v: { n: 1 } };
    const copy = () => ({ v: { n: 1 } });
    expect(kinds([x, x, x, x], [copy(), copy(), copy(), copy()])).toEqual([]);
    expect(kinds([x, x, x], [copy(), copy(), { v: { n: 2 } }])).toEqual(['value_changed [2].v.n']);
  });

  it('visits equal shared objects once', () => {
    const make = () => {
      let node: any = { leaf: 1 };
      for (let i = 0; i < 60; i++) node = { left: node, right: node };
      return node;
    };
    expect(kinds(make(), make())).toEqual([]); // 2^60 paths
  });
});
