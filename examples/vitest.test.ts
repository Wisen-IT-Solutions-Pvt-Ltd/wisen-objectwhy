// Vitest matcher with types. The declaration is for Vitest 5; other versions and Jest declare
// their matcher interface with other type parameters.
import { expect, test } from 'vitest';
import type { ObjectWhyOptions } from 'wisen-objectwhy';
import { toEqualWhy } from 'wisen-objectwhy/matchers';

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    toEqualWhy(expected: unknown, options?: ObjectWhyOptions): R;
  }
}

expect.extend({ toEqualWhy });

test('order total', () => {
  const order = { total: 0.1 + 0.2, createdAt: Date.now() };
  expect(order).toEqualWhy(
    { total: 0.3, createdAt: 0 },
    { numericTolerance: 1e-9, ignorePaths: ['createdAt'] },
  );
});
