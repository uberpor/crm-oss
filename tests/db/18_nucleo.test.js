// Los lugares donde cada CRM pone lo suyo: preguntas del cierre, tablas propias y el esquema «propio». Con un CRM inventado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { baseNueva, ID, v, q, admin, hoyLocal, sumarDias } from './ayuda.js';

const HOY = hoyLocal();
const DATOS = { conversaciones_nuevas: 20, calendarios_enviados: 6, agendas_logradas: 2, objecion_mas_escuchada: 'Precio', idea_mas_agendas: 'Responder antes' };
const guardar = (db, quien, datos, dia = HOY, setter = null) => v(db, quien, 'select fn_guardar_cierre($1::date, $2::text::jsonb, $3)', [dia, JSON.stringify(datos), setter]);
const cierre = async (db, dia = HOY) => (await admin(db, 'select * from reportes_dia where fecha = $1', [dia]))[0];
const exportar = async (db) => (await admin(db, 'select interno.exportar() as r'))[0].r;

/** Lo que haría la migración de un cliente: una pregunta con su columna y una tabla que entra al respaldo. */
const LO_PROPIO = `
  alter table public.reportes_dia add column audios integer check (audios between 0 and 500);
  insert into interno.preguntas_cierre (campo, etiqueta, corta, tipo, orden, maximo, puede_faltar, en_embudo) values ('audios', 'Audios enviados', 'Audios', 'numero', 15, 500, true, true);
  create table public.lo_propio (id bigint generated always as identity primary key, contacto_id uuid references public.contactos(id), dato text not null);
  alter table public.lo_propio enable row level security;
  revoke all on public.lo_propio from anon, authenticated;
  insert into interno.tablas_propias (tabla, de) values ('lo_propio', 'prueba');
  select interno.rehacer_vistas();`;

test('cierre del día: guarda, corrige sin duplicar y respeta quién puede', async () => {
  const db = await baseNueva();
  assert.deepEqual((await v(db, ID.closer, 'select fn_preguntas_cierre()')).map((p) => p.campo), Object.keys(DATOS));
  await assert.rejects(v(db, ID.extrano, 'select fn_preguntas_cierre()'), /No tienes acceso/);
  const id = await guardar(db, ID.setter, DATOS);
  assert.equal(await guardar(db, ID.setter, { ...DATOS, agendas_logradas: 3 }), id);
  const r = await cierre(db);
  assert.deepEqual([r.conversaciones_nuevas, r.agendas_logradas, r.objecion_mas_escuchada], [20, 3, 'Precio']);
  await guardar(db, ID.director, DATOS, sumarDias(HOY, -1), ID.setter);
  await assert.rejects(guardar(db, ID.closer, DATOS, sumarDias(HOY, -2)), /el closer solo lo consulta/);
  await assert.rejects(guardar(db, ID.entrega, DATOS), /permiso/);
  await assert.rejects(guardar(db, ID.setter, DATOS, HOY, ID.director), /tu propio cierre/);
  await assert.rejects(guardar(db, ID.setter, DATOS, sumarDias(HOY, 1)), /todavía no pasa/);
  await assert.rejects(guardar(db, ID.setter, DATOS, sumarDias(HOY, -61)), /60 días/);
});

test('cierre del día: vacío no es cero, y no entra nada que no se pregunte', async () => {
  const db = await baseNueva();
  const mal = (cambio, re) => assert.rejects(guardar(db, ID.setter, { ...DATOS, ...cambio }), re);
  await mal({ conversaciones_nuevas: null }, /Falta «Conversaciones nuevas» \(si fue 0, pon 0\)/);
  await mal({ calendarios_enviados: '' }, /Falta «Calendarios enviados»/);
  await mal({ objecion_mas_escuchada: '  ' }, /Falta «¿Qué objeción escuchaste más\?»/);
  await mal({ calendarios_enviados: -1 }, /de 0 para arriba/);
  await mal({ calendarios_enviados: 10001 }, /es mayor que 10\.000/);
  await mal({ calendarios_enviados: 1.5 }, /número entero/);
  await mal({ agendas_logradas: 7 }, /no pueden ser más/);
  await mal({ objecion_mas_escuchada: 'x'.repeat(201) }, /hasta 200/);
  await mal({ guardado_por: ID.dueno }, /no pregunta: guardado_por/);
  await mal({ 'x) values (1); drop table ventas; --': 1 }, /no pregunta/);
  await assert.rejects(guardar(db, ID.setter, [1]), /Faltan los datos/);
  assert.equal(await cierre(db), undefined);
  await guardar(db, ID.setter, { ...DATOS, conversaciones_nuevas: 0, calendarios_enviados: 0, agendas_logradas: 0 });
  assert.equal((await cierre(db)).conversaciones_nuevas, 0);
});

test('una pregunta propia: se guarda, se suma en el embudo y sale en el aviso, sin tocar el núcleo', async () => {
  const db = await baseNueva();
  await guardar(db, ID.setter, DATOS, sumarDias(HOY, -1)); // de antes de la pregunta nueva
  await db.exec(LO_PROPIO);
  const id = await guardar(db, ID.setter, { ...DATOS, audios: 12 });
  assert.equal((await q(db, ID.closer, 'select audios from v_reportes_dia where id = $1', [id]))[0].audios, 12, 'la vista trae la columna nueva');
  await guardar(db, ID.setter, { ...DATOS, audios: null, agendas_logradas: 1 }, sumarDias(HOY, -1));
  assert.equal((await cierre(db, sumarDias(HOY, -1))).audios, null, 'un cierre viejo se corrige sin inventar el dato');
  await assert.rejects(guardar(db, ID.setter, { ...DATOS, audios: 501 }), /mayor que 500/);
  const e = await v(db, ID.dueno, 'select fn_embudo($1::date, $2::date)', [sumarDias(HOY, -1), HOY]);
  assert.deepEqual([e.audios, e.calendarios_enviados, e.conversaciones], [12, 12, 40]);
  const { eod } = (await admin(db, 'select interno.eod_para_discord($1, $2) as r', [id, ID.setter]))[0].r;
  assert.deepEqual(eod.respuestas.map((x) => [x.campo, x.valor]), [['conversaciones_nuevas', 20], ['audios', 12], ['calendarios_enviados', 6], ['agendas_logradas', 2], ['objecion_mas_escuchada', 'Precio'], ['idea_mas_agendas', 'Responder antes']]);
  assert.equal(eod.calendarios_enviados, 6, 'la función publicada antes también lo entiende');
});

test('una pregunta que se deja de hacer: lo cargado sigue ahí, aunque se corrija ese día', async () => {
  const db = await baseNueva();
  await guardar(db, ID.setter, DATOS);
  await admin(db, `update interno.preguntas_cierre set activa = false where campo in ('objecion_mas_escuchada', 'calendarios_enviados')`);
  const { objecion_mas_escuchada: _o, calendarios_enviados: _c, ...quedan } = DATOS;
  await assert.rejects(guardar(db, ID.setter, DATOS), /no pregunta/);
  await guardar(db, ID.setter, { ...quedan, conversaciones_nuevas: 30 });
  const r = await cierre(db);
  assert.deepEqual([r.conversaciones_nuevas, r.objecion_mas_escuchada, r.calendarios_enviados], [30, 'Precio', 6]);
  assert.equal((await v(db, ID.dueno, 'select fn_embudo()')).calendarios_enviados, 6);
});

test('respaldo: lo propio entra, y uno de antes de tenerlo se puede restaurar', async () => {
  const db = await baseNueva();
  const c = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Ana')`);
  await guardar(db, ID.setter, DATOS);
  const viejo = await exportar(db);
  await db.exec(LO_PROPIO);
  await admin(db, `insert into lo_propio (contacto_id, dato) values ($1, 'uno'), ($1, 'dos')`, [c]);
  const nuevo = await exportar(db);
  assert.equal(nuevo.conteo.lo_propio, 2);

  const vacia = async (extra) => {
    const x = await baseNueva({ usuarios: false });
    if (extra) await x.exec(extra);
    for (const p of viejo.tablas.perfiles) await x.query('insert into auth.users (id, email) values ($1, $2)', [p.id, p.email]);
    return x;
  };
  const restaurar = async (x, r) => (await admin(x, 'select interno.restaurar($1::jsonb) as r', [JSON.stringify(r)]))[0].r;
  // El nuevo en un CRM igual: vuelve todo y el contador sigue desde donde iba
  const igual = await vacia(LO_PROPIO);
  assert.deepEqual(await restaurar(igual, nuevo), nuevo.conteo);
  assert.equal((await admin(igual, `insert into lo_propio (dato) values ('tres') returning id::int`))[0].id, 3);
  // El viejo en un CRM que ya tiene lo propio: la tabla nueva queda vacía y la columna en SIN DATO
  const actualizada = await vacia(LO_PROPIO);
  assert.deepEqual(await restaurar(actualizada, viejo), viejo.conteo);
  assert.equal((await cierre(actualizada)).audios, null);
  // El nuevo en un CRM sin lo propio: perdería datos, así que no entra
  await assert.rejects(restaurar(await vacia(), nuevo), /no tiene: lo_propio/);
  const { lo_propio: _t, ...tablas } = nuevo.tablas;
  await assert.rejects(restaurar(await vacia(), { ...nuevo, tablas }), /ya no tiene: audios/);
});

test('las reglas propias cambian solo lo suyo', async () => {
  const db = await baseNueva();
  const c = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Ana')`);
  await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb)`, [c, JSON.stringify([{ monto: 1000, vence_el: HOY, pagado: true }])]);
  const comision = async () => { const [x] = await q(db, ID.director, 'select cobrado, comision from fn_comision()'); return [Number(x.cobrado), Number(x.comision)]; };
  assert.deepEqual(await comision(), [1000, 200]);
  await db.exec(`create or replace function propio.monto_comisionable(p_venta_id uuid, p_monto numeric) returns numeric language sql stable set search_path = public, pg_temp as 'select p_monto / 2'`);
  assert.deepEqual(await comision(), [500, 100]);
  await db.exec(`create or replace function propio.embudo(p_desde date, p_hasta date) returns jsonb language sql stable set search_path = public, pg_temp as $$ select '{"cierres": 99, "mio": 7}'::jsonb $$`);
  const e = await v(db, ID.dueno, 'select fn_embudo()');
  assert.deepEqual([e.cierres, e.mio], [1, 7], 'lo propio agrega, pero no cambia un número del núcleo');
});

test('lo propio no abre puertas: nadie con sesión llega a «propio» ni a «interno»', async () => {
  const db = await baseNueva();
  for (const sql of [`select propio.embudo('2026-01-01', '2026-01-31')`, 'select * from interno.preguntas_cierre', 'select * from interno.tablas_propias', 'select interno.rehacer_vistas()']) {
    await assert.rejects(q(db, ID.dueno, sql), /permission denied/, sql);
  }
  const abiertas = await admin(db, `select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname in ('propio', 'interno') and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')))
       or (n.nspname = 'public' and p.proname in ('fn_preguntas_cierre', 'fn_guardar_cierre', 'fn_embudo', 'fn_comision') and has_function_privilege('anon', p.oid, 'execute'))`);
  assert.deepEqual(abiertas, []);
  const vista = (await admin(db, `select has_table_privilege('anon', 'public.v_ventas', 'select') as a, has_table_privilege('authenticated', 'public.v_ventas', 'select, insert') as b,
    has_table_privilege('authenticated', 'public.v_reportes_dia', 'delete') as c`))[0];
  assert.deepEqual([vista.a, vista.c], [false, false]);
});

test('la web anterior sigue guardando su cierre mientras se publica la nueva', async (t) => {
  const db = await baseNueva();
  const vieja = (await admin(db, "select to_regprocedure('public.fn_guardar_eod(date, integer, integer, text, text, uuid, integer)') is not null as hay"))[0].hay;
  if (!vieja) return t.skip('este CRM tenía otra versión: la prueba ensayar-paso.mjs');
  await v(db, ID.setter, `select fn_guardar_eod($1::date, 6, 2, 'Precio', 'Más audios', null, 15)`, [HOY]);
  await assert.rejects(v(db, ID.setter, `select fn_guardar_eod($1::date, 6, 2, 'Precio', 'Más audios', null, null)`, [sumarDias(HOY, -1)]), /Faltan las conversaciones nuevas/);
  assert.deepEqual([(await cierre(db)).calendarios_enviados, (await v(db, ID.dueno, 'select fn_embudo($1::date, $1::date)', [HOY])).conversaciones_nuevas], [6, 15]);
});

test('un CRM que ya tenía tablas suyas las conserva en el respaldo, primero la que las otras nombran', async () => {
  const aqui = dirname(fileURLToPath(import.meta.url)), carpeta = join(aqui, '../../supabase/migrations');
  const db = new PGlite();
  await db.exec(readFileSync(join(aqui, 'shim-supabase.sql'), 'utf8'));
  for (const f of readdirSync(carpeta).filter((x) => x.endsWith('.sql')).sort()) {
    const ultima = /_nucleo_usa_ganchos\.sql$/.test(f);
    if (ultima) await db.exec('create table public.a_hija (id int primary key, madre int); create table public.z_madre (id int primary key); alter table public.a_hija add foreign key (madre) references public.z_madre (id);');
    await db.exec(readFileSync(join(carpeta, f), 'utf8'));
    if (ultima) break;
  }
  const nombres = (await db.query('select unnest(interno.tablas_respaldo()) as t')).rows.map((r) => r.t);
  assert.ok(nombres.includes('a_hija') && nombres.indexOf('z_madre') < nombres.indexOf('a_hija'), nombres.join());
  assert.equal(new Set(nombres).size, nombres.length);
});
