// «No califica» es que se descalificó antes: no cuenta como llamada hecha, asistencia ni no-show en ningún lado.
// Quien llegó y no calificaba es «No compró» con calificado = false: sí asistió.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admin, baseNueva, hoyLocal, ID, sumarDias, v } from './ayuda.js';

const db = await baseNueva();
const LINK = 'https://fathom.video/share/x';
const dia = (n) => sumarDias(hoyLocal(), n);
let n = 0;
async function llamada(cuando = `now() - interval '1 day'`) {
  const c = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => $1)`, [`Persona ${++n}`]);
  const l = await v(db, ID.dueno, `select fn_agendar_llamada($1, ${cuando}, p_agendada_el => now() - interval '2 days', p_closer_id => $2)`, [c, ID.closer]);
  return { c, l };
}
const fila = async (l) => (await admin(db, 'select * from llamadas where id = $1', [l]))[0];
const etapa = async (c) => (await admin(db, 'select etapa from contactos where id = $1', [c]))[0].etapa;
const califica = async (c) => (await admin(db, 'select califica from contactos_calificacion where contacto_id = $1', [c]))[0]?.califica;
const embudo = () => v(db, ID.dueno, 'select fn_embudo($1::date, $2::date)', [dia(-5), dia(1)]);
const descalificar = (l, motivo = 'Sin capital') => v(db, ID.dueno, 'select fn_descalificar_llamada($1, $2)', [l, motivo]);
const resultado = (l, estado, r = null, extra = '') => v(db, ID.dueno, `select fn_resultado_llamada($1, $2, $3${extra})`, [l, estado, r]);
const vieja = (l) => admin(db, `update llamadas set estado = 'asistio', resultado = 'no_califica', calificado = false, nota_resultado = 'Sin capital' where id = $1`, [l]);
const CUENTAN = ['asistencias', 'no_show', 'canceladas', 'llamadas_programadas', 'sin_resultado', 'calificadas', 'show_rate', 'cierre_sobre_asistencias', 'cierres'];
const de = (e, claves) => Object.fromEntries(claves.map((k) => [k, e[k]]));

test('descalificar no mueve ningún número de llamadas; la reserva sigue contando como agenda', async () => {
  const a = await llamada(); await resultado(a.l, 'asistio', 'no_compra');
  const b = await llamada(); await resultado(b.l, 'no_show');
  const antes = await embudo();
  const { c, l } = await llamada();
  await descalificar(l);
  const e = await embudo();
  assert.deepEqual(de(e, CUENTAN), de(antes, CUENTAN));
  assert.equal(e.agendas, antes.agendas + 1);
  assert.equal(e.agendas_no_califican, 1);
  const f = await fila(l);
  assert.deepEqual([f.estado, f.resultado, f.calificado, f.nota_resultado], ['cancelada', null, false, 'Descalificada: Sin capital']);
  assert.equal(await etapa(c), 'no_califica');
});

for (const [nombre, poner] of [
  ['asistió', (l) => resultado(l, 'asistio', 'seguimiento')],
  ['no se presentó', (l) => resultado(l, 'no_show')],
  ['canceló', (l) => resultado(l, 'cancelada')],
  ['un «No califica» de antes', vieja],
]) {
  test(`corregir a «No califica» desde ${nombre}: deja de contar y no se pierde el link ni la nota`, async () => {
    const antes = await embudo();
    const { l } = await llamada();
    await poner(l);
    await admin(db, `update llamadas set grabacion_url = $2, nota_resultado = 'Una nota' where id = $1`, [l, LINK]);
    await descalificar(l); await descalificar(l, 'Otro motivo');
    const f = await fila(l);
    assert.deepEqual([f.estado, f.resultado, f.grabacion_url, f.nota_resultado], ['cancelada', null, LINK, 'Una nota · Descalificada: Otro motivo']);
    assert.deepEqual(de(await embudo(), CUENTAN), de(antes, CUENTAN));
  });
}

test('marketing, atribución, auditor y seguimientos tampoco la cuentan', async () => {
  const { c, l } = await llamada();
  await resultado(l, 'asistio', 'seguimiento', `, true, 'Precio', '${LINK}'`);
  const auditar = () => v(db, ID.dueno, 'select fn_auditorias_pendientes()');
  const pendientes = await auditar();
  const cola = async () => JSON.stringify(await v(db, ID.dueno, 'select fn_fups_hoy()')).includes(c);
  assert.equal(await cola(), true);
  const fup = await v(db, ID.dueno, 'select fn_iniciar_fup($1)', [l]);
  const asistieron = async () => (await v(db, ID.dueno, 'select fn_atribucion($1::date, $2::date)', [dia(-5), dia(1)])).reduce((a, f) => a + f.asistieron, 0);
  const habia = await asistieron();
  const rastro = async () => (await admin(db, `select exists (select 1 from llamadas where contacto_id = $1 and estado = 'asistio') as x`, [c]))[0].x;
  assert.equal(await rastro(), true);
  await descalificar(l);
  assert.equal(await auditar(), pendientes - 1);
  assert.equal(await cola(), false);
  assert.equal(await asistieron(), habia - 1);
  assert.equal(await rastro(), false);
  const [f] = await admin(db, 'select estado, motivo_cierre from fups where id = $1', [fup]);
  assert.deepEqual([f.estado, f.motivo_cierre], ['perdido', 'No calificaba'], 'no se le sigue escribiendo');
  await assert.rejects(v(db, ID.dueno, 'select fn_iniciar_fup($1)', [l]), /fue a la llamada/);
});

test('llegó y no calificaba: no compró con calificado en no, y sigue siendo una asistencia', async () => {
  const antes = await embudo();
  const { l } = await llamada();
  await resultado(l, 'asistio', 'no_compra', ', false');
  const e = await embudo();
  assert.equal(e.asistencias, antes.asistencias + 1);
  assert.equal(e.calificadas, antes.calificadas);
  await assert.rejects(resultado(l, 'asistio', 'no_califica'), /fn_descalificar_llamada/);
});

test('corregir un «No califica» devuelve al contacto; si estaba descalificado por otro motivo, no', async () => {
  const a = await llamada(); await descalificar(a.l);
  await resultado(a.l, 'asistio', 'seguimiento', ', true');
  assert.deepEqual([await etapa(a.c), await califica(a.c), (await fila(a.l)).nota_resultado], ['llamada', null, null]);

  const b = await llamada(); await descalificar(b.l);
  await resultado(b.l, 'cancelada');
  assert.deepEqual([await etapa(b.c), (await fila(b.l)).calificado], ['agendado', null], 'cancelada y nada más: no se confunde con descalificada');

  const o = await llamada(); await descalificar(o.l);
  await admin(db, `update contactos_calificacion set motivo_no_califica = 'Otro' where contacto_id = $1`, [o.c]);
  await resultado(o.l, 'no_show');
  assert.deepEqual([await etapa(o.c), await califica(o.c)], ['no_califica', false]);

  const w = await llamada(); await vieja(w.l);
  await resultado(w.l, 'asistio', 'no_compra', ', false');
  assert.deepEqual([(await fila(w.l)).resultado, (await fila(w.l)).calificado], ['no_compra', false]);
});

test('las de antes no se cambian solas: siguen como asistencia y se pueden contar', async () => {
  const antes = await embudo();
  const { l } = await llamada(); await vieja(l);
  assert.equal((await embudo()).asistencias, antes.asistencias + 1);
  const [{ x }] = await admin(db, `select count(*)::int as x from llamadas where estado = 'asistio' and resultado = 'no_califica'`);
  assert.equal(x, 1);
});

test('frenos: con venta no se descalifica, con otra llamada agendada tampoco, y se puede antes de la hora', async () => {
  const { c, l } = await llamada();
  await resultado(l, 'asistio', 'venta');
  await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 100, $2::jsonb, $3::date, $4, $5, $6)`,
    [c, JSON.stringify([{ monto: 100, vence_el: hoyLocal(), pagado: false }]), hoyLocal(), l, ID.closer, ID.setter]);
  await assert.rejects(descalificar(l), /venta registrada/);

  const b = await llamada(); await resultado(b.l, 'no_show');
  const nueva = await v(db, ID.dueno, `select fn_reagendar_llamada($1, now() + interval '1 day')`, [b.l]);
  await assert.rejects(descalificar(b.l), /otra llamada agendada/);
  await descalificar(nueva);
  assert.equal((await fila(nueva)).estado, 'cancelada');
  assert.equal(await etapa(b.c), 'no_califica');
  await assert.rejects(v(db, ID.entrega, 'select fn_descalificar_llamada($1, $2)', [nueva, 'x']), /permiso/);
});

test('agendas que no calificaron: misma base que las agendas, siguen a la reagendada y no superan al total', async () => {
  const db2 = await baseNueva();
  const en = async (n) => v(db2, ID.dueno, 'select fn_embudo($1::date, $1::date)', [dia(n)]);
  const agendar = async (agendada, inicio) => {
    const c = await v(db2, ID.dueno, `select fn_crear_contacto(p_nombre => $1)`, [`Otra ${++n}`]);
    return v(db2, ID.dueno, `select fn_agendar_llamada($1, now() + $2::interval, p_agendada_el => now() + $3::interval)`, [c, inicio, agendada]);
  };
  const quita = (l) => v(db2, ID.dueno, `select fn_descalificar_llamada($1, 'Sin capital')`, [l]);
  // Reservó hace 3 días para mañana: cuenta el día en que agendó, no el de la llamada
  await quita(await agendar('-3 days', '1 day'));
  // Reservó hace 3 días, se reagendó hoy y ahí se descalificó: es la misma agenda
  const vieja = await agendar('-3 days', '1 day');
  await quita(await v(db2, ID.dueno, `select fn_reagendar_llamada($1, now() + interval '2 days')`, [vieja]));
  // Una cancelada y una que llegó y no calificaba no se cuentan acá
  await v(db2, ID.dueno, `select fn_resultado_llamada($1, 'cancelada')`, [await agendar('-3 days', '1 day')]);
  await v(db2, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'no_compra', false)`, [await agendar('-3 days', '-1 day')]);
  let e = await en(-3);
  assert.deepEqual([e.agendas, e.agendas_no_califican], [4, 2]);
  e = await en(0);
  assert.deepEqual([e.agendas, e.reagendas, e.agendas_no_califican], [0, 1, 0]);
  e = await en(1);
  assert.deepEqual([e.agendas, e.agendas_no_califican], [0, 0]);
  const m = await v(db2, ID.dueno, 'select fn_marketing($1::date, $1::date)', [dia(-3)]);
  assert.deepEqual([m.embudo.agendas, m.embudo.agendas_no_califican], [4, 2]);
  const [{ id: r }] = await admin(db2, 'insert into reportes_dia (fecha, setter_id) values ($1, $2) returning id', [dia(-3), ID.setter]);
  const [{ x }] = await admin(db2, 'select interno.eod_para_discord($1, $2) as x', [r, ID.dueno]);
  assert.deepEqual([x.agendas_crm, x.agendas_no_califican], [4, 2]);
});

test('a quien llegó y no calificaba no se le propone seguimiento; el que ya estaba activo sigue', async () => {
  const hoy = () => v(db, ID.dueno, 'select fn_fups_hoy()');
  const propuesta = async (c) => (await hoy()).para_iniciar.some((x) => x.contacto_id === c);
  const no = await llamada(); await resultado(no.l, 'asistio', 'no_compra', ', false');
  const si = await llamada(); await resultado(si.l, 'asistio', 'no_compra', ', true');
  const sinDato = await llamada(); await resultado(sinDato.l, 'asistio', 'no_compra');
  const seguir = await llamada(); await resultado(seguir.l, 'asistio', 'seguimiento', ', false');
  assert.deepEqual([await propuesta(no.c), await propuesta(si.c), await propuesta(sinDato.c), await propuesta(seguir.c)], [false, true, true, true]);
  const fup = await v(db, ID.dueno, `select fn_iniciar_fup($1, 'Precio')`, [si.l]);
  await resultado(si.l, 'asistio', 'no_compra', ', false');
  assert.equal((await admin(db, 'select estado from fups where id = $1', [fup]))[0].estado, 'activo');
});
