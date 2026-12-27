// Finds objects that a reducer created again although nothing in them changed. In React and
// similar libraries, these cause unnecessary renders.
import { objectWhy } from 'wisen-objectwhy';

const before = { user: { name: 'Anu' }, cart: { items: [1, 2] }, theme: 'dark' };
const after = { user: { ...before.user }, cart: before.cart, theme: 'light' };

console.log(objectWhy(before, after, { compareReferences: true }).explain({ style: 'compact' }));
