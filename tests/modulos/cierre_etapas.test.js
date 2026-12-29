// Módulo «cierre_etapas»: el cierre por etapas de la OSS, en un CRM que ya lo tiene instalado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { baseNueva, ID, v, admin, hoyLocal, sumarDias } from '../db/ayuda.js';
import { pasosDelEmbudo } from '../../web/src/embudo.ts';
import { embudoReal, FASES } from '../../web/src/setting.ts';

const HOY = hoyLocal();
const ETAPAS = ['oss_1_apertura_fria', 'oss_2_segmentacion', 'oss_3_discovery', 'oss_4_cuali', 'oss_5_compromiso', 'oss_6_offer_vehiculo', 'oss_7_cta_agenda_precios', 'oss_8_setter_confirma_agenda'];
const datos = (n = {}) => ({ conversaciones_nuevas: 30, ...Object.fromEntries(ETAPAS.map((e, i) => [e, 20 - i])), conversaciones_abiertas: 9, ...n });
const guardar = (db, d, dia = HOY) => v(db, ID.setter, 'select fn_guardar_cierre($1::date, $2::text::jsonb)', [dia, JSON.stringify(d)]);
const nueva = () => baseNueva({ propio: 'cliente' });

test('pregunta las 8 etapas y las abiertas, y ya no los calendarios', async () => {
  const db = await nueva();
  assert.deepEqual((await v(db, ID.setter, 'select fn_preguntas_cierre()')).map((p) => p.campo), Object.keys(datos()));
  await guardar(db, datos());
  await assert.rejects(guardar(db, datos({ oss_4_cuali: null })), /Falta «4 · Cuali» \(si fue 0, pon 0\)/);
  await assert.rejects(guardar(db, { ...datos(), calendarios_enviados: 3 }), /no pregunta: calendarios_enviados/);
  const [r] = await admin(db, 'select * from v_reportes_dia');
  assert.deepEqual([r.oss_8_setter_confirma_agenda, r.conversaciones_abiertas, r.calendarios_enviados], [13, 9, null], 'los calendarios quedan en SIN DATO, no en cero');
});

test('el embudo suma las etapas, y las metas cuentan también los cierres de antes de «Conversaciones nuevas»', async () => {
  const db = await nueva();
  await admin(db, 'insert into reportes_dia (fecha, setter_id, oss_1_apertura_fria, guardado_por) values ($1, $2, 11, $2)', [sumarDias(HOY, -1), ID.setter]);
  await guardar(db, datos());
  const e = await v(db, ID.setter, 'select fn_embudo($1::date, $2::date)', [sumarDias(HOY, -1), HOY]);
  assert.deepEqual([e.conversaciones_nuevas, e.conversaciones, e.oss_1_apertura_fria, e.oss_2_segmentacion, e.calendarios_enviados], [30, 41, 31, 19, null]);
  const pasos = pasosDelEmbudo(e, await v(db, ID.setter, 'select fn_preguntas_cierre()')).map((p) => p.titulo);
  assert.deepEqual(pasos, ['Conversaciones nuevas', '1 · Apertura fría', '2 · Segmentación', '3 · Discovery', '4 · Cuali', '5 · Compromiso', '6 · Offer/vehículo', '7 · CTA/Agenda/Precios', '8 · Setter confirma agenda', 'Agendas', 'Asistieron', 'Cierres']);
});

test('el embudo de setting lee las mismas 8 etapas, y el cierre explica que una conversación cuenta en todas las que alcanzó', async () => {
  const db = await nueva();
  const preguntas = await v(db, ID.setter, 'select fn_preguntas_cierre()');
  assert.deepEqual(preguntas.filter((p) => p.en_embudo).map((p) => p.campo), FASES.map(([campo]) => campo));
  assert.match(preguntas.find((p) => p.campo === FASES[0][0]).ayuda, /llegaron hoy a cada etapa.*cuéntala en todas/);
  await guardar(db, datos());
  await guardar(db, datos({ oss_1_apertura_fria: 30, oss_2_segmentacion: 6 }), sumarDias(HOY, -1));
  const real = embudoReal(await v(db, ID.setter, 'select fn_embudo($1::date, $2::date)', [sumarDias(HOY, -1), HOY]), Array(7).fill(0.5));
  assert.deepEqual(real.slice(0, 2).map((f) => [f.valor, f.tasa, f.pts]), [[50, null, null], [25, 0.5, 0]]);
  assert.ok(embudoReal(await v(db, ID.setter, 'select fn_embudo($1::date, $1::date)', [sumarDias(HOY, -9)]), Array(7).fill(0.5)).every((f) => f.valor === null), 'sin cierres, SIN DATO');
});

test('instalarlo dos veces no cambia nada', async () => {
  const db = await nueva();
  await guardar(db, datos());
  const foto = async () => [await admin(db, 'select * from reportes_dia'), await admin(db, 'select * from interno.preguntas_cierre order by campo')];
  const antes = await foto();
  const carpeta = new URL('../../supabase/migrations/', import.meta.url);
  await db.exec(readFileSync(new URL(readdirSync(carpeta).find((f) => f.endsWith('_modulo_cierre_etapas.sql')), carpeta), 'utf8').replace(/insert into interno\.preguntas_cierre[\s\S]*?;\n/, ''));
  assert.deepEqual(await foto(), antes);
});
