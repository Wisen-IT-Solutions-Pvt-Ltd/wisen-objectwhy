import { quote } from './describe.js';
import type { PathMatcher } from './types.js';

/** What a path step points to. */
export const enum Noun {
  Root,
  Property,
  Element,
  Entry,
  /** A Map entry whose key is not a string, number or symbol. */
  ObjectKeyEntry,
  SetValue,
}

/** Paths are linked lists, so that no array is copied for every visited value. */
export interface Path {
  readonly parent: Path | null;
  readonly key: PropertyKey;
  readonly noun: Noun;
}

export const ROOT: Path = { parent: null, key: '', noun: Noun.Root };

export function segmentsOf(path: Path): PropertyKey[] {
  const segments: PropertyKey[] = [];
  for (let p = path; p.parent; p = p.parent) segments.push(p.key);
  return segments.reverse();
}

export function formatKey(key: PropertyKey, noun: Noun, first: boolean): string {
  if (typeof key === 'number' || noun >= Noun.ObjectKeyEntry) return `[${String(key)}]`;
  if (typeof key === 'symbol') return `[${quote(String(key)).slice(1, -1)}]`;
  if (/^[A-Za-z_$][\w$]*$/.test(key)) return first ? key : `.${key}`;
  return `[${quote(key)}]`;
}

export function formatPath(path: Path): string {
  const parts: string[] = [];
  for (let p = path; p.parent; p = p.parent) {
    parts.push(formatKey(p.key, p.noun, p.parent.parent === null));
  }
  return parts.reverse().join('');
}

const ANY = 0;
const DEEP = 1;
type Token = typeof ANY | typeof DEEP | string;

const invalid = (pattern: string, reason: string) =>
  new TypeError(`Invalid path pattern ${quote(pattern)}: ${reason}.`);

/** `users[*].name` → tokens. Quoted text in brackets is always literal. */
function parsePattern(pattern: string): Token[] {
  const tokens: Token[] = [];
  const word = (text: string) => tokens.push(text === '*' ? ANY : text === '**' ? DEEP : text);
  // One step: ["quoted"] or ['quoted'], [Symbol(x)] or [anything], or .name
  const step =
    /\[(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(Symbol\([^\]]*\)|[^\]"'][^\]]*))\]|(\.?)([^.[\]]+)/y;
  while (step.lastIndex < pattern.length) {
    const start = step.lastIndex;
    const match = step.exec(pattern);
    if (!match) throw invalid(pattern, `unexpected text at position ${start}`);
    const [, double, single, raw, dot, name] = match;
    if (double !== undefined || single !== undefined) {
      try {
        tokens.push(
          JSON.parse(
            `"${double ?? single!.replace(/\\'/g, "'").replace(/(^|[^\\])"/g, '$1\\"')}"`,
          ) as string,
        );
      } catch {
        throw invalid(pattern, 'a quoted key has an invalid escape');
      }
    } else if (raw !== undefined) {
      word(raw);
    } else {
      if ((start === 0) === (dot === '.'))
        throw invalid(pattern, `unexpected text at position ${start}`);
      word(name!);
    }
  }
  if (!tokens.length) throw invalid(pattern, 'it is empty');
  return tokens;
}

const fits = (token: Token, key: PropertyKey): boolean => token === ANY || token === String(key);

/** Glob matching with one level of backtracking, so it stays fast for any pattern. */
function matchTokens(tokens: readonly Token[], keys: readonly PropertyKey[]): boolean {
  let t = 0;
  let k = 0;
  let lastDeep = -1;
  let resume = 0;
  while (k < keys.length) {
    if (tokens[t] === DEEP) {
      lastDeep = t++;
      resume = k;
    } else if (t < tokens.length && fits(tokens[t]!, keys[k]!)) {
      t++;
      k++;
    } else if (lastDeep >= 0) {
      t = lastDeep + 1;
      k = ++resume;
    } else {
      return false;
    }
  }
  while (tokens[t] === DEEP) t++;
  return t === tokens.length;
}

export type Matcher = (path: Path) => boolean;

export function compileMatcher(matcher: PathMatcher): Matcher {
  if (typeof matcher === 'function') {
    return (path) => Boolean(matcher(segmentsOf(path), formatPath(path)));
  }
  if (matcher instanceof RegExp) {
    // Without g and y, test() does not depend on earlier calls.
    const regex = new RegExp(matcher.source, matcher.flags.replace(/[gy]/g, ''));
    return (path) => regex.test(formatPath(path));
  }
  if (typeof matcher !== 'string') {
    throw new TypeError('A path matcher must be a string, a RegExp or a function.');
  }
  const tokens = parsePattern(matcher);
  const last = tokens[tokens.length - 1]!;
  return (path) =>
    path.parent !== null &&
    (last === DEEP || fits(last, path.key)) &&
    matchTokens(tokens, segmentsOf(path));
}

/** Undefined when there is nothing to match, so callers can skip building paths. */
export function compileMatchers(matchers: readonly PathMatcher[] = []): Matcher | undefined {
  if (!matchers.length) return undefined;
  const compiled = matchers.map(compileMatcher);
  return (path) => compiled.some((matches) => matches(path));
}
