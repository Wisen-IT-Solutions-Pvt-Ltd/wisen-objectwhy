import { preview } from './describe.js';
import { formatKey, Noun } from './paths.js';
import { REDACTED } from './redact.js';
import type {
  ComparisonResult,
  Difference,
  DifferenceKind,
  DifferenceSummary,
  ExplainOptions,
} from './types.js';

interface StyleOptions {
  readonly maxDifferences: number;
  readonly labels: { readonly before: string; readonly after: string };
  readonly hints: ReadonlyMap<Difference, string>;
}

type Style = (result: ComparisonResult, options: StyleOptions) => string;

const NAMES: Record<DifferenceKind, string> = {
  added: 'Added',
  removed: 'Removed',
  value_changed: 'Modified',
  type_changed: 'Type changed',
  array_length_changed: 'Length changed',
  array_order_changed: 'Reordered',
  prototype_changed: 'Prototype changed',
  reference_changed: 'Reference changed',
  descriptor_changed: 'Descriptor changed',
  comparison_error: 'Not compared',
};

/** Kinds whose message does not contain the values. */
const NEEDS_VALUES = /^(added|removed|type_changed)$/;

const pathName = (difference: Difference): string => difference.path || '(root)';

const valueText = (difference: Difference, side: 'before' | 'after'): string =>
  difference.redacted ? REDACTED : preview(difference[side]);

function headline(result: ComparisonResult): string {
  if (result.equal) return 'Objects are equal.';
  const { summary } = result;
  const errors = result.differences.filter((d) => d.kind === 'comparison_error').length;
  return summary.total > errors ? 'Objects are different.' : 'Equality could not be established.';
}

function incomplete(result: ComparisonResult): string[] {
  if (result.complete) return [];
  const reason = result.truncationReason ?? 'a value could not be compared';
  return [`Incomplete comparison: ${reason}. There may be more differences.`];
}

const omitted = (result: ComparisonResult, shown: number): string[] =>
  result.differences.length > shown
    ? [`… and ${result.differences.length - shown} more differences`]
    : [];

function summaryLines(summary: DifferenceSummary): string[] {
  return [
    'Summary:',
    `  Added: ${summary.added}`,
    `  Removed: ${summary.removed}`,
    `  Modified: ${summary.modified}`,
    `  Type changed: ${summary.typeChanged}`,
    ...(summary.reordered ? [`  Reordered: ${summary.reordered}`] : []),
    ...(summary.other ? [`  Other: ${summary.other}`] : []),
    `  Total differences: ${summary.total}`,
  ];
}

const detailed: Style = (result, { maxDifferences, hints, labels }) => {
  if (result.equal) return headline(result);
  const blocks = result.differences.slice(0, maxDifferences).map((difference, i) => {
    const lines = [`${i + 1}. ${pathName(difference)}`, `   ${difference.message}`];
    if (NEEDS_VALUES.test(difference.kind)) {
      if ('before' in difference)
        lines.push(`   ${labels.before}: ${valueText(difference, 'before')}`);
      if ('after' in difference)
        lines.push(`   ${labels.after}: ${valueText(difference, 'after')}`);
    }
    const hint = hints.get(difference);
    if (hint) lines.push(`   Hint: ${hint}`);
    return lines.join('\n');
  });
  return [
    headline(result),
    ...blocks,
    ...omitted(result, maxDifferences),
    ...incomplete(result),
    summaryLines(result.summary).join('\n'),
  ].join('\n\n');
};

function oneLine(difference: Difference, hints: StyleOptions['hints']): string {
  const values = (['before', 'after'] as const)
    .filter((side) => side in difference)
    .map((side) => valueText(difference, side));
  const suffix = NEEDS_VALUES.test(difference.kind) ? ` (${values.join(' → ')})` : '';
  const text = suffix ? difference.message.replace(/\.$/, '') + suffix : difference.message;
  const hint = hints.get(difference);
  return hint ? `${text} [${hint}]` : text;
}

const compact: Style = (result, { maxDifferences, hints }) =>
  result.equal
    ? headline(result)
    : [
        ...(result.differences.length ? [] : [headline(result)]),
        ...result.differences
          .slice(0, maxDifferences)
          .map((difference) => `${pathName(difference)}: ${oneLine(difference, hints)}`),
        ...omitted(result, maxDifferences),
        ...incomplete(result),
      ].join('\n');

const summary: Style = (result) =>
  result.equal
    ? headline(result)
    : [headline(result), ...incomplete(result), ...summaryLines(result.summary)].join('\n');

interface TreeNode {
  readonly label: string;
  readonly notes: string[];
  readonly children: Map<PropertyKey, TreeNode>;
}

const tree: Style = (result, { maxDifferences, hints }) => {
  if (result.equal) return headline(result);
  const root: TreeNode = { label: '(root)', notes: [], children: new Map() };
  for (const difference of result.differences.slice(0, maxDifferences)) {
    let node = root;
    for (const key of difference.pathSegments) {
      let child = node.children.get(key);
      if (!child) {
        const raw = typeof key === 'string' && /^<(key|value) \d+>$/.test(key);
        const label = formatKey(key, raw ? Noun.SetValue : Noun.Property, true);
        child = { label, notes: [], children: new Map() };
        node.children.set(key, child);
      }
      node = child;
    }
    node.notes.push(oneLine(difference, hints));
  }
  const lines: string[] = [];
  // A stack instead of recursion, because paths can be very deep.
  const open: { node: TreeNode; own: string; below: string }[] = [
    { node: root, own: '', below: '' },
  ];
  for (let entry = open.pop(); entry; entry = open.pop()) {
    const { node, own, below } = entry;
    const [first, ...others] = node.notes;
    lines.push(own + node.label + (first ? `: ${first}` : ''));
    const children = [...node.children.values()];
    for (const note of others) lines.push(`${below}${children.length ? '│' : ' '}  ${note}`);
    children.forEach((_, i) => {
      const last = i === 0;
      open.push({
        node: children[children.length - 1 - i]!,
        own: `${below}${last ? '└─' : '├─'} `,
        below: `${below}${last ? '  ' : '│ '} `,
      });
    });
  }
  return [...lines, ...omitted(result, maxDifferences), ...incomplete(result)].join('\n');
};

/** A code span that ends where it should, also inside a table. */
function code(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = longest ? ' ' : '';
  return `${fence}${pad}${text.replace(/\|/g, '\\|')}${pad}${fence}`;
}

/** Text outside code spans: no HTML, links or table cells from compared data. */
const escapeMarkdown = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/[\\`*_[\]|~]/g, '\\$&')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const markdown: Style = (result, { maxDifferences, hints, labels }) => {
  if (result.equal) return `**${headline(result)}**`;
  const { summary: counts } = result;
  const cell = (difference: Difference, side: 'before' | 'after') =>
    side in difference ? code(valueText(difference, side)) : '';
  const rows = result.differences.slice(0, maxDifferences).map((difference) => {
    const hint = hints.get(difference);
    // The values of these kinds are in their own columns.
    const text = /^(added|removed|type_changed|value_changed)$/.test(difference.kind)
      ? difference.message.replace(/(: .* → .*|\.)$/s, '')
      : difference.message;
    return `| ${code(pathName(difference))} | ${NAMES[difference.kind]} | ${cell(difference, 'before')} | ${cell(difference, 'after')} | ${escapeMarkdown(hint ? `${text.replace(/\.$/, '')}. ${hint}` : text)} |`;
  });
  const table = rows.length
    ? [
        [
          `| Path | Change | ${escapeMarkdown(labels.before)} | ${escapeMarkdown(labels.after)} | Details |`,
          '|---|---|---|---|---|',
          ...rows,
        ].join('\n'),
      ]
    : [];
  const totals = [
    `${counts.added} added`,
    `${counts.removed} removed`,
    `${counts.modified} modified`,
    `${counts.typeChanged} type changed`,
    ...(counts.reordered ? [`${counts.reordered} reordered`] : []),
    ...(counts.other ? [`${counts.other} other`] : []),
  ];
  return [
    `**${headline(result)}**`,
    ...table,
    ...omitted(result, maxDifferences),
    ...incomplete(result).map(escapeMarkdown),
    `**Total: ${counts.total}** (${totals.join(', ')})`,
  ].join('\n\n');
};

const json: Style = (result, { hints }) => {
  const data = result.toJSON();
  const differences = data.differences.map((difference, i) => {
    const hint = hints.get(result.differences[i]!);
    return hint ? { ...difference, hint } : difference;
  });
  return JSON.stringify({ ...data, differences }, null, 2);
};

const STYLES = { detailed, compact, summary, tree, json, markdown };

export function format(result: ComparisonResult, options: ExplainOptions = {}): string {
  const style = options.style ?? 'detailed';
  if (!Object.keys(STYLES).includes(style)) {
    throw new TypeError(`Unknown style. Use one of: ${Object.keys(STYLES).join(', ')}.`);
  }
  return STYLES[style](result, {
    maxDifferences: options.maxDifferences ?? 100,
    hints: options.hints?.(result.differences) ?? new Map(),
    labels: options.labels ?? { before: 'Previous value', after: 'Current value' },
  });
}
