// Tests the built files as a user gets them: ESM, CommonJS, a browser bundle and the CLI.
// Uses only features of the oldest supported Node.js version.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

// By package name, so that the "exports" of package.json are tested as well.
const esm = await import('wisen-objectwhy');
const cjs = createRequire(import.meta.url)('wisen-objectwhy');
const API =
  'IncompleteComparisonError ObjectDifferenceError assertEqual createComparator diff explain isEqual objectWhy';
for (const api of [esm, cjs]) {
  assert.equal(Object.keys(api).sort().join(' '), API);
  assert.equal(api.isEqual({ a: [1n] }, { a: [1n] }), true);
  assert.equal(api.explain({ a: 1 }, { a: '1' }, { style: 'compact' }).startsWith('a: Type'), true);
  assert.throws(() => api.assertEqual(1, 2), api.ObjectDifferenceError);
}
assert.equal(typeof (await import('wisen-objectwhy/hints')).findHints, 'function');
assert.equal((await import('wisen-objectwhy/matchers')).toEqualWhy(1, 1).pass, true);
console.log('ESM and CommonJS: ok');

// A context without any Node.js or browser globals, only the language itself.
const { build } = await import('esbuild').catch(() => ({}));
if (build) {
  const bundle = await build({
    entryPoints: ['dist/index.js'],
    bundle: true,
    format: 'iife',
    globalName: 'lib',
    platform: 'browser',
    write: false,
    logLevel: 'error',
  });
  const text = runInNewContext(
    `${bundle.outputFiles[0].text}; lib.explain({ a: new Date(0) }, { a: new Date(1) })`,
  );
  assert.match(text, /Date changed/);
  console.log('Browser bundle: ok');
}

const folder = mkdtempSync(join(tmpdir(), 'objectwhy-'));
try {
  const file = (name, content) => {
    writeFileSync(join(folder, name), content);
    return join(folder, name);
  };
  const cli = (args, input) => {
    const child = spawnSync(process.execPath, ['dist/cli.js', ...args], {
      encoding: 'utf8',
      input,
    });
    return { code: child.status, out: child.stdout, err: child.stderr };
  };
  const a = file('a.json', '\uFEFF{"id":1,"password":"x1","list":[{"id":1},{"id":2}],"n":1}');
  const b = file('b.json', '{"id":1,"password":"x2","list":[{"id":2},{"id":1}],"n":"1"}');
  const broken = file('broken.json', '{');

  assert.deepEqual(cli([a, a]), { code: 0, out: 'Objects are equal.\n', err: '' });
  const result = cli([a, b, '--redact', 'password', '--array-key', 'id', '--hints']);
  assert.equal(result.code, 1);
  assert.match(result.out, /Hint: Both print as 1/);
  assert.match(result.out, /Reordered: 1/);
  assert.doesNotMatch(result.out, /x1/);
  const ignore = ['--ignore', 'password', '--ignore', 'n', '--array-mode', 'unordered'];
  assert.equal(cli([a, b, ...ignore]).code, 0);
  assert.equal(cli([a, b, '--ignore-order', '--array-key', 'id', '--ignore', 'n']).code, 1);
  assert.equal(JSON.parse(cli([a, b, '--format', 'json']).out).equal, false);
  assert.match(cli([a, b, '--format', 'markdown']).out, /\| Path \|/);
  assert.deepEqual(cli([a, b, '--quiet']), { code: 1, out: '', err: '' });
  assert.equal(cli([a, '-'], readFileSync(b, 'utf8')).code, 1);
  assert.equal(cli([a, b, '--max-differences', '1']).code, 2);
  assert.equal(cli(['--help']).code, 0);
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(cli(['--version']).out.trim(), version);
  const invalid = [
    [],
    [a],
    [a, broken],
    [a, join(folder, 'missing.json')],
    ['-', '-'],
    [a, b, '--format', 'x'],
    [a, b, '--unknown'],
    [a, b, '--tolerance', 'x'],
    [a, b, '--max-depth', '0'],
  ];
  for (const args of invalid) {
    const { code, err } = cli(args);
    assert.equal(code, 2, args.join(' '));
    assert.match(err, /^wisen-objectwhy: /);
  }

  // 2^53 + 1 and 2^53 are the same number after JSON.parse().
  const [large, rounded] = [
    file('l.json', '[9007199254740993]'),
    file('r.json', '[9007199254740992]'),
  ];
  let exact = false;
  JSON.parse('1', (_key, _value, context) => (exact = Boolean(context)));
  assert.equal(cli([large, rounded]).code, exact ? 1 : 0);
  assert.equal(cli([large, file('five.json', '[5]')]).code, 1);
  console.log(`CLI: ok (large integers ${exact ? 'exact' : 'rounded by this runtime'})`);
} finally {
  rmSync(folder, { recursive: true });
}
