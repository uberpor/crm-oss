import test from 'node:test';
import assert from 'node:assert/strict';
import { metasDelMes, parteDe, pasosDelEmbudo } from '../../web/src/embudo.ts';

const e = { conversaciones_nuevas: 120, dias_reportados: 10, dias_con_conversaciones: 10, calendarios_enviados: 40, agendas: 20, reagendas: 0, asistencias: 10, no_show: 2, cierres: 6, show_rate: 0.8333, cierre_sobre_asistencias: 0.6 };

test('embudo: están los cinco pasos, y a cada uno se le marca su parte', () => {
  const pasos = pasosDelEmbudo(e);
  const de = (parte) => pasos.filter((p) => p.parte === parte).map((p) => p.titulo);
  assert.deepEqual(de(parteDe('setter')), ['Conversaciones nuevas', 'Calendarios enviados', 'Agendas']);
  assert.deepEqual(de(parteDe('closer')), ['Asistieron', 'Cierres']);
  assert.equal(pasos.length, 5);
  for (const rol of ['dueno', 'director', 'sistemas', 'entrega']) assert.equal(parteDe(rol), null, rol);
});

test('embudo: cada paso se compara con el anterior', () => {
  const tasas = pasosDelEmbudo(e).map((p) => p.tasa);
  assert.deepEqual(tasas, [null, 40 / 120, 0.5, 0.8333, 0.6]);
});

test('embudo: las conversaciones que faltan se ven como SIN DATO, no desaparecen ni son cero', () => {
  const [conv, cal, ag] = pasosDelEmbudo({ ...e, conversaciones_nuevas: null, dias_con_conversaciones: 0 });
  assert.equal(conv.valor, null);
  assert.equal(conv.extra, 'en 0 de 10 días reportados');
  assert.equal(cal.tasa, null);
  assert.equal(ag.tasa, 0.5);
  assert.equal(pasosDelEmbudo({ ...e, calendarios_enviados: 0 })[2].tasa, null, 'sin calendarios no se divide por cero');
});

test('embudo: si a algunos cierres les faltan las conversaciones, se dice y no se calcula un porcentaje falso', () => {
  const [conv, cal] = pasosDelEmbudo({ ...e, dias_con_conversaciones: 4 });
  assert.equal(conv.valor, 120);
  assert.equal(conv.extra, 'en 4 de 10 días reportados');
  assert.equal(cal.valor, 40);
  assert.equal(cal.tasa, null);
  assert.equal(pasosDelEmbudo({ ...e, conversaciones_nuevas: null, dias_reportados: 0, dias_con_conversaciones: 0 })[0].extra, 'sin cierres del día');
});

test('embudo: debajo de las agendas dice cuántas no calificaron, solo si hay', () => {
  const extra = (x) => pasosDelEmbudo({ ...e, ...x }).find((p) => p.titulo === 'Agendas').extra;
  assert.deepEqual([extra({}), extra({ agendas_no_califican: 0 }), extra({ agendas_no_califican: 1 }), extra({ agendas_no_califican: 3, reagendas: 2 })],
    [undefined, undefined, '1 no calificó', '3 no calificaron, 2 se reagendaron']);
  assert.equal(pasosDelEmbudo({ ...e, agendas_no_califican: 3 }).find((p) => p.titulo === 'Agendas').valor, 20, 'el número no cambia');
});

const pregunta = (campo, etiqueta, en_embudo = false) => ({ campo, etiqueta, en_embudo });
test('embudo: las etapas propias entran entre las conversaciones y las agendas, sin porcentaje', () => {
  const mio = { ...e, calendarios_enviados: null, etapa_1: 90, etapa_2: null };
  const pasos = pasosDelEmbudo(mio, [pregunta('conversaciones_nuevas', 'Conversaciones nuevas'), pregunta('etapa_1', '1 · Primera', true), pregunta('etapa_2', '2 · Segunda', true), pregunta('abiertas', 'Abiertas')]);
  assert.deepEqual(pasos.map((p) => [p.titulo, p.valor]), [['Conversaciones nuevas', 120], ['1 · Primera', 90], ['2 · Segunda', null], ['Agendas', 20], ['Asistieron', 10], ['Cierres', 6]]);
  assert.equal(pasos[1].tasa, null);
  assert.deepEqual([pasos[3].tasa, pasos[3].de], [20 / 120, 'de las conversaciones'], 'sin calendarios, las agendas se comparan con las conversaciones');
  // Un mes de cuando sí se preguntaban los calendarios los sigue mostrando
  assert.ok(pasosDelEmbudo({ ...mio, calendarios_enviados: 40 }, []).some((p) => p.titulo === 'Calendarios enviados'));
});

test('metas: verde o ámbar según el objetivo; sin dato o sin objetivo no inventa nada', () => {
  const m = { conversaciones_dia: 10, tasa_agenda: 0.2, show_up: 0.9, tasa_cierre: null };
  const metas = metasDelMes({ ...e, conversaciones: 120 }, m);
  assert.deepEqual(metas.map((x) => [x.titulo, x.valor, x.meta]), [['Conversaciones por día', 12, 10], ['Tasa de agenda', 20 / 120, 0.2], ['Show-up', 0.8333, 0.9], ['Tasa de cierre', 0.6, null]]);
  const vacio = metasDelMes({ ...e, conversaciones: null, dias_reportados: 0, show_rate: null }, m);
  assert.deepEqual(vacio.slice(0, 3).map((x) => x.valor), [null, null, null]);
});
