import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, q, v, admin } from './ayuda.js';

let db;
before(async () => { db = await baseNueva(); });

const nuevo = (nombre, extra = '') => v(db, ID.dueno, `select fn_crear_contacto(p_nombre => '${nombre}'${extra})`);
const etapa = async (id) => (await admin(db, 'select etapa from contactos where id = $1', [id]))[0].etapa;
const llamada = async (id) => (await admin(db, 'select * from llamadas where id = $1', [id]))[0];

test('agendar: crea la llamada, pone closer al dueño y mueve el contacto a agendado', async () => {
  const c = await nuevo('Ana', `, p_etapa => 'conversacion'`);
  const l = await v(db, ID.director,
    `select fn_agendar_llamada($1, now() + interval '5 days', p_nota_agenda => 'Le interesa el programa 1 a 1')`, [c]);
  const fila = await llamada(l);
  assert.equal(fila.estado, 'agendada');
  assert.equal(fila.closer_id, ID.dueno, 'el closer por defecto es el dueño');
  assert.equal(fila.setter_id, ID.director, 'el setter por defecto es quien agenda');
  assert.equal(fila.fuente, 'manual');
  assert.equal(await etapa(c), 'agendado');
  const [h] = await admin(db, 'select agendado_el from v_hitos_contacto where contacto_id = $1', [c]);
  assert.ok(h.agendado_el);
});

test('agendar: no deja dos llamadas agendadas para la misma persona', async () => {
  const c = await nuevo('Beto');
  await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]);
  await assert.rejects(v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '3 days')`, [c]),
    /ya tiene una llamada agendada/);
});

test('agendar: valida fechas, duración y permisos', async () => {
  const c = await nuevo('Ceci');
  await assert.rejects(v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '2 years')`, [c]), /más de un año/);
  await assert.rejects(v(db, ID.dueno, `select fn_agendar_llamada($1, now() - interval '100 days')`, [c]), /90 días/);
  await assert.rejects(v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '1 day', null, 2)`, [c]), /duración/);
  await assert.rejects(
    v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '1 day', p_agendada_el => now() + interval '3 days')`, [c]),
    /no puede ser futura|posterior/);
  await assert.rejects(v(db, ID.entrega, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]), /No tienes permiso/);
  await assert.rejects(v(db, ID.extrano, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]), /No tienes permiso/);
});

test('reagendar: la vieja queda «reagendada» y enlazada con la nueva', async () => {
  const c = await nuevo('Dani');
  const l1 = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]);
  const l2 = await v(db, ID.dueno, `select fn_reagendar_llamada($1, now() + interval '2 days', 'Pidió otro día')`, [l1]);
  const vieja = await llamada(l1);
  const nueva = await llamada(l2);
  assert.equal(vieja.estado, 'reagendada');
  assert.equal(vieja.reagendada_a, l2);
  assert.equal(nueva.estado, 'agendada');
  assert.equal(nueva.reagendada_de, l1);
  assert.equal(nueva.nota_agenda, 'Pidió otro día');
  await assert.rejects(v(db, ID.dueno, `select fn_reagendar_llamada($1, now() + interval '5 days')`, [l1]), /ya se reagendó/);
  await assert.rejects(v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'venta')`, [l1]), /se reagendó/);
});

test('resultado: no deja cargar asistió o no-show antes de que ocurra', async () => {
  const c = await nuevo('Eli');
  const l = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '3 days')`, [c]);
  await assert.rejects(v(db, ID.dueno, `select fn_resultado_llamada($1, 'no_show')`, [l]), /todavía no ocurre/);
  await v(db, ID.dueno, `select fn_resultado_llamada($1, 'cancelada', p_nota => 'Se enfermó')`, [l]);
  assert.equal((await llamada(l)).estado, 'cancelada');
});

test('resultado: asistió exige resultado; no-show no lleva resultado ni seña', async () => {
  const c = await nuevo('Fer');
  const l = await v(db, ID.dueno,
    `select fn_agendar_llamada($1, now() - interval '2 hours', p_agendada_el => now() - interval '3 days')`, [c]);
  await assert.rejects(v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio')`, [l]), /Falta el resultado/);
  await assert.rejects(v(db, ID.dueno, `select fn_resultado_llamada($1, 'no_show', 'venta')`, [l]), /Solo una llamada a la que asistió/);
  await assert.rejects(v(db, ID.dueno, `select fn_resultado_llamada($1, 'no_show', p_sena => 50)`, [l]), /seña/);
  await assert.rejects(v(db, ID.dueno, `select fn_resultado_llamada($1, 'agendada')`, [l]), /asistió, no-show o cancelada/);
  await assert.rejects(
    v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'seguimiento', p_grabacion_url => 'fathom.video/x')`, [l]),
    /https/);
  await v(db, ID.dueno, `select fn_resultado_llamada($1, 'no_show')`, [l]);
  assert.equal(await etapa(c), 'agendado', 'un no-show no avanza la etapa');
  // tras el no-show se puede volver a agendar
  const l2 = await v(db, ID.dueno, `select fn_reagendar_llamada($1, now() + interval '1 day')`, [l]);
  const vieja = await llamada(l);
  assert.equal(vieja.estado, 'no_show');
  assert.equal(vieja.reagendada_a, l2);
});

test('resultado: asistió con seguimiento guarda Fathom, objeción y seña, y mueve a «llamada»', async () => {
  const c = await nuevo('Gabi');
  const l = await v(db, ID.dueno,
    `select fn_agendar_llamada($1, now() - interval '1 hour', p_agendada_el => now() - interval '2 days')`, [c]);
  await v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'seguimiento', true, 'Lo quiere pensar',
                        'https://fathom.video/share/abc123', 100, 'Le escribo el viernes')`, [l]);
  const f = await llamada(l);
  assert.equal(f.estado, 'asistio');
  assert.equal(f.resultado, 'seguimiento');
  assert.equal(f.calificado, true);
  assert.equal(f.objecion_principal, 'Lo quiere pensar');
  assert.equal(f.grabacion_url, 'https://fathom.video/share/abc123');
  assert.equal(Number(f.sena), 100);
  assert.equal(f.resultado_por, ID.dueno);
  assert.equal(await etapa(c), 'llamada');
  const [h] = await admin(db, 'select llamada_el from v_hitos_contacto where contacto_id = $1', [c]);
  assert.equal(new Date(h.llamada_el).getTime(), new Date(f.inicio).getTime(), 'el hito usa la hora de la llamada');
});

test('resultado: no compra → perdido; no califica (antes de la llamada) → no_califica con motivo', async () => {
  const a = await nuevo('Hugo');
  const la = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() - interval '1 hour', p_agendada_el => now() - interval '1 day')`, [a]);
  await v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'no_compra', p_objecion_principal => 'Precio')`, [la]);
  assert.equal(await etapa(a), 'perdido');

  const b = await nuevo('Iris');
  const lb = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() - interval '1 hour', p_agendada_el => now() - interval '1 day')`, [b]);
  await v(db, ID.dueno, `select fn_descalificar_llamada($1, 'Tiene una negación reciente')`, [lb]);
  assert.equal(await etapa(b), 'no_califica');
  const [cal] = await admin(db, 'select califica, motivo_no_califica from contactos_calificacion where contacto_id = $1', [b]);
  assert.equal(cal.califica, false);
  assert.equal(cal.motivo_no_califica, 'Tiene una negación reciente');
  assert.equal((await llamada(lb)).calificado, false);
});

test('descalificar una llamada agendada la cancela y marca no califica', async () => {
  const c = await nuevo('Javi');
  const l = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]);
  await assert.rejects(v(db, ID.dueno, `select fn_descalificar_llamada($1, '')`, [l]), /por qué/);
  await v(db, ID.dueno, `select fn_descalificar_llamada($1, 'Menor de edad sin tutor')`, [l]);
  const f = await llamada(l);
  assert.equal(f.estado, 'cancelada');
  assert.equal(f.calificado, false);
  assert.equal(await etapa(c), 'no_califica');
});

test('el contacto perdido vuelve a agendado si reserva otra vez', async () => {
  const c = await nuevo('Kike');
  await v(db, ID.dueno, `select fn_marcar_contacto($1, 'perdido', 'No contestó')`, [c]);
  await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]);
  assert.equal(await etapa(c), 'agendado');
});

test('edición directa de llamadas: Fathom y notas sí; estado no', async () => {
  const c = await nuevo('Lu');
  const l = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]);
  await q(db, ID.director, `update llamadas set grabacion_url = 'https://fathom.video/share/zz', nota_agenda = 'ok' where id = $1`, [l]);
  assert.equal((await llamada(l)).grabacion_url, 'https://fathom.video/share/zz');
  await assert.rejects(q(db, ID.director, `update llamadas set estado = 'asistio' where id = $1`, [l]), /permission denied/);
  await assert.rejects(q(db, ID.director, `insert into llamadas (contacto_id, inicio) values ($1, now())`, [c]), /permission denied/);
  const n = await q(db, ID.entrega, `update llamadas set nota_agenda = 'socia' where id = $1 returning id`, [l]);
  assert.equal(n.length, 0, 'la socia no edita llamadas');
});
