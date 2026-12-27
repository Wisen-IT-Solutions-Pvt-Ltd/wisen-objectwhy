import { describe, expect, it } from 'vitest';
import {
  assertEqual,
  createComparator,
  diff,
  explain,
  IncompleteComparisonError,
  isEqual,
  ObjectDifferenceError,
  objectWhy,
  type ObjectWhyOptions,
} from '../src/index.js';

const paths = (a: unknown, b: unknown, options?: ObjectWhyOptions) =>
  objectWhy(a, b, options).differences.map((d) => d.path);

describe('paths', () => {
  it('formats unusual names so that they can be read back', () => {
    const names = [
      'with.dots',
      'with spaces',
      'a"b',
      "it's",
      'back\\slash',
      '*',
      '1',
      '',
      'ñ',
      '__proto__',
    ];
    for (const name of names) {
      const make = (value: number) => ({ data: JSON.parse(`{${JSON.stringify(name)}: ${value}}`) });
      const [path] = paths(make(1), make(2));
      expect(path).toMatch(/^data/);
      expect(diff(make(1), make(2))[0]!.pathSegments).toEqual(['data', name]);
      expect(isEqual(make(1), make(2), { ignorePaths: [path!] })).toBe(true);
    }
    expect(paths({ data: { 'property.with.dots': 1 } }, { data: {} })).toEqual([
      'data["property.with.dots"]',
    ]);
  });

  it('escapes characters that can change a terminal', () => {
    expect(paths({ '\u001b[31m\u202e\u009b': 1 }, {})).toEqual(['["\\u001b[31m\\u202e\\u009b"]']);
  });

  it('keeps array indexes as numbers', () => {
    const [difference] = diff(
      { users: [{ profile: { email: 1 } }] },
      { users: [{ profile: { email: 2 } }] },
    );
    expect(difference).toMatchObject({
      path: 'users[0].profile.email',
      pathSegments: ['users', 0, 'profile', 'email'],
    });
  });
});

describe('ignorePaths', () => {
  const token = Symbol('token');
  const a = {
    users: [
      { id: 1, t: 1 },
      { id: 2, t: 1 },
    ],
    meta: { id: 1, deep: { id: 1 } },
    [token]: 1,
  };
  const b = {
    users: [
      { id: 1, t: 2 },
      { id: 3, t: 2 },
    ],
    meta: { id: 2, deep: { id: 2 } },
    [token]: 2,
  };
  const all = [
    'users[0].t',
    'users[1].id',
    'users[1].t',
    'meta.id',
    'meta.deep.id',
    '[Symbol(token)]',
  ];

  it.each<[ObjectWhyOptions['ignorePaths'], string[]]>([
    [[], all],
    [['meta'], ['users[0].t', 'users[1].id', 'users[1].t', '[Symbol(token)]']],
    [['users[*].t'], ['users[1].id', 'meta.id', 'meta.deep.id', '[Symbol(token)]']],
    [
      ['users.*.t', 'users[1]'],
      ['meta.id', 'meta.deep.id', '[Symbol(token)]'],
    ],
    [['**.id'], ['users[0].t', 'users[1].t', '[Symbol(token)]']],
    [['meta.**'], ['users[0].t', 'users[1].id', 'users[1].t', '[Symbol(token)]']],
    [
      ['**.deep.**.id', '[Symbol(token)]'],
      ['users[0].t', 'users[1].id', 'users[1].t', 'meta.id'],
    ],
    [['["meta"][\'id\']', 'meta["*"]'], all.filter((p) => p !== 'meta.id')],
    [[/^users\[\d+\]\.t$/g], ['users[1].id', 'meta.id', 'meta.deep.id', '[Symbol(token)]']],
    [[(segments) => segments.includes('users')], ['meta.id', 'meta.deep.id', '[Symbol(token)]']],
    [['id', 'users[*].t.more', '**.x.**'], all],
  ])('%s', (ignorePaths, expected) => {
    expect(paths(a, b, { ignorePaths })).toEqual(expected);
  });

  it('covers added, removed and nested values', () => {
    expect(isEqual({ updatedAt: 1 }, {}, { ignorePaths: ['updatedAt'] })).toBe(true);
    expect(isEqual({}, { updatedAt: { x: 1 } }, { ignorePaths: ['updatedAt'] })).toBe(true);
    expect(isEqual(new Map([['a', 1]]), new Map([['a', 2]]), { ignorePaths: ['a'] })).toBe(true);
    expect(isEqual(1, 2, { ignorePaths: [() => true] })).toBe(true);
  });

  it('matches quickly against hostile patterns', () => {
    const deep = (value: number) => {
      let node: any = value;
      for (let i = 0; i < 300; i++) node = { a: node };
      return node;
    };
    const ignorePaths = [`${'**.a.'.repeat(20)}b`];
    const start = performance.now();
    expect(paths(deep(1), deep(2), { ignorePaths })).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each(['', 'a..b', '.a', 'a.', 'a[', 'a[]', 'a]b', 'a["\\x"]', '[0]a'])(
    'rejects %j',
    (pattern) => {
      expect(() => objectWhy(1, 1, { ignorePaths: [pattern] })).toThrow(TypeError);
    },
  );
});

describe('tolerance and strings', () => {
  it('compares numbers with an absolute tolerance', () => {
    const near = (x: unknown, y: unknown, numericTolerance = 0.001) =>
      isEqual({ x }, { x: y }, { numericTolerance });
    expect(near(10.00001, 10.00002)).toBe(true);
    expect(near(10, 10.01)).toBe(false);
    expect(near(0, -0)).toBe(true);
    expect(near(NaN, NaN)).toBe(true);
    expect(near(NaN, 1)).toBe(false);
    expect(near(Infinity, -Infinity)).toBe(false);
    expect(near(Infinity, 1e308)).toBe(false);
    expect(near(1n, 2n, 5)).toBe(false);
    expect(near(1, '1', 5)).toBe(false);
    const array = (n: number) => new Float32Array([n]);
    expect(near(array(1), array(1.0001))).toBe(true);
  });

  it('compares numbers with a relative tolerance', () => {
    expect(isEqual(1000, 1009, { relativeTolerance: 0.01 })).toBe(true);
    expect(isEqual(1000, 1020, { relativeTolerance: 0.01 })).toBe(false);
    expect(isEqual(Infinity, 5, { relativeTolerance: 0.01 })).toBe(false);
  });

  it('normalizes strings only on request', () => {
    expect(isEqual('A', 'a')).toBe(false);
    expect(isEqual('A', 'a', { stringOptions: { ignoreCase: true } })).toBe(true);
    expect(isEqual(' a', 'a ', { stringOptions: { trim: true } })).toBe(true);
    expect(isEqual('é', 'e\u0301', { stringOptions: { normalizeUnicode: true } })).toBe(true);
    expect(isEqual('é', 'e\u0301', { stringOptions: { trim: true } })).toBe(false);
    expect(isEqual({ A: 1 }, { a: 1 }, { stringOptions: { ignoreCase: true } })).toBe(false);
  });
});

describe('custom comparators', () => {
  class Money {
    #amount: number;
    constructor(amount: number) {
      this.#amount = amount;
    }
    get amount() {
      return this.#amount;
    }
  }
  const money = {
    test: (a: unknown, b: unknown) => a instanceof Money && b instanceof Money,
    compare: (a: Money, b: Money) => a.amount === b.amount,
  };

  it('decides for matching values', () => {
    const comparators = [money];
    expect(isEqual([new Money(1)], [new Money(1)], { comparators })).toBe(true);
    expect(paths([new Money(1)], [new Money(2)], { comparators })).toEqual(['[0]']);
    expect(isEqual([new Money(1)], [new Money(1)], { comparators, arrayMode: 'unordered' })).toBe(
      true,
    );
  });

  it('adds its message', () => {
    const comparators = [
      { ...money, compare: () => ({ equal: false, message: 'Amounts differ.' }) },
    ];
    expect(diff(new Money(1), new Money(2), { comparators })[0]!.message).toBe(
      'Amounts differ: Money {} → Money {}',
    );
  });

  it('uses the first comparator with an answer', () => {
    const order: string[] = [];
    const make = (name: string, result: boolean | undefined) => ({
      test: () => true,
      compare: () => {
        order.push(name);
        return result;
      },
    });
    const comparators = [make('a', undefined), make('b', true), make('c', false)];
    expect(isEqual(1, 2, { comparators })).toBe(true);
    expect(order).toEqual(['a', 'b']);
  });

  it('can be limited to a path', () => {
    const comparators = [{ path: 'price', compare: (a: number, b: number) => Math.abs(a - b) < 1 }];
    expect(paths({ price: 1, tax: 1 }, { price: 1.5, tax: 1.5 }, { comparators })).toEqual(['tax']);
  });

  it('turns exceptions into comparison errors and goes on', () => {
    const comparators = [
      {
        path: 'a',
        compare: () => {
          throw new Error('boom');
        },
      },
    ];
    const result = objectWhy({ a: 1, b: 1 }, { a: 2, b: 2 }, { comparators });
    expect(result.differences.map((d) => d.kind)).toEqual(['comparison_error', 'value_changed']);
    expect(result.differences[0]!.message).toBe('Comparison failed: boom.');
    expect(result).toMatchObject({ equal: false, complete: false, truncated: false });
    expect(isEqual({ a: 1, b: 1 }, { a: 2, b: 2 }, { comparators })).toBe(false);
    expect(() => isEqual({ a: 1 }, { a: 2 }, { comparators })).toThrow(IncompleteComparisonError);
  });
});

describe('redactPaths', () => {
  const secret = 'S3CRET';
  const reports = (a: unknown, b: unknown, options: ObjectWhyOptions) => {
    const result = objectWhy(a, b, options);
    const styles = ['detailed', 'compact', 'tree', 'markdown', 'json', 'summary'] as const;
    return [
      ...styles.map((style) => result.explain({ style })),
      JSON.stringify(result),
      JSON.stringify(result.differences.map((d) => [d.before, d.after, d.pathSegments])),
    ].join('\n');
  };

  it('hides values in every report', () => {
    const options = { redactPaths: ['password'] };
    const text = reports({ password: secret }, { password: `${secret}2` }, options);
    expect(text).not.toContain(secret);
    expect(text).toContain('Value changed from [REDACTED] to [REDACTED].');
    expect(diff({ password: 1 }, { password: '1' }, options)[0]).toEqual({
      kind: 'value_changed',
      path: 'password',
      pathSegments: ['password'],
      before: '[REDACTED]',
      after: '[REDACTED]',
      message: 'Value changed from [REDACTED] to [REDACTED].',
      redacted: true,
    });
    expect(isEqual({ password: { a: 1 } }, { password: { a: 1 } }, options)).toBe(true);
    expect(objectWhy({ password: { a: 1 } }, { password: { a: 1 } }, options).equal).toBe(true);
  });

  it('hides values inside added, removed and changed parents', () => {
    const user = () => ({ id: 1, auth: { password: secret }, list: [{ password: secret }] });
    const options = { redactPaths: ['**.password'] };
    const cases: [unknown, unknown][] = [
      [{ user: user() }, {}],
      [{}, { user: user() }],
      [{ user: user() }, { user: 'text' }],
      [{ u: new Map([['x', user()]]) }, {}],
      [{ u: new Map([[user(), 1]]) }, {}],
      [new Set([user()]), new Set()],
      [{ e: Object.assign(new Error('x'), user()) }, {}],
      [{ u: Object.defineProperty({}, 'password', { value: secret }) }, {}],
    ];
    for (const [a, b] of cases) expect(reports(a, b, options)).not.toContain(secret);
    const message = { redactPaths: ['e.message'] };
    expect(reports({ e: new Error(secret) }, {}, message)).not.toContain(secret);
    const arrays = { redactPaths: ['**.password'], arrayMode: 'unordered' as const };
    expect(reports([user()], [], arrays)).not.toContain(secret);
  });

  it('does not reveal names below a redacted path or error details', () => {
    const text = reports(
      { keys: { [secret]: 1 } },
      { keys: { [secret]: 2 } },
      { redactPaths: ['keys'] },
    );
    expect(text).not.toContain(secret);
    const comparators = [
      {
        path: 'keys',
        compare: () => {
          throw new Error(secret);
        },
      },
    ];
    expect(reports({ keys: 1 }, { keys: 2 }, { redactPaths: ['keys'], comparators })).not.toContain(
      secret,
    );
    expect(
      reports({ keys: 1 }, { keys: 2 }, { redactPaths: ['other'], comparators }),
    ).not.toContain(secret);
    const getter = {
      get password() {
        return secret;
      },
    };
    expect(reports({ a: getter }, {}, { redactPaths: ['a.password'] })).toContain('[REDACTED]');
  });

  it('keeps the originals and unaffected values', () => {
    const before = { a: { token: secret, list: [1, 2], self: null as unknown } };
    before.a.self = before.a;
    const plain = { x: [1], m: new Map([[1, 1]]), s: new Set([NaN]) };
    const result = objectWhy({ ...before, plain }, {}, { redactPaths: ['a.token'] });
    expect(before.a.token).toBe(secret);
    expect(result.differences[0]!.before).toEqual({
      token: '[REDACTED]',
      list: [1, 2],
      self: '[Circular]',
    });
    expect(result.differences[1]!.before).toBe(plain);
  });

  it('hides what it cannot check', () => {
    let deep: any = { token: secret };
    for (let i = 0; i < 200; i++) deep = { deep };
    expect(reports({ deep }, {}, { redactPaths: ['**.token'] })).not.toContain(secret);
    const wide = Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`k${i}`, secret]));
    expect(reports({ wide }, {}, { redactPaths: ['x'] })).not.toContain(secret);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(reports({ a: 1, proxy }, {}, { redactPaths: ['x'] })).toContain('REDACTED');
  });
});

describe('limits', () => {
  it('reports maxDepth without claiming equality', () => {
    const options = { maxDepth: 2 };
    const result = objectWhy({ a: { b: { c: 1 } } }, { a: { b: { c: 1 } } }, options);
    expect(result).toMatchObject({ equal: false, complete: false, truncated: true });
    expect(result.truncationReason).toBe('maxDepth (2) reached at a.b');
    expect(result.differences).toEqual([]);
    expect(result.explain()).toContain('Equality could not be established.');
    expect(result.explain({ style: 'compact' })).toContain('Equality could not be established.');
    expect(isEqual({ a: { b: 1 } }, { a: { b: 1 } }, options)).toBe(true);
    expect(() => isEqual({ a: { b: {} } }, { a: { b: {} } }, options)).toThrow(/maxDepth/);
    expect(isEqual({ a: { b: {} }, z: 1 }, { a: { b: {} }, z: 2 }, options)).toBe(false);
  });

  it('stops after maxDifferences', () => {
    const result = objectWhy([1, 2, 3], [4, 5, 6], { maxDifferences: 2 });
    expect(result.summary.total).toBe(2);
    expect(result.truncationReason).toBe('maxDifferences (2) reached');
    expect(objectWhy([1, 2], [4, 5], { maxDifferences: 2 }).complete).toBe(true);
    expect(isEqual([1, 2, 3], [4, 5, 6], { maxDifferences: 1 })).toBe(false);
  });

  it('stops after maxNodes, also while matching', () => {
    expect(objectWhy([1, 2, 3], [1, 2, 3], { maxNodes: 3 })).toMatchObject({
      equal: false,
      truncated: true,
    });
    expect(objectWhy([1, 2, 3], [1, 2, 3], { maxNodes: 4 }).equal).toBe(true);
    const list = (shift: number) =>
      Array.from({ length: 300 }, (_, i) => ({ a: { v: i + shift } }));
    const result = objectWhy(list(0), list(1000), { arrayMode: 'unordered', maxNodes: 1000 });
    expect(result).toMatchObject({ equal: false, truncated: true, differences: [] });
  });

  it('throws from diff() with the differences found so far', () => {
    try {
      diff([1, 2], [3, 4], { maxDifferences: 1 });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(IncompleteComparisonError);
      expect((error as IncompleteComparisonError).differences).toHaveLength(1);
      expect((error as Error).message).toBe('Incomplete comparison: maxDifferences (1) reached.');
    }
  });

  it('survives very deep objects', () => {
    const deep = (levels: number, end: unknown, wrap = (x: unknown): unknown => ({ x })) => {
      let node = end;
      for (let i = 0; i < levels; i++) node = wrap(node);
      return node;
    };
    expect(objectWhy(deep(100_000, 1), deep(100_000, 1)).truncated).toBe(true);
    const result = objectWhy(deep(50_000, 1), deep(50_000, 2), { maxDepth: Infinity });
    expect(result.differences[0]!.pathSegments).toHaveLength(50_000);
    expect(result.explain({ style: 'compact' }).length).toBeGreaterThan(50_000);
    const sets = (end: number) => deep(5000, end, (x) => new Set([x]));
    expect(objectWhy(sets(1), sets(1), { maxDepth: Infinity })).toMatchObject({
      equal: false,
      truncated: true,
    });
  });

  it.each<ObjectWhyOptions>([
    { maxDepth: 0 },
    { maxNodes: 1.5 },
    { maxDifferences: NaN },
    { numericTolerance: -1 },
    { relativeTolerance: Infinity },
    { arrayMode: 'keyed' },
    { arrayMode: 'other' as 'keyed' },
    { arrayKey: '' },
    { arrayRules: [{ path: 'a', mode: 'keyed' }] },
    { comparators: [{ compare: () => true }] },
    { comparators: [{ path: 'a' } as any] },
    { ignorePaths: [5 as any] },
  ])('rejects invalid options %j', (options) => {
    expect(() => createComparator(options)).toThrow(TypeError);
  });
});

describe('hostile input', () => {
  it('reports exceptions from a Proxy and goes on', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const result = objectWhy({ p: proxy, x: 1 }, { p: {}, x: 2 });
    expect(result.differences.map((d) => `${d.kind} ${d.path}`)).toEqual([
      'comparison_error p',
      'value_changed x',
    ]);
    expect(result.complete).toBe(false);
    expect(result.explain({ style: 'markdown' })).toContain('Not compared');
    expect(objectWhy({ p: proxy }, {}).explain()).toContain('[Unreadable]');
    expect(() => objectWhy(proxy, {})).not.toThrow();
    const strange = new Proxy(
      {},
      {
        ownKeys: () => {
          throw 'text';
        },
      },
    );
    expect(objectWhy(strange, {}).differences[0]!.message).toBe('Comparison failed: text.');
    const badError = Object.defineProperty({}, 'message', {
      get: () => {
        throw new Error();
      },
    });
    const worse = new Proxy(
      {},
      {
        ownKeys: () => {
          throw badError;
        },
      },
    );
    expect(objectWhy(worse, {}).equal).toBe(false);
    const worst = new Proxy(
      {},
      {
        ownKeys: () => {
          throw proxy;
        },
      },
    );
    expect(objectWhy(worst, {}).differences[0]!.message).toContain('could not be compared');
  });

  it('reports errors found while matching', () => {
    const make = () =>
      new Proxy(
        { a: 1 },
        {
          getOwnPropertyDescriptor: () => {
            throw new Error('no');
          },
        },
      );
    const result = objectWhy(new Set([make()]), new Set([make()]), { ignoreUndefined: true });
    expect(result).toMatchObject({ equal: false, complete: false });
    expect(result.differences[0]!.kind).toBe('comparison_error');
  });

  it('works with a transparent Proxy and explains an unreadable one', () => {
    expect(isEqual(new Proxy({ a: [1] }, {}), { a: [1] })).toBe(true);
    const date = new Proxy(new Date(1), {});
    const [difference] = objectWhy({ date }, { date: new Date(1) }).differences;
    expect(difference!.message).toMatch(/content of this Date cannot be read.*Proxy/);
    const detached = new ArrayBuffer(1);
    structuredClone(detached, { transfer: [detached] });
    expect(
      objectWhy(new DataView(new ArrayBuffer(1)), new DataView(new ArrayBuffer(1))).equal,
    ).toBe(true);
    expect(objectWhy(detached, new ArrayBuffer(1)).equal).toBe(false);
  });

  it('does not touch prototypes or call toJSON', () => {
    const evil = JSON.parse(
      '{"__proto__": {"polluted": 1}, "constructor": {"prototype": {"polluted": 1}}}',
    );
    let called = false;
    evil.toJSON = () => (called = true);
    const result = objectWhy({ x: evil }, {}, { redactPaths: ['x.nothing', 'x.toJSON'] });
    const json = JSON.stringify(result);
    result.explain();
    expect(({} as any).polluted).toBeUndefined();
    expect(json).toContain('"__proto__":{"polluted":1}');
    expect(called).toBe(false);
  });

  it('does not change the input', () => {
    const freeze = (value: any): any => {
      if (typeof value === 'object' && value) Object.values(value).forEach(freeze);
      return Object.freeze(value);
    };
    const make = (n: number) =>
      freeze({ a: [{ id: n }, { id: 2 }], m: new Map([[1, n]]), d: new Date(n) });
    const [a, b] = [make(1), make(3)];
    const copy = structuredClone(a);
    for (const arrayMode of ['ordered', 'unordered', 'keyed'] as const) {
      const result = objectWhy(a, b, { arrayMode, arrayKey: 'id', redactPaths: ['a[0].id'] });
      result.explain();
      result.toJSON();
    }
    expect(a).toEqual(copy);
  });
});

describe('public functions', () => {
  it('assertEqual throws with the result', () => {
    expect(() => assertEqual({ a: 1 }, { a: 1 })).not.toThrow();
    try {
      assertEqual({ a: 1, extra: 1 }, { a: '1' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ObjectDifferenceError);
      const { message, name, result } = error as ObjectDifferenceError;
      expect(name).toBe('ObjectDifferenceError');
      expect(result.summary).toMatchObject({ added: 1, typeChanged: 1 });
      expect(message).toContain('Expected value: "1"\n   Actual value: 1');
    }
    expect(() => assertEqual([[1]], [[1]], { maxDepth: 1 })).toThrow(/could not be established/);
  });

  it('createComparator reuses options', () => {
    const compare = createComparator({ ignorePaths: ['updatedAt'], numericTolerance: 0.01 });
    expect(compare({ updatedAt: 1, x: 1 }, { updatedAt: 2, x: 1.001 }).equal).toBe(true);
    expect(compare({ x: 1 }, { x: 2 }).equal).toBe(false);
    expect(createComparator()(1, 1).equal).toBe(true);
  });

  it('explain takes options for both steps', () => {
    expect(explain({ a: 1 }, { a: 1 })).toBe('Objects are equal.');
    const labels = { before: 'Old', after: 'New' };
    expect(explain({}, { a: 1 }, { labels })).toContain('New: 1');
    expect(explain({ a: 1, b: 1 }, { a: 2, b: 2 }, { ignorePaths: ['b'], style: 'compact' })).toBe(
      'a: Value changed: 1 → 2',
    );
    expect(explain([1, 2], [3, 4], { maxDifferences: 1 })).toContain('maxDifferences (1) reached');
  });
});
