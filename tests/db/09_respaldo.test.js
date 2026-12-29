// El plan gratis no hace respaldos: aquí se prueba el camino completo (exportar → base vacía → restaurar).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, q, v, admin, hoyLocal, sumarDias } from './ayuda.js';

const HOY = hoyLocal();

async function conDatos() {
  const db = await baseNueva();
  const c = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Ana', p_instagram => 'ana')`);
  const l1 = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]);
  await v(db, ID.dueno, `select fn_reagendar_llamada($1, now() + interval '2 days')`, [l1]);
  await v(db, ID.dueno, `select fn_calificar_contacto($1, 500, true, null, 8)`, [c]);
  await v(db, ID.dueno, `select fn_guardar_dia($1::date, 5, 4, 3, 'nota con ''comillas'' y ñ')`, [HOY]);
  const cs = JSON.stringify([{ monto: 400, vence_el: HOY, pagado: true }, { monto: 600, vence_el: sumarDias(HOY, 30) }]);
  const venta = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb)`, [c, cs]);
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 100, 'Parcial')`, [venta]);
  await q(db, ID.entrega, `insert into seguimientos (contacto_id, nota) values ($1, 'Llamar')`, [c]);
  await admin(db, `select interno.calendly_evento('invitee.canceled', '{"uri":"x"}'::jsonb)`);
  return db;
}
const exportar = async (db) => (await admin(db, 'select interno.exportar() as r'))[0].r;
const restaurar = (db, r) => admin(db, 'select interno.restaurar($1::jsonb) as r', [JSON.stringify(r)]);
const crearUsuarios = async (db, respaldo) => {
  for (const p of respaldo.tablas.perfiles) await db.query('insert into auth.users (id, email) values ($1, $2)', [p.id, p.email]);
};

test('el respaldo incluye TODAS las tablas (menos las excluidas a propósito)', async () => {
  const db = await baseNueva();
  const tablas = (await admin(db, `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'`)).map((t) => t.relname);
  const incluidas = (await admin(db, 'select unnest(interno.tablas_respaldo()) as t')).map((t) => t.t);
  assert.deepEqual([...incluidas, 'permisos_rol', 'claves_conector'].sort(), tablas.sort(),
    'si agregaste una tabla, súmala a interno.tablas_respaldo()');
});

test('ida y vuelta: lo restaurado es idéntico y el CRM sigue funcionando', async () => {
  const original = await conDatos();
  const respaldo = await exportar(original);
  assert.equal(respaldo.conteo.llamadas, 2);
  assert.ok(!JSON.stringify(respaldo).includes('"hash"'), 'el respaldo no lleva claves del conector');

  const nueva = await baseNueva({ usuarios: false });
  await crearUsuarios(nueva, respaldo);
  const [{ r: conteo }] = await restaurar(nueva, respaldo);
  assert.deepEqual(conteo, respaldo.conteo);
  const copia = await exportar(nueva);
  const orden = (filas) => filas.map((f) => JSON.stringify(f)).sort();
  for (const [t, filas] of Object.entries(respaldo.tablas)) assert.deepEqual(orden(copia.tablas[t]), orden(filas), `tabla ${t}`);

  // Sigue viva: mismos números, y se puede cobrar (con su historial y línea de tiempo)
  assert.deepEqual(await v(nueva, ID.dueno, 'select fn_plata()'), await v(original, ID.dueno, 'select fn_plata()'));
  const [pendiente] = await admin(nueva, `select id from cobros where estado = 'pendiente'`);
  const antes = (await admin(nueva, 'select count(*)::int as n from auditoria'))[0].n;
  await v(nueva, ID.dueno, 'select fn_registrar_pago($1)', [pendiente.id]);
  assert.ok((await admin(nueva, 'select count(*)::int as n from auditoria'))[0].n > antes, 'los disparadores quedaron encendidos');
});

test('no pisa datos, no acepta archivos incompletos y pide los usuarios primero', async () => {
  const respaldo = await exportar(await conDatos());
  await assert.rejects(restaurar(await conDatos(), respaldo), /base vacía/);
  const vacia = await baseNueva({ usuarios: false });
  await assert.rejects(restaurar(vacia, respaldo), /Primero hay que crear estos usuarios.*dueno@ejemplo.com/);
  await assert.rejects(restaurar(vacia, { hola: 1 }), /no es un respaldo/);
  const { ventas: _fuera, ...resto } = respaldo.tablas;
  await assert.rejects(restaurar(vacia, { ...respaldo, tablas: resto }), /falta la tabla ventas/);
  assert.equal((await admin(vacia, 'select count(*)::int as n from contactos'))[0].n, 0);
  await assert.rejects(v(await baseNueva(), ID.dueno, 'select interno.exportar()'), /permission denied/);
});

test('el respaldo corre con el usuario de solo lectura de Supabase (el de `db query --read-only`)', async () => {
  const db = await conDatos();
  const r = await db.transaction(async (tx) => {
    await tx.exec('set transaction read only; set local role supabase_read_only_user');
    return (await tx.query('select interno.exportar() as r')).rows[0].r;
  });
  assert.ok(r.conteo.contactos >= 1, 'el respaldo trae los contactos');
  // y no puede llamar a otras funciones de «interno»
  await assert.rejects(db.transaction(async (tx) => {
    await tx.exec('set local role supabase_read_only_user');
    await tx.query(`select interno.restaurar('{}'::jsonb)`);
  }), /permission denied/);
});
