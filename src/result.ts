import type { Outcome } from './compare.js';
import { format } from './format.js';
import { serializeResult } from './serialize.js';
import type {
  ComparisonResult,
  Difference,
  DifferenceSummary,
  ExplainOptions,
  SerializableComparisonResult,
} from './types.js';

function summarize(differences: readonly Difference[]): DifferenceSummary {
  const count = (kind: Difference['kind']) => differences.filter((d) => d.kind === kind).length;
  const total = differences.length;
  const added = count('added');
  const removed = count('removed');
  const modified = count('value_changed');
  const typeChanged = count('type_changed');
  const reordered = count('array_order_changed');
  const other = total - added - removed - modified - typeChanged - reordered;
  return { total, added, removed, modified, typeChanged, reordered, other };
}

export class Result implements ComparisonResult {
  readonly equal: boolean;
  readonly complete: boolean;
  readonly truncated: boolean;
  readonly truncationReason?: string;
  readonly summary: DifferenceSummary;
  readonly differences: readonly Difference[];

  constructor({ differences, different, failed, limits }: Outcome) {
    this.truncated = limits !== undefined;
    this.complete = !this.truncated && !failed;
    this.equal = this.complete && !different;
    if (limits !== undefined) this.truncationReason = limits;
    this.summary = summarize(differences);
    this.differences = differences;
  }

  explain(options?: ExplainOptions): string {
    return format(this, options);
  }

  toJSON(): SerializableComparisonResult {
    return serializeResult(this);
  }

  toMarkdown(): string {
    return format(this, { style: 'markdown' });
  }
}
