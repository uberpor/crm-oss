// El embudo de setting: las 8 fases de la OSS contra su estándar, y cuánta gente hace falta para cobrar una cifra.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TASAS_SETTING } from '../../scripts/aplicar-cliente.mjs';
import { embudoIdeal, embudoReal, esFase, FASES, leerMonto, leerPct } from '../../web/src/setting.ts';

const con = (...n) => Object.fromEntries(FASES.map(([campo], i) => [campo, n[i] ?? null]));
const supuestos = { cash: 10000, ticket: 1000, show_up: 0.8, tasa_cierre: 0.25 };

test('setting: las 8 fases en orden, con el estándar de la OSS entre una y otra', () => {
  assert.deepEqual(FASES.map(([, t]) => t), ['Apertura', 'Segmentación', 'Discovery', 'Cuali', 'Compromiso', 'Offer', 'Calendario', 'Agenda']);
  assert.deepEqual(TASAS_SETTING, [0.5, 0.84, 0.75, 0.67, 0.8, 0.3, 0.9]);
  assert.deepEqual(embudoReal(con(), TASAS_SETTING).map((f) => f.objetivo), [null, ...TASAS_SETTING]);
  assert.ok(esFase('oss_1_apertura_fria') && !esFase('conversaciones_nuevas') && !esFase('conversaciones_abiertas'));
});

test('setting real: cada fase se compara con la anterior, y dice a cuántos puntos quedó del estándar', () => {
  const f = embudoReal(con(200, 90, 81, 60, 40, 34, 12, 11), TASAS_SETTING);
  assert.deepEqual(f.map((x) => x.valor), [200, 90, 81, 60, 40, 34, 12, 11]);
  assert.deepEqual(f.slice(0, 3).map((x) => x.tasa), [null, 0.45, 0.9]);
  assert.deepEqual(f.slice(0, 3).map((x) => x.pts), [null, -5, 6]);
  assert.equal(f[6].pts, 5.3, '12 de 34 es 35,3 %: 5,3 puntos sobre el 30 %');
});

test('setting real: sin dato no es cero, no se divide por cero, y una fase con más gente que la anterior no da un porcentaje falso', () => {
  assert.ok(embudoReal(con(), TASAS_SETTING).every((f) => f.valor === null && f.tasa === null && f.pts === null && !f.alReves));
  const cero = embudoReal(con(0, 0, 0, 0, 0, 0, 0, 0), TASAS_SETTING);
  assert.ok(cero.every((f) => f.valor === 0 && f.tasa === null && f.pts === null));
  const [, segunda, tercera] = embudoReal(con(10, 14, 7, 5, 4, 3, 2, 1), TASAS_SETTING);
  assert.deepEqual([segunda.alReves, segunda.tasa, segunda.pts], [true, null, null]);
  assert.deepEqual([tercera.alReves, tercera.tasa], [false, 0.5]);
});

test('setting ideal: desde el cash hacia atrás, siempre hacia arriba porque no hay media persona', () => {
  const i = embudoIdeal(supuestos, TASAS_SETTING);
  assert.deepEqual([i.cierres, i.asistencias], [10, 40]);
  assert.deepEqual(i.fases, [1112, 556, 467, 350, 234, 187, 56, 50]);
  // Con esa gente y esas tasas se llega a la cifra: ninguna fase queda corta
  for (const [k, t] of TASAS_SETTING.entries()) assert.ok(i.fases[k] * t >= i.fases[k + 1] - 1e-6, FASES[k][1]);
  assert.equal(embudoIdeal({ ...supuestos, cash: 10001 }, TASAS_SETTING).cierres, 11);
  assert.equal(embudoIdeal({ ...supuestos, cash: 300, ticket: 100, show_up: 1, tasa_cierre: 0.3 }, TASAS_SETTING).asistencias, 10, 'un redondeo de la computadora no suma una persona');
});

test('setting ideal: si falta un supuesto no inventa números', () => {
  for (const k of Object.keys(supuestos)) assert.equal(embudoIdeal({ ...supuestos, [k]: null }, TASAS_SETTING), null, k);
});

test('la cifra de cash se entiende como la escribe una persona, y lo dudoso no se adivina', () => {
  for (const t of ['10000', '10.000', '10,000', '10 000', '10k', '10 mil', '€10.000', 'US$ 10,000.00', '10.000,00 €', '10000 USD']) assert.equal(leerMonto(t), 10000, t);
  assert.equal(leerMonto('1.5k'), 1500);
  assert.equal(leerMonto('1.250.000'), 1250000);
  assert.equal(leerMonto('997,50'), 997.5);
  for (const t of ['', 'diez mil', '0', '-500', '10m', '10.0000', '1.00.000', '5000 a 8000']) assert.equal(leerMonto(t), null, t);
});

test('los porcentajes van de 1 a 100: 0,8 no pasa por 80 % ni por 0,8 %', () => {
  assert.deepEqual(['80', '80 %', '33,5', '100'].map(leerPct), [0.8, 0.8, 0.335, 1]);
  assert.deepEqual(['', '0', '0,8', '101', 'ochenta', '-5'].map(leerPct), [null, null, null, null, null, null]);
});
