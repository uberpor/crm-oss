import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, ZONA, q, v, admin, hoyLocal, sumarDias, guardarEod } from './ayuda.js';

let db;
before(async () => { db = await baseNueva(); });
const HOY = hoyLocal();

test('cierre del día: guarda y corrige el mismo día sin duplicar', async () => {
  const id1 = await v(db, ID.dueno, `select fn_guardar_dia($1::date, 20, 15, 4, 'Buen día')`, [HOY]);
  const id2 = await v(db, ID.dueno, `select fn_guardar_dia($1::date, 22, 15, 5)`, [HOY]);
  assert.equal(id1, id2);
  const filas = await admin(db, 'select * from reportes_dia where fecha = $1', [HOY]);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].conversaciones_nuevas, 22);
  assert.equal(filas[0].calendarios_enviados, 5);
  assert.equal(filas[0].nota, null);
  assert.equal(filas[0].setter_id, ID.dueno);
});

test('cierre del día: validaciones y permisos', async () => {
  await assert.rejects(v(db, ID.dueno, `select fn_guardar_dia($1::date, 1, 1, 1)`, [sumarDias(HOY, 1)]), /todavía no pasa/);
  await assert.rejects(v(db, ID.dueno, `select fn_guardar_dia($1::date, 1, 1, 1)`, [sumarDias(HOY, -61)]), /60 días/);
  await assert.rejects(v(db, ID.dueno, `select fn_guardar_dia($1::date, -1, 1, 1)`, [HOY]), /de 0 para arriba/);
  await assert.rejects(v(db, ID.dueno, `select fn_guardar_dia($1::date, null, 1, 1)`, [HOY]), /de 0 para arriba/);
  await assert.rejects(v(db, ID.entrega, `select fn_guardar_dia($1::date, 1, 1, 1)`, [HOY]), /No tienes permiso/);
  await assert.rejects(q(db, ID.dueno, `insert into reportes_dia (fecha, setter_id) values (current_date, $1)`, [ID.dueno]),
    /permission denied/);
  // la directora puede cargar el día de otra persona
  await v(db, ID.director, `select fn_guardar_dia($1::date, 5, 2, 1, null, $2)`, [sumarDias(HOY, -1), ID.dueno]);
});

test('embudo: agendas, show-rate y cierres del periodo', async () => {
  const base = await baseNueva();
  await v(base, ID.dueno, `select fn_guardar_dia($1::date, 30, 10, 6)`, [HOY]);
  const mk = async (nombre, minutos) => {
    const c = await v(base, ID.dueno, `select fn_crear_contacto(p_nombre => $1)`, [nombre]);
    const l = await v(base, ID.dueno,
      `select fn_agendar_llamada($1, now() + make_interval(mins => $2), p_agendada_el => now() - interval '30 minutes')`, [c, minutos]);
    return { c, l };
  };
  // Para que todas caigan "hoy" en la zona del negocio usamos horas muy cercanas a ahora
  const a = await mk('A', -12);
  const b = await mk('B', -9);
  const cc = await mk('C', -6);
  await mk('D', -3);
  await v(base, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'venta', true)`, [a.l]);
  await v(base, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'seguimiento', false)`, [b.l]);
  await v(base, ID.dueno, `select fn_resultado_llamada($1, 'no_show')`, [cc.l]);
  await v(base, ID.dueno, `select fn_crear_venta($1, 'Programa', 1500, p_llamada_id => $2)`, [a.c, a.l]);
  // d queda sin resultado
  const e = await v(base, ID.entrega, `select fn_embudo($1::date, $1::date)`, [HOY]);
  const desfase = new Date(Date.now() - 31 * 60e3).toLocaleDateString('en-CA', { timeZone: ZONA }) !== HOY;
  if (desfase) return; // a medianoche las horas caen en dos días; no se puede afirmar nada
  assert.equal(e.conversaciones_nuevas, 30);
  assert.equal(e.follow_ups, 10);
  assert.equal(e.calendarios_enviados, 6);
  assert.equal(e.agendas, 4);
  assert.equal(e.llamadas_programadas, 4);
  assert.equal(e.asistencias, 2);
  assert.equal(e.no_show, 1);
  assert.equal(e.sin_resultado, 1);
  assert.equal(e.calificadas, 1);
  assert.equal(e.cierres, 1);
  assert.equal(Number(e.show_rate), 0.6667);
  assert.equal(Number(e.cierre_sobre_asistencias), 0.5);
  const hoy = await v(base, ID.entrega, 'select fn_vence_hoy()');
  assert.equal(hoy.llamadas_hoy.length, 4);
  assert.equal(hoy.cuotas_hoy.length, 1, 'la venta de pago único vence hoy');
  assert.ok(Array.isArray(hoy.llamadas_sin_resultado));
});

test('embudo vacío: los porcentajes quedan vacíos (SIN DATO), no en cero', async () => {
  const base = await baseNueva();
  const e = await v(base, ID.dueno, `select fn_embudo('2026-01-01'::date, '2026-01-31'::date)`);
  assert.equal(e.show_rate, null);
  assert.equal(e.cierre_sobre_asistencias, null);
  assert.equal(e.conversaciones_nuevas, null, 'sin cierres del día es SIN DATO');
  assert.equal(e.agendas, 0);
  await assert.rejects(v(base, ID.dueno, `select fn_embudo('2026-02-01'::date, '2026-01-01'::date)`), /anterior/);
});

test('vence hoy: avisa de la llamada con venta sin registrar y de seguimientos', async () => {
  const base = await baseNueva();
  const c = await v(base, ID.dueno, `select fn_crear_contacto(p_nombre => 'Sin venta')`);
  const l = await v(base, ID.dueno, `select fn_agendar_llamada($1, now() - interval '1 hour', p_agendada_el => now() - interval '1 day')`, [c]);
  await v(base, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'venta')`, [l]);
  await q(base, ID.entrega, `insert into seguimientos (contacto_id, nota, para_el) values ($1, 'Llamar', current_date - 1)`, [c]);
  const hoy = await v(base, ID.director, 'select fn_vence_hoy()');
  assert.equal(hoy.ventas_sin_registrar.length, 1);
  assert.equal(hoy.ventas_sin_registrar[0].contacto_nombre, 'Sin venta');
  assert.equal(hoy.seguimientos.length, 1);
});

test('EOD del setter: las 5 preguntas, con sus reglas', async () => {
  const db2 = await baseNueva();
  const hoy = hoyLocal();
  const eod = (quien, ...args) => guardarEod(db2, quien, ...args);
  const id = await eod(ID.setter, hoy, 10, 3, 'Lo tiene que pensar', 'Mandar el audio de Calendly apenas dice que sí', null, 20);
  const [r] = await admin(db2, 'select * from v_reportes_dia where id = $1', [id]);
  assert.equal(r.calendarios_enviados, 10);
  assert.equal(r.agendas_logradas, 3);
  assert.equal(r.objecion_mas_escuchada, 'Lo tiene que pensar');
  assert.equal(r.conversaciones_nuevas, 20);
  const e = await v(db2, ID.dueno, 'select fn_embudo($1::date, $1::date)', [hoy]);
  assert.equal(e.conversaciones_nuevas, 20);
  assert.equal(e.dias_con_conversaciones, 1);
  assert.equal(e.calendarios_enviados, 10);
  // corregir el mismo día reemplaza, no duplica
  await eod(ID.setter, hoy, 12, 4, 'Precio', 'Responder más rápido', null, 20);
  assert.equal((await admin(db2, 'select count(*)::int as n from reportes_dia where setter_id = $1', [ID.setter]))[0].n, 1);
  await assert.rejects(eod(ID.setter, hoy, 2, 3, 'x', 'y', null, 20), /no pueden ser más/);
  await assert.rejects(eod(ID.setter, hoy, 2, null, 'x', 'y', null, 20), /si fue 0, pon 0/);
  await assert.rejects(eod(ID.setter, hoy, 2, 1, ' ', 'y', null, 20), /objeción/);
  await assert.rejects(eod(ID.setter, hoy, 2, 1, 'x', '', null, 20), /agende más/);
  await assert.rejects(eod(ID.setter, hoy, 2, 1, 'x', 'y', ID.closer, 20), /tu propio cierre/);
  await assert.rejects(eod(ID.entrega, hoy, 2, 1, 'x', 'y', null, 20), /permiso/);
  // quien administra lo carga por otro; el cierre viejo sigue funcionando
  await eod(ID.director, hoy, 5, 1, 'Tiempo', 'Más seguimiento', ID.closer, 20);
  await v(db2, ID.setter, `select fn_guardar_dia($1::date, 5, 4, 3, 'nota')`, [sumarDias(hoy, -1)]);
  // sin el número no se guarda; el cero es una respuesta
  const antes = sumarDias(hoy, -2);
  await assert.rejects(eod(ID.setter, antes, 2, 1, 'x', 'y', null, null), /Falta «Conversaciones nuevas»/);
  await assert.rejects(eod(ID.setter, antes, 2, 1, 'x', 'y', null, -1), /de 0 para arriba/);
  await assert.rejects(eod(ID.setter, antes, 2, 1, 'x', 'y', null, 10001), /10\.000/);
  await eod(ID.setter, antes, 2, 1, 'x', 'y', null, 0);
  await assert.rejects(eod(ID.setter, antes, 2, 1, 'x', 'y', null, null), /Falta «Conversaciones nuevas»/, 'no se borra lo ya cargado');
});

test('un cierre de cuando no se preguntaban las conversaciones se corrige sin inventarlas', async () => {
  const db4 = await baseNueva();
  const dia = sumarDias(hoyLocal(), -3);
  await admin(db4, `insert into reportes_dia (fecha, setter_id, calendarios_enviados, agendas_logradas, objecion_mas_escuchada, idea_mas_agendas, guardado_por)
    values ($1, $2, 5, 1, 'a', 'b', $2)`, [dia, ID.setter]);
  const eod = (conv) => guardarEod(db4, ID.setter, dia, 6, 1, 'a', 'b', null, conv);
  await eod(null);
  let e = await v(db4, ID.dueno, 'select fn_embudo($1::date, $1::date)', [dia]);
  assert.deepEqual([e.calendarios_enviados, e.conversaciones_nuevas, e.dias_reportados, e.dias_con_conversaciones], [6, null, 1, 0]);
  await eod(12); // si lo sabe, lo completa
  e = await v(db4, ID.dueno, 'select fn_embudo($1::date, $1::date)', [dia]);
  assert.deepEqual([e.conversaciones_nuevas, e.dias_con_conversaciones], [12, 1]);
});

test('EOD para Discord: solo su setter o quien administra lo puede mandar', async () => {
  const db3 = await baseNueva();
  const hoy = hoyLocal();
  const id = await guardarEod(db3, ID.setter, hoy, 6, 2, 'Precio', 'Más audios', null, 15);
  const leer = async (quien) => (await admin(db3, 'select interno.eod_para_discord($1, $2) as r', [id, quien]))[0].r;
  const r = await leer(ID.setter);
  assert.equal(r.eod.conversaciones_nuevas, 15);
  assert.equal(r.eod.calendarios_enviados, 6);
  assert.equal(r.eod.objecion_mas_escuchada, 'Precio');
  assert.equal(typeof r.agendas_crm, 'number');
  assert.ok(await leer(ID.director), 'quien administra');
  assert.equal(await leer(ID.closer), null, 'otro que no administra');
  assert.equal(await leer(ID.extrano), null);
});

test('el closer consulta el cierre del día, pero no lo carga ni lo corrige por ningún camino', async () => {
  const base = await baseNueva();
  const [dia, viejo] = [sumarDias(HOY, -1), sumarDias(HOY, -2)];
  const eod = (quien, fecha, setter = null) => guardarEod(base, quien, fecha, 6, 2, 'Precio', 'Más audios', setter, 15);
  await assert.rejects(eod(ID.closer, dia), /el closer solo lo consulta/);
  await assert.rejects(v(base, ID.closer, 'select fn_guardar_dia($1::date, 1, 1, 1)', [dia]), /el closer solo lo consulta/);
  assert.equal((await admin(base, 'select 1 from reportes_dia')).length, 0);
  await eod(ID.setter, dia);
  assert.equal((await q(base, ID.closer, 'select conversaciones_nuevas from v_reportes_dia')).length, 1); // lo sigue viendo
  // un cierre que el closer cargó antes de esta regla: él ya no lo toca; quien administra, sí
  await admin(base, 'insert into reportes_dia (fecha, setter_id, calendarios_enviados, guardado_por) values ($1, $2, 3, $2)', [viejo, ID.closer]);
  await assert.rejects(eod(ID.closer, viejo), /el closer solo lo consulta/);
  await eod(ID.dueno, viejo, ID.closer);
  assert.equal((await admin(base, 'select calendarios_enviados from reportes_dia where fecha = $1', [viejo]))[0].calendarios_enviados, 6);
});
