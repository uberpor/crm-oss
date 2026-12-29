import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, q, v, admin } from './ayuda.js';

let db;
before(async () => { db = await baseNueva(); });

test('roles: la directora cambia roles, pero no toca a los dueños; siempre queda uno', async () => {
  await v(db, ID.director, `select fn_cambiar_rol($1, 'director')`, [ID.entrega]);
  assert.equal((await admin(db, 'select rol from perfiles where id = $1', [ID.entrega]))[0].rol, 'director');
  await v(db, ID.director, `select fn_cambiar_rol($1, 'entrega')`, [ID.entrega]);
  await assert.rejects(v(db, ID.director, `select fn_cambiar_rol($1, 'director')`, [ID.dueno]), /Solo un dueño/);
  await assert.rejects(v(db, ID.director, `select fn_activar_usuario($1, false)`, [ID.dueno]), /Solo un dueño/);
  await assert.rejects(v(db, ID.director, `select fn_cambiar_rol($1, 'dueno')`, [ID.entrega]), /Solo un dueño/);
  // El dueño sí puede nombrar a otro, y el otro puede cambiarlo a él… pero nunca quedan cero
  await v(db, ID.dueno, `select fn_cambiar_rol($1, 'dueno')`, [ID.entrega]);
  await v(db, ID.entrega, `select fn_cambiar_rol($1, 'director')`, [ID.dueno]);
  await assert.rejects(v(db, ID.dueno, `select fn_activar_usuario($1, false)`, [ID.entrega]), /Solo un dueño/);
  await v(db, ID.entrega, `select fn_cambiar_rol($1, 'dueno')`, [ID.dueno]);
  await v(db, ID.dueno, `select fn_cambiar_rol($1, 'entrega')`, [ID.entrega]);
  await assert.rejects(v(db, ID.director, `select fn_activar_usuario($1, false)`, [ID.director]), /a ti mismo/);
});

test('usuario desactivado: pierde todo acceso al instante', async () => {
  await v(db, ID.dueno, `select fn_activar_usuario($1, false)`, [ID.entrega]);
  assert.equal((await q(db, ID.entrega, 'select * from contactos')).length, 0);
  await assert.rejects(v(db, ID.entrega, 'select fn_plata()'), /No tienes acceso/);
  await v(db, ID.dueno, `select fn_activar_usuario($1, true)`, [ID.entrega]);
  await v(db, ID.entrega, 'select fn_plata()');
});

test('ajustes: solo admin cambia la marca', async () => {
  await assert.rejects(v(db, ID.entrega, `select fn_guardar_ajustes('X')`), /Solo un administrador/);
  await assert.rejects(v(db, ID.director, `select fn_guardar_ajustes('  ')`), /Falta/);
  await v(db, ID.director, `select fn_guardar_ajustes('Marca Nueva')`);
  assert.equal((await q(db, ID.entrega, 'select nombre_marca from ajustes'))[0].nombre_marca, 'Marca Nueva');
  await assert.rejects(q(db, ID.director, `update ajustes set nombre_marca = 'x'`), /permission denied/);
});

test('reglas de comisión: el historial queda y cada cambio se audita', async () => {
  await v(db, ID.dueno, `select fn_guardar_regla_comision($1, 15, true, '2030-01-01')`, [ID.director]);
  const reglas = await q(db, ID.entrega, 'select pct, vigente_desde from reglas_comision order by vigente_desde');
  assert.equal(reglas.length, 2);
  const aud = await admin(db, `select autor_id from auditoria where tabla = 'reglas_comision' and accion = 'insert' order by id desc limit 1`);
  assert.equal(aud[0].autor_id, ID.dueno);
  await assert.rejects(q(db, ID.director, `update reglas_comision set pct = 50`), /permission denied/);
});
