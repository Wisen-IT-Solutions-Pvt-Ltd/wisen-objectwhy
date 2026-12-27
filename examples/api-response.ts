// Compares two API responses: lists by id, request data left out, secrets hidden.
import { objectWhy } from 'wisen-objectwhy';
import { findHints } from 'wisen-objectwhy/hints';

const yesterday = {
  requestId: 'a1',
  users: [
    { id: 1, name: 'Anu', token: 't-1', joined: new Date('2025-01-01T00:00:00Z') },
    { id: 2, name: 'Bala', token: 't-2', joined: new Date('2025-02-01T00:00:00Z') },
  ],
  tags: ['new', 'beta'],
};
const today = {
  requestId: 'b7',
  users: [
    { id: 2, name: 'Bala ', token: 't-9', joined: new Date('2025-02-01T05:30:00Z') },
    { id: 1, name: 'Anu', token: 't-1', joined: '2025-01-01T00:00:00.000Z' },
  ],
  tags: ['beta', 'new'],
};

const result = objectWhy(yesterday, today, {
  ignorePaths: ['requestId'],
  redactPaths: ['**.token'],
  arrayRules: [
    { path: 'users', mode: 'keyed', key: 'id' },
    { path: 'tags', mode: 'unordered' },
  ],
});
console.log(result.explain({ hints: findHints }));
