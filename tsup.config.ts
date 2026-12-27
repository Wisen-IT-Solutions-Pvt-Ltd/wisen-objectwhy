import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

const shared = { target: 'es2020', minifySyntax: true, treeshake: true } as const;

export default defineConfig([
  {
    ...shared,
    entry: { index: 'src/index.ts', hints: 'src/hints.ts', matchers: 'src/matchers.ts' },
    format: ['esm', 'cjs'],
    platform: 'neutral',
    dts: true,
    splitting: true, // Also for CommonJS, so that both entry points share one copy.
    clean: true,
  },
  {
    ...shared,
    entry: { cli: 'src/cli.ts' },
    format: ['esm'],
    platform: 'node',
    // The CLI uses the published library file instead of a second copy.
    external: ['./index.js', './hints.js'],
    banner: { js: '#!/usr/bin/env node' },
    define: { __VERSION__: JSON.stringify(version) },
  },
]);
