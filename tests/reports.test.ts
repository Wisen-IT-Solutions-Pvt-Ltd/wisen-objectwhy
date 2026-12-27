import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findHints } from '../src/hints.js';
import {
  type ExplainStyle,
  explain,
  isEqual,
  objectWhy,
  type ObjectWhyOptions,
} from '../src/index.js';
import { toEqualWhy } from '../src/matchers.js';

const john = { name: 'John', age: 30, address: { city: 'Chennai', pin: 600001 }, active: true };
const changed = {
  name: 'John',
  age: '30',
  address: { city: 'Bangalore', pin: 600001 },
  role: 'admin',
};

describe('explain', () => {
  it('prints the documented detailed report', () => {
    expect(objectWhy(john, changed).explain()).toBe(`Objects are different.

1. age
   Type changed: number → string
   Previous value: 30
   Current value: "30"

2. address.city
   Value changed: "Chennai" → "Bangalore"

3. active
   Property removed.
   Previous value: true

4. role
   Property added.
   Current value: "admin"

Summary:
  Added: 1
  Removed: 1
  Modified: 1
  Type changed: 1
  Total differences: 4`);
  });

  it('prints the other styles', () => {
    const print = (style: ExplainStyle) =>
      objectWhy(john, changed).explain({ style, hints: findHints });
    expect(print('compact').split('\n')[0]).toBe(
      'age: Type changed: number → string (30 → "30") [Both print as 30; only the type differs.]',
    );
    expect(print('summary')).toMatch(/^Objects are different.\nSummary:/);
    expect(print('tree')).toContain('├─ address\n│  └─ city: Value changed');
    expect(print('markdown')).toContain(
      '| `age` | Type changed | `30` | `"30"` | Type changed. Both print as 30; only the type differs. |',
    );
    const json = JSON.parse(print('json'));
    expect(json.differences[0].hint).toContain('only the type');
    expect(json.differences[1]).not.toHaveProperty('hint');
    for (const style of ['compact', 'summary', 'tree', 'detailed'] as const)
      expect(explain(1, 1, { style })).toBe('Objects are equal.');
    expect(objectWhy(1, 1).toMarkdown()).toBe('**Objects are equal.**');
    expect(() => explain(1, 2, { style: 'toString' as 'json' })).toThrow(TypeError);
  });

  it('draws several notes at one place in the tree', () => {
    class A {
      x = 1;
    }
    const options = { compareDescriptors: true };
    const text = objectWhy(
      { a: new A(), z: 1 },
      { a: Object.freeze({ x: 2 }), z: 2 },
      options,
    ).explain({ style: 'tree' });
    expect(text).toContain('├─ a: Prototype changed: A → object\n│  └─ x: Property flags changed');
    expect(text).toContain('\n│        Value changed: 1 → 2\n└─ z: Value changed');
    expect(objectWhy(new Set([1]), new Set([2])).explain({ style: 'tree' })).toContain(
      '└─ [<value 0>]: Set value removed (1)',
    );
    // Two notes and a child: the line between them continues.
    const notes = objectWhy({ k: new A() }, Object.freeze({ k: { x: 2 } }), options);
    expect(notes.explain({ style: 'tree' })).toBe(`(root)
└─ k: Property flags changed: writable true → false, configurable true → false
   │  Prototype changed: A → object
   └─ x: Value changed: 1 → 2`);
  });

  it('limits the printed differences and says so', () => {
    const list = (add: number) => Array.from({ length: 150 }, (_, i) => i + add);
    const result = objectWhy(list(0), list(1000));
    for (const style of ['detailed', 'compact', 'tree', 'markdown'] as const)
      expect(result.explain({ style })).toContain('… and 50 more differences');
    expect(result.explain({ maxDifferences: 200 })).not.toContain('more differences');
  });

  it('counts consistently', () => {
    const a = { n: 1, list: [{ id: 1 }, { id: 2 }], f: () => 1, t: 1, gone: 1 };
    const b = { n: 2, list: [{ id: 2 }, { id: 1 }], f: () => 2, t: '1', extra: 1 };
    const { summary, differences } = objectWhy(a, b, { arrayKey: 'id' });
    expect(summary).toEqual({
      total: 6,
      added: 1,
      removed: 1,
      modified: 1,
      typeChanged: 1,
      reordered: 1,
      other: 1,
    });
    expect(differences).toHaveLength(6);
    for (const style of ['detailed', 'markdown'] as const)
      expect(objectWhy(a, b, { arrayKey: 'id' }).explain({ style }).toLowerCase()).toContain(
        'reordered',
      );
  });

  it('keeps Markdown tables intact', () => {
    const text = objectWhy({ 'a|`b`': '<b>|``x``\n' }, { 'a|`b`': 1 }).toMarkdown();
    const row = text.split('\n').find((line) => line.startsWith('| `'))!;
    expect(row.replace(/\\\|/g, '').split('|')).toHaveLength(7);
    const comparators = [
      { test: () => true, compare: () => ({ equal: false, message: '<img src=x> [a](b)' }) },
    ];
    expect(objectWhy([1], [2], { comparators }).toMarkdown()).toContain(
      '&lt;img src=x&gt; \\[a\\](b)',
    );
  });

  it('shortens values', () => {
    const text = (value: unknown) =>
      objectWhy({}, { x: value }).explain({ style: 'compact' }).slice(19, -1);
    expect(text('x'.repeat(500))).toContain('(500 characters)');
    expect(text([1, 2, 3, 4, 5, 6, 7])).toBe('[1, 2, 3, 4, 5, … 2 more]');
    expect(text({ a: { b: { c: 1 } }, 'x y': [[1]], [Symbol('s')]: -0 })).toBe(
      '{a: {b: {…}}, "x y": [[… 1 elements]], [Symbol(s)]: -0}',
    );
    expect(text([, undefined])).toBe('[<empty>, undefined]');
    expect(text(new Map<unknown, unknown>([[{ a: 1 }, new Map([[1, new Map()]])]]))).toBe(
      'Map(1) {{…} => Map(1) {1 => Map(0)}}',
    );
    expect(text(new Set([[new Set([1])]]))).toBe('Set(1) {[Set(1)]}');
    expect(text(new RangeError('bad\nline'))).toBe('RangeError: bad\\nline');
    expect(text(new Error())).toBe('Error');
    expect(text(Object.create(Error.prototype, { message: { value: 5 } }))).toBe('Error');
    expect(text(Promise.resolve())).toBe('[Promise]');
    expect(text(new Uint8Array(3))).toBe('Uint8Array(3)');
    expect(text(5n)).toBe('5n');
    expect(text(() => 1)).toMatch(/^\[Function /);
    expect(
      text(
        (
          () => () =>
            1
        )(),
      ),
    ).toBe('[Function (anonymous)]');
    expect(
      text({
        get a() {
          return 1;
        },
      }),
    ).toBe('{a: [Getter]}');
  });

  it('shows long strings around the first difference', () => {
    const base = 'lorem ipsum '.repeat(30);
    const [difference] = objectWhy(`${base}A${base}`, `${base}B${base}`).differences;
    expect(difference!.message).toMatch(/^Value changed: …".*A.*"… → …".*B.*"…$/);
    expect(difference!.message.length).toBeLessThan(200);
    expect(objectWhy('x', `y${base}`).differences[0]!.message).toContain('"x" → "ylorem');
  });
});

describe('toJSON', () => {
  const encode = (value: unknown) => {
    const result = objectWhy({}, { value });
    return JSON.parse(JSON.stringify(result)).differences[0].after;
  };

  it('represents every value', () => {
    const loop: any = { a: 1 };
    loop.self = loop;
    class Point {
      x = 1;
    }
    expect(encode(undefined)).toEqual({ $type: 'undefined' });
    expect(encode(5n)).toEqual({ $type: 'bigint', value: '5' });
    expect(encode(Symbol('s'))).toEqual({ $type: 'symbol', value: 'Symbol(s)' });
    expect(encode([NaN, -Infinity, -0, 1.5, null, 'x', true])).toEqual([
      { $type: 'number', value: 'NaN' },
      { $type: 'number', value: '-Infinity' },
      { $type: 'number', value: '-0' },
      1.5,
      null,
      'x',
      true,
    ]);
    expect(encode(function name() {})).toEqual({ $type: 'function', name: 'name' });
    expect(encode(loop)).toEqual({ a: 1, self: { $type: 'circular' } });
    expect(encode(new Date(0))).toEqual({ $type: 'Date', value: '1970-01-01T00:00:00.000Z' });
    expect(encode(new Date(NaN))).toEqual({ $type: 'Date', value: null });
    expect(encode(new Map([[{ a: 1 }, 2]]))).toEqual({ $type: 'Map', entries: [[{ a: 1 }, 2]] });
    expect(encode(new Set([1]))).toEqual({ $type: 'Set', values: [1] });
    expect(encode(/x/g)).toEqual({ $type: 'RegExp', value: '/x/g' });
    expect(encode(new Point())).toEqual({ $type: 'Point', properties: { x: 1 } });
    expect(encode({ $type: 'fake' })).toEqual({ $type: 'object', properties: { $type: 'fake' } });
    expect(encode(new Uint8Array([1, 2]))).toEqual({
      $type: 'Uint8Array',
      length: 2,
      values: [1, 2],
    });
    expect(encode(Object.assign(new Error('m'), { code: 1 }))).toEqual({
      $type: 'Error',
      message: 'm',
      properties: { code: 1 },
    });
    expect(encode(Promise.resolve())).toEqual({ $type: 'Promise' });
    expect(
      encode([
        ,
        {
          get x() {
            return 1;
          },
        },
      ]),
    ).toEqual([{ $type: 'hole' }, { x: { $type: 'accessor' } }]);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(encode([proxy])).toEqual([{ $type: 'unreadable' }]);
  });

  it('is bounded', () => {
    const numbers = Array.from({ length: 1500 }, (_, i) => i);
    const omitted = { $type: 'truncated', omitted: 500 };
    expect(encode(numbers).at(-1)).toEqual(omitted);
    expect(encode(new Set(numbers)).values.at(-1)).toEqual(omitted);
    expect(encode(Object.fromEntries(numbers.map((n) => [`k${n}`, n])))['…']).toEqual(omitted);
    let deep: unknown = 1;
    for (let i = 0; i < 5000; i++) deep = [deep];
    expect(JSON.stringify(encode(deep))).toContain('truncated');
    const big = Array.from({ length: 400 }, () => numbers.slice(0, 900));
    expect(JSON.stringify(encode(big)).length).toBeLessThan(10_000_000);
  });

  it('writes paths with symbols and special numbers', () => {
    const key = Symbol('k');
    const a = { [key]: new Map([[NaN, 1]]) };
    const json = objectWhy(a, { [key]: new Map([[NaN, 2]]) }).toJSON();
    expect(json.differences[0]!.pathSegments).toEqual(['Symbol(k)', 'NaN']);
    expect(objectWhy([[1]], [[1]], { maxDepth: 1 }).toJSON().truncationReason).toContain(
      'maxDepth',
    );
  });
});

describe('findHints', () => {
  const hints = (a: unknown, b: unknown, options?: ObjectWhyOptions) => [
    ...findHints(objectWhy(a, b, options).differences).values(),
  ];
  const long = 'A long sentence that is used for tests.\nSecond line ';

  it.each<[unknown, unknown, RegExp]>([
    [30, '30', /Both print as 30/],
    [null, undefined, /null and undefined/],
    [new Date(0), '1970-01-01T00:00:00.000Z', /same point in time/],
    [0, new Date(0), /same point in time/],
    ['a\r\nb', 'a\nb', /line endings/],
    ['a ', 'a', /start or end/],
    ['a  b', 'a b', /whitespace/],
    ['é', 'e\u0301', /Unicode/],
    ['A', 'a', /upper and lower/],
    [`${long}one`, `${long}two`, /First difference at index 52 \(line 2, column 13\)/],
    ['x'.repeat(50), `${'x'.repeat(45)}yyyyy`, /index 45\.$/],
    [0.1 + 0.2, 0.3, /rounding/],
    [0, -0, /0 and -0/],
    [Symbol('a'), Symbol('a'), /Two different symbols/],
    [new Date(0), new Date(5.5 * 3_600_000), /Exactly 5.5 hours/],
  ])('%s and %s', (a, b, text) => expect(hints(a, b)[0]).toMatch(text));

  it('explains functions and classes', () => {
    const f = () => () => 1;
    expect(hints(f(), f())[0]).toContain('same source code');
    const c = () => class Same {};
    expect(hints(new (c())(), new (c())())[0]).toContain('two copies of a package');
  });

  it('finds renamed properties and reordered elements', () => {
    const [removed, added] = hints({ u: { userName: 'John' } }, { u: { user_name: 'John' } });
    expect(removed).toBe('Possibly renamed to u.user_name, which has the same value.');
    expect(added).toBe('Possibly renamed from u.userName, which had the same value.');
    expect(hints({ a: 'John' }, { b: 'John', c: 'John' })).toEqual([]);
    expect(hints({ a: 'John', b: 'John' }, { c: 'John' })).toHaveLength(2);
    expect(hints({ a: true }, { b: true })).toEqual([]);
    expect(hints({ x: { a: 'John' }, y: {} }, { x: {}, y: { a: 'John' } })).toEqual([]);
    expect(hints({ l: ['a', 'b', 'c'] }, { l: ['a', 'c', 'b'] })[0]).toBe(
      'These 2 elements have the same values in a different order.',
    );
    expect(hints(['a', 'b'], ['b', 'c'])).toEqual([]);
    expect(hints([['a'], ['b']], [['b'], ['a']])).toEqual([]);
  });

  it('stays silent without a reason, for redacted values and unreadable ones', () => {
    for (const [a, b] of [
      [1, 2],
      ['a', 'b'],
      [1, null],
      [{}, 'x'],
      [new Date(0), new Date(1)],
      [new Date(0), 5],
      [() => 1, () => 2],
      [Symbol('a'), Symbol('b')],
      [{ x: 1 }, new Map()],
      [true, false],
    ])
      expect(hints(a, b)).toEqual([]);
    expect(hints({ p: 'a ' }, { p: 'a' }, { redactPaths: ['p'] })).toEqual([]);
    const big = (key: string) =>
      Object.fromEntries(Array.from({ length: 200 }, (_, i) => [key + i, `value ${i}`]));
    expect(hints(big('a'), big('b'))).toEqual([]);
    const { proxy, revoke } = Proxy.revocable({}, {});
    const list = objectWhy({ a: 1 }, { a: proxy }).differences;
    revoke();
    expect(findHints(list).size).toBe(0);
  });
});

describe('toEqualWhy', () => {
  expect.extend({ toEqualWhy });
  it('works with expect.extend', () => {
    (expect({ a: 1 }) as any).toEqualWhy({ a: 1 });
    (expect({ a: 1 }) as any).not.toEqualWhy({ a: 2 });
    expect(() => (expect({ a: 1 }) as any).toEqualWhy({ a: '1' })).toThrow(
      /Expected value: "1"[^]*Hint: Both print/,
    );
    expect(() => (expect(1) as any).not.toEqualWhy(1)).toThrow(/they are equal/);
  });
});

describe('properties of the comparison', () => {
  const value = fc.anything({
    withBigInt: true,
    withDate: true,
    withMap: true,
    withSet: true,
    withTypedArray: true,
    withSparseArray: true,
    withNullPrototype: true,
    withBoxedValues: true,
    maxDepth: 3,
  });
  const modes = ['ordered', 'unordered'] as const;

  it('finds a value equal to its clone', async () => {
    await fc.assert(
      fc.property(value, fc.constantFrom(...modes), (x, arrayMode) => {
        const clone = structuredClone(x);
        // structuredClone turns null-prototype objects into plain ones, which count as equal.
        expect(objectWhy(x, clone, { arrayMode }).differences).toEqual([]);
      }),
      { numRuns: 1500 },
    );
  });

  it('is symmetric, agrees with isEqual and always gives reports', async () => {
    const swapped: Record<string, string> = { added: 'removed', removed: 'added' };
    await fc.assert(
      fc.property(value, value, fc.constantFrom(...modes), (x, y, arrayMode) => {
        const [there, back] = [objectWhy(x, y, { arrayMode }), objectWhy(y, x, { arrayMode })];
        const list = (result: typeof there, swap: boolean) =>
          result.differences.map((d) => `${(swap && swapped[d.kind]) || d.kind}`).sort();
        expect(list(there, false)).toEqual(list(back, true));
        expect(isEqual(x, y, { arrayMode })).toBe(there.equal);
        expect(there.explain()).toBe(objectWhy(x, y, { arrayMode }).explain());
        for (const style of ['tree', 'markdown', 'compact'] as const) there.explain({ style });
        JSON.parse(JSON.stringify(there));
        findHints(there.differences);
        const { total, ...parts } = there.summary;
        expect(Object.values(parts).reduce((sum, n) => sum + n)).toBe(total);
      }),
      { numRuns: 1500 },
    );
  });

  it('agrees with a JSON oracle on JSON data', async () => {
    // Arrays and objects get different tags, so that [] and {} never look the same.
    const sorted = (x: unknown): unknown =>
      Array.isArray(x)
        ? ['array', x.map(sorted)]
        : x && typeof x === 'object'
          ? [
              'object',
              Object.entries(x)
                .sort(([p], [q]) => (p < q ? -1 : 1))
                .map(([k, v]) => [k, sorted(v)]),
            ]
          : Object.is(x, -0)
            ? '-0'
            : [typeof x, x];
    const small = fc.jsonValue({ maxDepth: 2 });
    await fc.assert(
      fc.property(small, small, (x, y) => {
        const shape = (v: unknown) => JSON.stringify(sorted(v));
        if (typeof x !== 'object' || typeof y !== 'object' || !x || !y) return;
        if (shape(x) === shape(y)) expect(isEqual(x, y)).toBe(true);
        if (isEqual(x, y)) expect(shape(x)).toBe(shape(y));
      }),
      { numRuns: 1500 },
    );
  });
});
