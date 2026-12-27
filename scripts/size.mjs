// Measures what an application pays: bundled, minified and gzipped with esbuild.
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

// The goal is 10 KB (10240 B). `isEqual` and `diff` meet it; the reports of `objectWhy` do not
// fit. The other limits only stop the bundle from growing unnoticed.
const cases = {
  isEqual: [10_240, `import { isEqual } from './dist/index.js'; console.log(isEqual);`],
  diff: [10_240, `import { diff } from './dist/index.js'; console.log(diff);`],
  objectWhy: [12_800, `import { objectWhy } from './dist/index.js'; console.log(objectWhy);`],
  'everything (import *)': [12_800, `import * as all from './dist/index.js'; console.log(all);`],
  'objectWhy + findHints': [
    14_000,
    `import { objectWhy } from './dist/index.js'; import { findHints } from './dist/hints.js'; console.log(objectWhy, findHints);`,
  ],
};

let failed = false;
for (const [name, [limit, contents]] of Object.entries(cases)) {
  const result = await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2020',
    platform: 'browser', // Fails if the library needs a Node.js module.
    write: false,
    logLevel: 'error',
  });
  const code = result.outputFiles[0].contents;
  const gzip = gzipSync(code, { level: 9 }).length;
  if (gzip > limit) failed = true;
  console.log(`${name.padEnd(24)} ${code.length} B minified, ${gzip} B gzip (limit ${limit})`);
}
if (failed) {
  console.error('The bundle is too large.');
  process.exitCode = 1;
}
