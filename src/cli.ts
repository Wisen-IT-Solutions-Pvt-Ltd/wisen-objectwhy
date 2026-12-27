import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { findHints } from './hints.js';
import { type ExplainStyle, objectWhy, type ObjectWhyOptions } from './index.js';

declare const __VERSION__: string;

const HELP = `Usage: wisen-objectwhy <before.json> <after.json> [options]

Explains the differences between two JSON files. Use - to read one of them from stdin.

Options:
  --format <style>         detailed (default), compact, summary, tree, json or markdown
  --hints                  print likely reasons
  --ignore <path>          leave out a path, for example "users[*].lastLogin" (repeatable)
  --redact <path>          hide the values at a path (repeatable)
  --array-mode <mode>      ordered (default), unordered or keyed
  --array-key <name>       match array elements by this property
  --ignore-order           do not report moved elements of keyed arrays
  --tolerance <number>     accepted difference between numbers
  --max-differences <n>    stop after n differences
  --max-depth <n>          open at most n levels
  --max-nodes <n>          visit at most n pairs of values
  --quiet                  print nothing, only set the exit code
  --help, --version

Exit codes: 0 equal, 1 different, 2 invalid input or incomplete comparison
`;

/**
 * JSON.parse() rounds integers above 2^53, so different ids could look equal. Runtimes that
 * pass the source text (Node.js 21 and later) let us keep such integers exact.
 */
const exactIntegers = (_key: string, value: unknown, context?: { source?: string }): unknown =>
  typeof value === 'number' &&
  !Number.isSafeInteger(value) &&
  context?.source &&
  /^-?\d+$/.test(context.source)
    ? BigInt(context.source)
    : value;

function readJson(file: string): unknown {
  let text: string;
  try {
    text = readFileSync(file === '-' ? 0 : file, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read ${file}: ${(error as Error).message}`, { cause: error });
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''), exactIntegers) as unknown;
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`, { cause: error });
  }
}

const numberOption = (name: string, value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  if (value.trim() === '' || Number.isNaN(Number(value))) {
    throw new Error(`--${name} needs a number.`);
  }
  return Number(value);
};

function main(): number {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      format: { type: 'string', default: 'detailed' },
      hints: { type: 'boolean', default: false },
      ignore: { type: 'string', multiple: true, default: [] },
      redact: { type: 'string', multiple: true, default: [] },
      'array-mode': { type: 'string' },
      'array-key': { type: 'string' },
      'ignore-order': { type: 'boolean', default: false },
      tolerance: { type: 'string' },
      'max-differences': { type: 'string' },
      'max-depth': { type: 'string' },
      'max-nodes': { type: 'string' },
      quiet: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${__VERSION__}\n`);
    return 0;
  }
  const [before, after] = positionals;
  if (before === undefined || after === undefined || positionals.length > 2) {
    throw new Error('Two JSON files are needed. See --help.');
  }
  if (before === '-' && after === '-') throw new Error('Only one file can come from stdin.');

  const arrayMode = values['array-mode'] as ObjectWhyOptions['arrayMode'];
  const arrayKey = values['array-key'];
  const options: ObjectWhyOptions = {
    ignorePaths: values.ignore,
    redactPaths: values.redact,
    ...(arrayMode !== undefined && { arrayMode }),
    ...(arrayKey !== undefined && { arrayKey }),
    ignoreOrder: values['ignore-order'],
    numericTolerance: numberOption('tolerance', values.tolerance),
    maxDifferences: numberOption('max-differences', values['max-differences']),
    maxDepth: numberOption('max-depth', values['max-depth']),
    maxNodes: numberOption('max-nodes', values['max-nodes']),
    comparators: [
      {
        // A large integer is a bigint here only because of `exactIntegers`.
        test: (a, b) => /number,bigint|bigint,number/.test(`${typeof a},${typeof b}`),
        compare: (a, b) => a == b,
      },
    ],
  };
  const result = objectWhy(readJson(before), readJson(after), options);
  const text = result.explain({
    style: values.format as ExplainStyle,
    ...(values.hints && { hints: findHints }),
    maxDifferences: options.maxDifferences ?? 100,
  });
  if (!values.quiet) process.stdout.write(`${text}\n`);
  if (!result.complete) return 2;
  return result.equal ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  process.stderr.write(`wisen-objectwhy: ${(error as Error).message}\n`);
  process.exitCode = 2;
}
