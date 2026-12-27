# wisen-objectwhy

**Explains exactly why two JavaScript values are different.** Not just `false`, but where, what and, if possible, the likely reason.

```ts
import { objectWhy } from 'wisen-objectwhy';

const before = { name: 'John', age: 30, address: { city: 'Chennai', pin: 600001 }, active: true };
const after = {
  name: 'John',
  age: '30',
  address: { city: 'Bangalore', pin: 600001 },
  role: 'admin',
};

console.log(objectWhy(before, after).explain());
```

```text
Objects are different.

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
  Total differences: 4
```

- No runtime dependencies. TypeScript types, ESM and CommonJS.
- Runs in browsers, Node.js, Bun and Deno.
- Never calls getters, never changes your data, sends nothing anywhere.

## Contents

[Why](#why-this-library) · [Installation](#installation) · [Quick start](#quick-start) · [API](#api-reference) · [Options](#options) · [Paths](#paths-and-patterns) · [How values are compared](#how-values-are-compared) · [Kinds of differences](#kinds-of-differences) · [Hints](#hints) · [Test matcher](#test-matcher) · [Command line](#command-line) · [Compatibility](#compatibility) · [Security](#security) · [Size and speed](#size-and-speed) · [Other libraries](#other-libraries) · [Limitations](#known-limitations)

## Why this library

`deepEqual(a, b)` returns `false`, and then the search begins. Printing both objects does not help much when they have hundreds of properties, and `30` and `"30"` look almost the same.

wisen-objectwhy answers the next question: which property, at which path, changed in which way. The answer is readable text for people and structured data for programs. Typical uses are failing tests, changed API responses, state updates, configuration files and checks after a data migration.

It is careful about what it claims:

- A missing property is not the same as `undefined`.
- When a limit stops the comparison, the result says so. It never reports "equal" without having seen everything.
- When the content of a value cannot be read (a `Promise`, a `Proxy` around a `Date`), the report says that too.

## Installation

```bash
npm install wisen-objectwhy
```

```bash
pnpm add wisen-objectwhy
```

```bash
yarn add wisen-objectwhy
```

```bash
bun add wisen-objectwhy
```

## Quick start

Only a yes or no, stopping at the first difference:

```ts
import { isEqual } from 'wisen-objectwhy';

isEqual({ a: [1, 2] }, { a: [1, 2] }); // true
```

Differences as data:

```ts
import { diff } from 'wisen-objectwhy';

for (const { kind, path, before, after } of diff({ port: 80 }, { port: 8080 })) {
  console.log(kind, path, before, after); // value_changed port 80 8080
}
```

API responses, with lists matched by `id`, noise left out and secrets hidden:

```ts
import { createComparator } from 'wisen-objectwhy';

const compare = createComparator({
  arrayRules: [
    { path: 'users', mode: 'keyed', key: 'id' },
    { path: 'users[*].roles', mode: 'unordered' },
  ],
  ignorePaths: ['requestId', 'users[*].lastLogin'],
  redactPaths: ['**.token'],
});

const yesterday = { requestId: 1, users: [{ id: 7, roles: ['a', 'b'], token: 'x' }] };
const today = { requestId: 2, users: [{ id: 7, roles: ['b', 'a'], token: 'y' }] };

console.log(compare(yesterday, today).explain({ style: 'compact' }));
// users[0].token: Value changed from [REDACTED] to [REDACTED].
```

More in [examples](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-objectwhy/tree/main/examples).

## API reference

| Function                                  | Returns                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| `objectWhy(before, after, options?)`      | A `ComparisonResult` with everything                                      |
| `isEqual(before, after, options?)`        | `true` or `false`                                                         |
| `diff(before, after, options?)`           | An array of `Difference`                                                  |
| `explain(before, after, options?)`        | Text. Accepts comparison and `explain` options together                   |
| `assertEqual(actual, expected, options?)` | Nothing, or throws an `ObjectDifferenceError` with a `result`             |
| `createComparator(options)`               | A function `(before, after) => ComparisonResult`. Checks the options once |

All functions use the same rules, so `isEqual()` is `true` exactly when `objectWhy()` finds nothing.

**When the comparison is incomplete** because of a limit or an unreadable value:

- `objectWhy()` returns `equal: false` and `complete: false`.
- `isEqual()` returns `false` if it already found a difference. Otherwise it throws an `IncompleteComparisonError`, because neither answer would be true.
- `diff()` throws an `IncompleteComparisonError`. Its property `differences` has what was found.
- `assertEqual()` throws an `ObjectDifferenceError`.

In the report of `assertEqual()`, the expected value comes first: "added" means that the actual value has more.

### ComparisonResult

| Member                          | Meaning                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `equal`                         | Complete and without differences                                                                                 |
| `complete`                      | Everything was compared                                                                                          |
| `truncated`, `truncationReason` | A limit was reached, for example `maxDepth (20) reached at a.b`                                                  |
| `differences`                   | All differences in a fixed order: that of the first object, then added properties                                |
| `summary`                       | `total`, `added`, `removed`, `modified`, `typeChanged`, `reordered`, `other`. The parts always add up to `total` |
| `explain(options?)`             | Text, created when you call it                                                                                   |
| `toMarkdown()`                  | A Markdown table, for example for a pull request comment                                                         |
| `toJSON()`                      | Plain data. `JSON.stringify(result)` always works                                                                |

### Difference

```ts
interface Difference {
  kind: DifferenceKind;
  path: string; // 'users[0].name'
  pathSegments: readonly PropertyKey[]; // ['users', 0, 'name']
  before?: unknown; // only present if there is a first value
  after?: unknown; // only present if there is a second value
  beforeType?: string; // 'number', 'null', 'array', 'Date', 'Money', …
  afterType?: string;
  message: string;
  redacted?: true;
}
```

`before` and `after` are your original values, not copies, unless something in them is redacted.

### explain() options

| Option           | Default                           | Meaning                                                                    |
| ---------------- | --------------------------------- | -------------------------------------------------------------------------- |
| `style`          | `'detailed'`                      | `'detailed'`, `'compact'`, `'summary'`, `'tree'`, `'json'` or `'markdown'` |
| `maxDifferences` | `100`                             | How many to print. The others are counted. Not used by `json`              |
| `hints`          |                                   | Pass `findHints`, see [Hints](#hints)                                      |
| `labels`         | `Previous value`, `Current value` | `{ before: 'Expected', after: 'Received' }`                                |

The tree style for the first example:

```text
(root)
├─ age: Type changed: number → string (30 → "30")
├─ address
│  └─ city: Value changed: "Chennai" → "Bangalore"
├─ active: Property removed (true)
└─ role: Property added ("admin")
```

### Values in JSON

What JSON cannot express becomes an object with `$type`: `{ "$type": "undefined" }`, `{ "$type": "bigint", "value": "10" }`, `{ "$type": "number", "value": "NaN" }`, `{ "$type": "Map", "entries": [] }`, `{ "$type": "circular" }`. Class instances become `{ "$type": "Money", "properties": {} }`. Values are cut after 20 levels or 1000 items, marked with `{ "$type": "truncated" }`.

## Options

| Option                 | Default     | Meaning                                                                             |
| ---------------------- | ----------- | ----------------------------------------------------------------------------------- |
| `arrayMode`            | `'ordered'` | `'ordered'`, `'unordered'` or `'keyed'`, see [Arrays](#arrays)                      |
| `arrayKey`             |             | Property name or function for `keyed`. Setting it selects `keyed`                   |
| `arrayRules`           | `[]`        | Array modes for single paths: `{ path, mode, key? }`. The first match wins          |
| `ignoreOrder`          | `false`     | Do not report moved elements of keyed arrays                                        |
| `ignorePaths`          | `[]`        | [Patterns](#paths-and-patterns) for values to leave out, with everything below them |
| `redactPaths`          | `[]`        | Patterns for values to compare but not to show                                      |
| `numericTolerance`     |             | Largest accepted difference between two numbers                                     |
| `relativeTolerance`    |             | The same relative to the larger number: `0.01` is 1 %. One of the two is enough     |
| `stringOptions`        | all `false` | `ignoreCase`, `trim`, `normalizeUnicode`. For values, not for property names        |
| `ignoreUndefined`      | `false`     | Treat a missing property like `undefined`                                           |
| `comparePrototypes`    | `true`      | Report different classes                                                            |
| `compareDescriptors`   | `false`     | Compare `writable`, `enumerable` and `configurable`                                 |
| `compareReferences`    | `false`     | Report objects with the same content that are not the same object                   |
| `includeNonEnumerable` | `false`     | Include non-enumerable properties                                                   |
| `includeSymbols`       | `true`      | Include symbol keys                                                                 |
| `invokeGetters`        | `false`     | Call own getters and compare their results                                          |
| `comparators`          | `[]`        | [Your own rules](#custom-comparators)                                               |
| `maxDepth`             | `1000`      | How many levels of nested objects to open                                           |
| `maxNodes`             | `1000000`   | How many pairs of values to visit                                                   |
| `maxDifferences`       | `10000`     | Stop after this many differences                                                    |

Limits accept `Infinity`. Invalid options throw a `TypeError`.

### Custom comparators

```ts
import { isEqual } from 'wisen-objectwhy';

class Money {
  #cents: number;
  constructor(cents: number) {
    this.#cents = cents;
  }
  get cents() {
    return this.#cents;
  }
}

const options = {
  comparators: [
    {
      test: (a: unknown, b: unknown) => a instanceof Money && b instanceof Money,
      compare: (a: Money, b: Money) => ({
        equal: a.cents === b.cents,
        message: `Amount changed by ${b.cents - a.cents} cents`,
      }),
    },
    // Only for one path. `test` is optional then.
    { path: 'items[*].weight', compare: (a: number, b: number) => Math.abs(a - b) < 0.5 },
  ],
};

isEqual({ price: new Money(100) }, { price: new Money(100) }, options); // true
```

- They run in the order of the list, before the built-in rules, but not for identical values.
- `compare` returns `true`, `false` or `{ equal, message }`. With `undefined` it passes the decision to the next comparator.
- An exception becomes a `comparison_error` at this path. The rest is still compared.
- For redacted paths, the comparator decides, but its message is not shown.

## Paths and patterns

| Path                  | Points to                                                 |
| --------------------- | --------------------------------------------------------- |
| `user.address.city`   | Nested property                                           |
| `users[0].name`       | Array element                                             |
| `data["with.dots"]`   | Names that are not simple identifiers                     |
| `data[Symbol(token)]` | Symbol key                                                |
| `settings.theme`      | Also the entry `'theme'` of a `Map` called `settings`     |
| `cache[<key 0>]`      | `Map` entry number 0 in that Map, if the key is an object |
| `tags[<value 2>]`     | `Set` value number 2 in that Set                          |

`ignorePaths`, `redactPaths`, `arrayRules` and `comparators` accept:

- **A string.** It must match the whole path from the top. `*` is exactly one step, `**` any number of steps, also none. `users[*].name` and `users.*.name` are the same. Quoted text is literal: `data["*"]`.
- **A regular expression**, tested against the readable path.
- **A function** `(segments, path) => boolean`.

`updatedAt` only matches the top level. Use `**.updatedAt` for every level.

## How values are compared

Nothing is converted: `1`, `'1'`, `1n` and `true` are four different values.

| Type                                                              | Rule                                                                                                                                                       |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primitives                                                        | `Object.is()`: `NaN` equals `NaN`, `0` differs from `-0`. With a tolerance, `0` and `-0` are equal. Infinite values and BigInt are always compared exactly |
| Functions                                                         | The same function                                                                                                                                          |
| Objects                                                           | Own enumerable properties, in any order. Objects without a prototype count as plain objects                                                                |
| Class instances                                                   | The same prototype and equal own properties                                                                                                                |
| Accessor properties                                               | The same getter and setter. They are not called                                                                                                            |
| `Date`                                                            | The same time. Two invalid dates are equal                                                                                                                 |
| `RegExp`                                                          | Source and flags, not `lastIndex`                                                                                                                          |
| `Map`                                                             | Entries by key, in any order. Object keys are matched by content                                                                                           |
| `Set`                                                             | Values by content, in any order                                                                                                                            |
| `Error`                                                           | Class, `message`, `cause` and own properties, not `stack`                                                                                                  |
| Typed arrays, `ArrayBuffer`, `SharedArrayBuffer`, `DataView`      | Type, length and elements or bytes. One difference with the number of changed elements                                                                     |
| `URL`, `URLSearchParams`                                          | Their text                                                                                                                                                 |
| `new Number(1)` and similar                                       | The contained value                                                                                                                                        |
| `Promise`, `WeakMap`, `WeakSet`, `Headers`, `Blob`, generators, … | The same object, because their content is not accessible                                                                                                   |
| Circular references                                               | Pairs of objects are remembered, so every cycle ends                                                                                                       |

`Map`, `Set`, `Date`, `RegExp` and `Error` objects are also compared by properties you added to them. Objects from other realms (iframes, `node:vm`) work like local ones.

### Arrays

- **`ordered`** compares by index. An element inserted at the start changes all indexes after it.
- **`unordered`** finds an equal partner for every element. Duplicates count. Elements without a partner are reported as removed and added, not as changed.
- **`keyed`** pairs elements with the same key and compares them. Moved elements are reported once each, with the smallest possible number of moves. Elements that only shift because others were added or removed are not reported.

In keyed arrays, elements with the same key are paired in their order of appearance. So are elements without a key (no such property, `null`, `undefined` or no object).

A hole in a sparse array is a missing element, not `undefined`. `array_length_changed` only appears when added and removed elements do not explain the new length already.

## Kinds of differences

| `kind`                 | Meaning                                                                               | In the summary     |
| ---------------------- | ------------------------------------------------------------------------------------- | ------------------ |
| `added`, `removed`     | Exists on one side only. Nothing below it is reported                                 | `added`, `removed` |
| `value_changed`        | Same type, different value                                                            | `modified`         |
| `type_changed`         | Different types. Nothing below it is reported                                         | `typeChanged`      |
| `array_order_changed`  | A keyed element moved; `before` and `after` are its indexes                           | `reordered`        |
| `array_length_changed` | Only the number of holes changed                                                      | `other`            |
| `prototype_changed`    | Different classes. The properties are compared as well                                | `other`            |
| `reference_changed`    | Another function, an object that cannot be inspected, or found by `compareReferences` | `other`            |
| `descriptor_changed`   | Getter, setter or property flags changed                                              | `other`            |
| `comparison_error`     | This part could not be compared; `complete` is `false`                                | `other`            |

## Hints

A separate entry point adds likely reasons, so applications that do not need them do not load them:

```ts
import { objectWhy } from 'wisen-objectwhy';
import { findHints } from 'wisen-objectwhy/hints';

const a = { userName: 'Anu', due: new Date('2025-02-01T00:00:00Z'), note: 'ok ' };
const b = { user_name: 'Anu', due: new Date('2025-02-01T05:30:00Z'), note: 'ok' };

console.log(objectWhy(a, b).explain({ style: 'compact', hints: findHints }));
```

```text
userName: Property removed ("Anu") [Possibly renamed to user_name, which has the same value.]
due: Date changed: 2025-02-01 → 2025-02-01T05:30:00.000Z [Exactly 5.5 hours apart; possibly a time-zone problem.]
note: Value changed: "ok " → "ok" [Only spaces at the start or end differ.]
user_name: Property added ("Anu") [Possibly renamed from userName, which had the same value.]
```

It also recognizes numbers and dates that became strings, line endings, whitespace, letter case, Unicode forms, rounding errors, reordered elements, functions with the same source code and two copies of the same class. `findHints(differences)` returns a `Map` from difference to text if you want to use it directly.

## Test matcher

```ts
import { expect } from 'vitest'; // or Jest
import { toEqualWhy } from 'wisen-objectwhy/matchers';

expect.extend({ toEqualWhy });
```

Then use `expect(actual).toEqualWhy(expected, options)`. A failing test prints the report with hints. [examples/vitest.test.ts](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-objectwhy/blob/main/examples/vitest.test.ts) shows the type declaration. Everywhere else, `assertEqual()` works without a test framework.

## Command line

```bash
npx wisen-objectwhy before.json after.json
npx wisen-objectwhy before.json after.json --format markdown --hints
npx wisen-objectwhy before.json after.json --ignore updatedAt --array-key id
curl -s https://example.com/config.json | npx wisen-objectwhy config.json -
```

`--help` lists all options. Exit codes: `0` equal, `1` different, `2` invalid input or incomplete comparison, for example after `--max-differences` was reached.

Integers above 2^53 are compared exactly on runtimes that support it (tested with Node.js 22 and 24). On Node.js 18 and 20, `JSON.parse()` rounds them first.

## Compatibility

The published code is ES2020 and uses no browser or Node.js interfaces; only the command line tool needs Node.js 18.3 or later.

Tested with version 0.1.0: Node.js 18, 20, 22 and 24, Bun 1.5 and Deno 2.9, and as a browser bundle in an environment without Node.js interfaces. It was not run in each browser separately.

## Security

- Getters, `toJSON()` and iterators of your objects are never called, unless you set `invokeGetters`.
- Looking at a `Proxy` runs its traps. This cannot be avoided. Exceptions from traps are reported as `comparison_error`.
- Redacted values do not appear in any report or in `differences`, also not inside added or removed parents. Names below a redacted path are hidden too.
- Redaction works by path. `password` matches only the top level, `**.password` every level. Secrets inside other texts or in names are not found.
- Depth, number of visited values and all output are limited by default.

More in [SECURITY.md](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-objectwhy/blob/main/SECURITY.md).

## Size and speed

Measured with esbuild, minified and gzipped (`npm run size`):

| Import                      |    Size |
| --------------------------- | ------: |
| `isEqual`                   |  9.3 KB |
| `diff`                      |  9.3 KB |
| `objectWhy`                 | 11.8 KB |
| Everything (`import *`)     | 12.2 KB |
| `objectWhy` and `findHints` | 13.0 KB |

Median time per call in microseconds, on Node.js v24.18.0, Intel(R) Core(TM) i7-10870H CPU @ 2.20GHz (`npm run benchmark`):

| Case                                  | isEqual | objectWhy | fast-deep-equal | deep-eql | microdiff | deep-object-diff | jsondiffpatch |
| ------------------------------------- | ------: | --------: | --------------: | -------: | --------: | ---------------: | ------------: |
| Small object, 1 change                |    1.30 |      2.07 |            0.06 |     1.85 |      0.14 |             0.83 |          0.68 |
| Flat object, 1000 keys, equal         |     282 |       281 |             256 |      298 |       195 |              968 |            77 |
| Flat object, 1000 keys, all different |    2.76 |       899 |              95 |      101 |       271 |             1.1k |           420 |
| Nested 500 levels, equal              |     357 |       343 |              46 |      732 |       122 |              369 |           250 |
| 1000 objects in an array, equal       |    1.1k |      1.1k |             144 |     1.5k |       830 |             1.2k |          2.1k |
| Array of 10000 numbers, equal         |    2.5k |      2.5k |              73 |      110 |       805 |             1.9k |        227.3k |
| Circular list, 1000 nodes, equal      |     886 |       829 |           fails |     1.5k |      1.9k |            fails |         fails |
| 1000 objects shuffled, unordered      |    4.5k |      4.3k |               – |        – |         – |                – |             – |
| 1000 objects shuffled, by key         |    1.6k |      1.9k |               – |        – |         – |                – |         58.6k |

"–": the library has no such mode or was not measured with it. "fails": no result within 10 seconds and 256 MB, or a crash.

These numbers show the price of the guarantees above. **If you only need a fast yes or no for plain data, use fast-deep-equal**: it is many times faster on most of these inputs. wisen-objectwhy reads every property through its descriptor, so that no getter runs, and that takes time.

## Other libraries

They answer different questions, and each is a good choice for its own:

| Library                                                              | Made for                                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [fast-deep-equal](https://github.com/epoberezkin/fast-deep-equal)    | The fastest yes or no                                              |
| [deep-eql](https://github.com/chaijs/deep-eql)                       | Equality in Chai                                                   |
| [microdiff](https://github.com/AsyncBanana/microdiff)                | A very small and fast list of changes                              |
| [deep-object-diff](https://github.com/mattphillips/deep-object-diff) | An object with the changed parts                                   |
| [jsondiffpatch](https://github.com/benjamine/jsondiffpatch)          | Deltas that can be applied and reverted, text diffs, visual output |

wisen-objectwhy is made for explanations. It does not create patches.

Which differences does each one notice, with default settings? Also measured by `npm run benchmark`:

| Probe                | wisen-objectwhy | fast-deep-equal | deep-eql | microdiff | deep-object-diff | jsondiffpatch |
| -------------------- | --------------- | --------------- | -------- | --------- | ---------------- | ------------- |
| Map entries          | yes             | no              | yes      | no        | no               | no            |
| Set values           | yes             | no              | yes      | no        | no               | no            |
| Dates                | yes             | yes             | yes      | yes       | yes              | yes           |
| Typed arrays         | yes             | yes             | yes      | yes       | yes              | yes           |
| Symbol keys          | yes             | no              | yes      | no        | no               | no            |
| Missing or undefined | yes             | yes             | yes      | yes       | yes              | no            |
| 0 and -0             | yes             | no              | yes      | yes       | no               | no            |
| Error messages       | yes             | yes             | yes      | no        | no               | no            |

A "no" is often a decision, not an error. For example, jsondiffpatch treats a property that is `undefined` like a missing one.

## Known limitations

- **Private fields (`#name`) are invisible** to every library. Two instances of your own class that differ only in private fields look equal. Add a comparator for such classes.
- `unordered` arrays are fast for primitives and for objects that differ in their direct properties. Together with tolerances, string options, ignore rules, comparators, `ignoreUndefined` or `invokeGetters`, large shuffled arrays may need quadratic time and reach `maxNodes`. `keyed` is always fast.
- `unordered` with a tolerance takes the first partner that fits. In rare cases another pairing would have matched more elements.
- With `ordered`, one inserted element changes all later ones. Use `keyed` or `unordered` for lists.
- Extra properties on typed arrays and buffers are not compared.
- Within unordered arrays and Sets, `compareReferences` has no effect.
- Matching nested unordered arrays or Sets stops at 100 levels; the result is then incomplete.

## Contributing

See [CONTRIBUTING.md](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-objectwhy/blob/main/CONTRIBUTING.md).

## Who uses it

Wisen IT Solutions uses wisen-objectwhy in its <a href="https://www.javascripttrainingcourses.com/javascript-training/" title="Javascript Online Training">Javascript Online Training</a>, where participants use it to see why two objects that look the same are not equal: types, references, prototypes and missing properties. Its source code, from property descriptors to cycles and Proxies, is a worked example in our <a href="https://www.javascripttrainingcourses.com/javascript-course/" title="Javascript Online Course">Javascript Online Course</a>. More courses are on the <a href="https://www.javascripttrainingcourses.com/" title="JavaScript Training Courses by Wisen IT Solutions">Wisen IT Solutions home page</a>.

## Support

For bug reports or feature requests, open an issue on [GitHub](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-objectwhy/issues). Report security issues privately to [info@wisenitsolutions.com](mailto:info@wisenitsolutions.com). Please include the version and a small example, without personal data.

## Authors and license

Kannan Wisen (Kannan Subash) and Gym Prathap, [Wisen IT Solutions](https://www.javascripttrainingcourses.com/ 'Wisen IT Solutions'), Chennai, India.

Released under the MIT License. See the `LICENSE` file.
