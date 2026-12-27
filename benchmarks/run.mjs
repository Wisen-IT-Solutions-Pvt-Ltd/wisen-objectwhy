// Measures this library and others on the same data: npm run build && npm run benchmark
// The other libraries answer different questions (see the README), so read the numbers with care.
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import deepEql from 'deep-eql';
import { detailedDiff } from 'deep-object-diff';
import fastDeepEqual from 'fast-deep-equal';
import { create } from 'jsondiffpatch';
import microdiff from 'microdiff';
import { isEqual, objectWhy } from '../dist/index.js';

const range = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const user = (i, extra = {}) => ({ id: i, name: `User ${i}`, active: i % 2 === 0, ...extra });
const flat = (n, add) => Object.fromEntries(range(n, (i) => [`key${i}`, i + add]));
const nested = (depth, end) => range(depth, (i) => i).reduce((child, i) => ({ i, child }), end);
const circular = (n) => {
  const nodes = range(n, (i) => ({ i }));
  nodes.forEach((node, i) => (node.next = nodes[(i + 1) % n]));
  return nodes[0];
};
const shuffled = (list) =>
  list
    .map((x, i) => [(i * 7919) % list.length, x])
    .sort((a, b) => a[0] - b[0])
    .map((x) => x[1]);
const users = (n, extra) => range(n, (i) => user(i, extra));

const patcher = create({ omitRemovedValues: false });
const keyedPatcher = create({ objectHash: (value) => value.id });
const others = {
  'fast-deep-equal': fastDeepEqual,
  'deep-eql': deepEql,
  microdiff: (a, b) => microdiff(a, b),
  'deep-object-diff': detailedDiff,
  jsondiffpatch: (a, b) => patcher.diff(a, b),
};
const own = (options) => ({
  isEqual: (a, b) => isEqual(a, b, options),
  objectWhy: (a, b) => objectWhy(a, b, options),
});

const cases = [
  ['Small object, 1 change', user(1), user(1, { active: true }), own(), others],
  ['Flat object, 1000 keys, equal', flat(1000, 0), flat(1000, 0), own(), others],
  ['Flat object, 1000 keys, all different', flat(1000, 0), flat(1000, 1), own(), others],
  ['Nested 500 levels, equal', nested(500, 1), nested(500, 1), own(), others],
  ['1000 objects in an array, equal', users(1000), users(1000), own(), others],
  [
    'Array of 10000 numbers, equal',
    range(10_000, (i) => i),
    range(10_000, (i) => i),
    own(),
    others,
  ],
  ['Circular list, 1000 nodes, equal', circular(1000), circular(1000), own(), others],
  [
    '1000 objects shuffled, unordered',
    users(1000),
    shuffled(users(1000)),
    own({ arrayMode: 'unordered' }),
    {},
  ],
  [
    '1000 objects shuffled, by key',
    users(1000),
    shuffled(users(1000)),
    own({ arrayKey: 'id' }),
    { jsondiffpatch: (a, b) => keyedPatcher.diff(a, b) },
  ],
];

// Some libraries never finish on circular data. Each one tries it in a process of its own first,
// with little memory and 10 seconds of time.
if (process.argv[2] === '--circular') {
  others[process.argv[3]](circular(1000), circular(1000));
  process.exit(0);
}
const survivors = await Promise.all(
  Object.keys(others).map(
    (name) =>
      new Promise((resolve) => {
        const args = [
          '--max-old-space-size=256',
          fileURLToPath(import.meta.url),
          '--circular',
          name,
        ];
        spawn(process.execPath, args, { stdio: 'ignore', timeout: 10_000 }).on('close', (code) =>
          resolve(code === 0 ? name : undefined),
        );
      }),
  ),
);

/** Median time per call in microseconds over 9 samples of about 25 ms. */
function measure(run) {
  const time = (count) => {
    const start = performance.now();
    for (let i = 0; i < count; i++) run();
    return performance.now() - start;
  };
  let count = 1;
  let elapsed = time(1);
  while (elapsed < 25) {
    count *= 2;
    elapsed = time(count);
  }
  const samples = range(9, () => (time(count) / count) * 1000).sort((a, b) => a - b);
  return samples[4];
}

const format = (us) =>
  us < 10 ? us.toFixed(2) : us < 1000 ? us.toFixed(0) : `${(us / 1000).toFixed(1)}k`;
const columns = ['isEqual', 'objectWhy', ...Object.keys(others)];
console.log(
  `Node.js ${process.version}, ${cpus()[0].model.trim()}; median microseconds per call\n`,
);
console.log(`| Case | ${columns.join(' | ')} |\n|---|${columns.map(() => '---:|').join('')}`);
for (const [name, a, b, ownRuns, otherRuns] of cases) {
  const runs = { ...ownRuns, ...otherRuns };
  const cells = columns.map((column) => {
    if (!runs[column]) return '–';
    if (name.startsWith('Circular') && column in others && !survivors.includes(column))
      return 'fails';
    globalThis.gc?.();
    try {
      return format(measure(() => runs[column](a, b)));
    } catch (error) {
      return error instanceof RangeError ? 'stack overflow' : 'error';
    }
  });
  console.log(`| ${name} | ${cells.join(' | ')} |`);
}

// What each library notices. `true` means that it reports a difference.
const hasDifference = (value) =>
  value === false ||
  (Array.isArray(value)
    ? value.length > 0
    : value &&
      value !== true &&
      JSON.stringify(value) !== '{"added":{},"deleted":{},"updated":{}}');
const probes = {
  'Map entries': [new Map([['a', 1]]), new Map([['a', 2]])],
  'Set values': [new Set([1]), new Set([2])],
  Dates: [new Date(0), new Date(1)],
  'Typed arrays': [new Uint8Array([1]), new Uint8Array([2])],
  'Symbol keys': [{ [Symbol.for('a')]: 1 }, { [Symbol.for('a')]: 2 }],
  'Missing or undefined': [{ a: undefined }, {}],
  '0 and -0': [0, -0],
  'Error messages': [new Error('a'), new Error('b')],
};
console.log(
  `\nDetects a difference in\n\n| Probe | ${columns.join(' | ')} |\n|---|${columns.map(() => '---|').join('')}`,
);
for (const [name, [x, y]] of Object.entries(probes)) {
  const cells = columns.map((column) => {
    const run = { ...own(), ...others }[column];
    try {
      const value = run({ x }, { x: y });
      const found = column === 'objectWhy' ? !value.equal : hasDifference(value);
      return found ? 'yes' : 'no';
    } catch {
      return 'error';
    }
  });
  console.log(`| ${name} | ${cells.join(' | ')} |`);
}
