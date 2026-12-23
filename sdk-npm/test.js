import test from 'node:test';
import assert from 'node:assert/strict';
import Monitor, { init, capture, breadcrumb, setUser } from './index.js';

test('importa fora do navegador sem quebrar e expõe a API', () => {
  for (const f of [init, capture, breadcrumb, setUser, Monitor.init]) assert.equal(typeof f, 'function');
});
