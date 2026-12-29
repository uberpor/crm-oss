// Lo encontrado en la revisión antes del CRM real (24/12/2026): el embudo con datos a medias y el rastro repetido.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, v, admin, hoyLocal, sumarDias, guardarEod } from './ayuda.js';
import { pasosDelEmbudo } from '../../web/src/embudo.ts';

const HOY = hoyLocal();
const D = (n) => sumarDias(HOY, n);

test('embudo: si a uno de los cierres del día le faltan las conversaciones, no se calcula un porcentaje falso', async () => {
  const db = await baseNueva();
  await admin(db, 'insert into reportes_dia (fecha, setter_id, calendarios_enviados, agendas_logradas, guardado_por) values ($1, $2, 40, 1, $2)', [D(-2), ID.setter]);
  await guardarEod(db, ID.director, D(-2), 5, 1, 'x', 'y', null, 10);
  const e = await v(db, ID.setter, 'select fn_embudo($1, $1)', [D(-2)]);
  assert.deepEqual([e.conversaciones_nuevas, e.calendarios_enviados, e.dias_reportados, e.dias_con_conversaciones], [10, 45, 1, 0]);
  assert.equal(pasosDelEmbudo(e)[1].tasa, null);
  await guardarEod(db, ID.dueno, D(-2), 40, 1, 'x', 'y', ID.setter, 90);
  assert.equal(pasosDelEmbudo(await v(db, ID.setter, 'select fn_embudo($1, $1)', [D(-2)]))[1].tasa, 0.45);
});

test('marketing: un reel que solo usó gente que ya venía de otro tiene rastro; el que nadie usó sigue en SIN DATO', async () => {
  const db = await baseNueva();
  const link = (c) => `https://www.instagram.com/reel/${c}/`;
  await admin(db, `select interno.importar_contenido('meta', $1::text::jsonb)`, [JSON.stringify({ piezas: ['AAAAA11111', 'BBBBB22222', 'CCCCC33333'].map((c, i) => ({ permalink: link(c), publicado_el: D(i - 5), vistas: 100 })) })]);
  for (const [reel, horas] of [['AAAAA11111', 80], ['BBBBB22222', 50]]) for (const p of ['1', '2']) {
    await admin(db, `select interno.manychat_evento($1::text::jsonb, now() - interval '1 hour' * $2)`, [JSON.stringify({ manychat_id: p, tipo: 'comento', palabra: 'X', reel: link(reel) }), horas]);
  }
  const m = await v(db, ID.setter, 'select fn_marketing($1, $2)', [D(-6), HOY]);
  const de = (c) => m.contenidos.find((x) => x.codigo === c);
  assert.equal(de('AAAAA11111').periodo.personas, 2);
  assert.deepEqual(de('BBBBB22222').total, { comentaron: 2, conversaron: null, agendaron: 0, asistieron: 0, ventas: 0, cobrado: null });
  assert.equal(de('BBBBB22222').periodo.personas, 0);
  assert.equal(de('CCCCC33333').total, null);
});
