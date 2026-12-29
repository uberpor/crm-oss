// Una regla en 0 % no ocupa lugar en Hoy ni en Caja, salvo que en ese período haya tenido comisión. Los cálculos no cambian.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admin, baseNueva, hoyLocal, ID, q, v } from './ayuda.js';
import { comisionesVisibles } from '../../web/src/formato.ts';

const HOY = hoyLocal();
const regla = (db, sobre, pct, desde) => admin(db, `insert into reglas_comision (beneficiario_id, sobre, pct, descuenta_reembolsos, vigente_desde) values ($1, $2, $3, true, $4)`, [ID.director, sobre, pct, desde]);
const filas = async (db) => (await q(db, ID.dueno, 'select * from fn_comision($1::date, $1::date)', [HOY]));
const venta = async (db) => {
  const c = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Lead')`);
  return v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb, $3::date, null, $4, $5)`,
    [c, JSON.stringify([{ monto: 1000, vence_el: HOY, pagado: true, pagado_el: HOY }]), HOY, ID.closer, ID.director]);
};

test('dos reglas de la misma persona, una en 0 %: se muestra solo la otra, y la base sigue devolviendo las dos', async () => {
  const db = await baseNueva();
  await admin(db, 'delete from reglas_comision');
  await regla(db, 'todo', 0, '2020-01-01'); await regla(db, 'setter', 5, '2020-01-01');
  await venta(db);
  const todas = await filas(db);
  assert.deepEqual(todas.map((c) => c.sobre).sort(), ['setter', 'todo']);
  assert.deepEqual(comisionesVisibles(todas).map((c) => [c.sobre, Number(c.comision)]), [['setter', 50]]);
});

test('una regla con % se muestra aunque todavía no haya cobros', async () => {
  const db = await baseNueva();
  await admin(db, 'delete from reglas_comision');
  await regla(db, 'setter', 5, '2020-01-01');
  assert.equal(comisionesVisibles(await filas(db)).length, 1);
});

test('hoy en 0 %, pero en el período hubo comisión con otro %: sigue saliendo, también si un reembolso la dejó en cero', () => {
  const fila = (x) => ({ pct_vigente: 0, comision_cobros: 0, comision_descontada: 0, ...x });
  assert.equal(comisionesVisibles([fila({ comision_cobros: 100 })]).length, 1);
  assert.equal(comisionesVisibles([fila({ comision_descontada: 100 })]).length, 1);
  assert.equal(comisionesVisibles([fila({ comision_cobros: 100, comision_descontada: 100 })]).length, 1);
  assert.equal(comisionesVisibles([fila({}), fila({ pct_vigente: null })]).length, 0);
  assert.equal(comisionesVisibles([fila({ pct_vigente: '0.00', comision_cobros: '0.00', comision_descontada: '0' })]).length, 0, 'la base puede mandar texto');
});
