import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filas } from '../../scripts/supabase.mjs';

test('db query: las filas llegan como lista (CLI 3.4 en Windows) o dentro de «rows»', () => {
  assert.deepEqual(filas([{ existe: true }]), [{ existe: true }]);
  assert.deepEqual(filas({ rows: [{ existe: false }] }), [{ existe: false }]);
  assert.deepEqual(filas([]), []);
  assert.throws(() => filas({ error: 'x' }), /no devolvió filas/);
  assert.throws(() => filas(null), /no devolvió filas/);
});
