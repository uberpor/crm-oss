import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearManejador, diaLargo, mensajeEod } from '../../supabase/functions/reporte-dia/core.ts';

const R = (campo, etiqueta, valor, tipo = 'numero') => ({ campo, etiqueta, tipo, valor });
const EOD = { fecha: '2026-12-11', setter_id: 's1', setter_nombre: 'Sara', respuestas: [
  R('conversaciones_nuevas', 'Conversaciones nuevas', 20), R('calendarios_enviados', 'Calendarios enviados', 6), R('agendas_logradas', 'Agendas logradas', 2),
  R('objecion_mas_escuchada', '¿Qué objeción escuchaste más?', 'Lo tiene que pensar @everyone', 'texto'),
  R('idea_mas_agendas', '¿Qué podemos hacer para que agende más calls?', 'Mandar el audio de Calendly antes', 'texto')] };
const con = (campo, valor) => ({ ...EOD, respuestas: EOD.respuestas.map((x) => (x.campo === campo ? { ...x, valor } : x)) });
const ID = '00000000-0000-4000-8000-000000000001';
const URL_OK = 'https://discord.com/api/webhooks/1/abc';
const pedir = (cuerpo, token = 't') => new Request('https://x/reporte-dia', { method: 'POST', body: JSON.stringify(cuerpo),
  headers: token ? { authorization: `Bearer ${token}` } : {} });

test('EOD en Discord: el mensaje con las 5 respuestas, el % y sin menciones', () => {
  assert.equal(diaLargo('2026-12-11'), 'viernes, 11 de diciembre');
  const m = mensajeEod(EOD, 3, 'Marca');
  assert.match(m.content, /^📊 \*\*EOD · Sara · viernes, 11 de diciembre\*\*/);
  assert.match(m.content, /💬 Conversaciones nuevas: 20\n/);
  assert.match(mensajeEod(con('conversaciones_nuevas', null), 3, 'M').content, /Conversaciones nuevas: SIN DATO\n/);
  assert.match(m.content, /📤 Calendarios enviados: 6/);
  assert.match(m.content, /📅 Agendas logradas: 2 \(33 % de los calendarios\)/);
  assert.match(m.content, /🗂️ Agendas en el CRM ese día \(todo el equipo\): 3/);
  assert.match(mensajeEod(EOD, 3, 'M', 1).content, /\(todo el equipo\): 3 \(1 no calificó\)/);
  assert.doesNotMatch(m.content, /no calific/);
  assert.match(m.content, /🛑 ¿Qué objeción escuchaste más\? Lo tiene que pensar @everyone/);
  assert.match(m.content, /💡 ¿Qué podemos hacer para que agende más calls\? Mandar el audio/);
  assert.deepEqual(m.allowed_mentions, { parse: [] });
  assert.equal(m.username, 'Reportes · Marca');
  // Un cierre con otras preguntas sale con las suyas, en su orden, y un cero es un cero
  const otro = mensajeEod({ ...EOD, respuestas: [R('conversaciones_nuevas', 'Conversaciones nuevas', 4), R('etapa_1', '1 · Primera', 0), R('conversaciones_abiertas', 'Conversaciones abiertas', null)] }, null, 'M').content;
  assert.match(otro, /💬 Conversaciones nuevas: 4\n▫️ 1 · Primera: 0\n💬 Conversaciones abiertas: SIN DATO$/);
  assert.match(mensajeEod(con('agendas_logradas', null), null, 'M').content, /Agendas logradas: SIN DATO\n/);
});

test('EOD en Discord: sesión, permiso, sin configurar y envío', async () => {
  const enviados = [];
  const base = { marca: 'M', quienLlama: async (t) => (t === 't' ? 'u1' : null), url: () => URL_OK,
    leer: async (id, quien) => (quien === 'u1' ? { eod: EOD, agendas_crm: 1 } : null),
    enviar: async (url, cuerpo) => { enviados.push([url, cuerpo]); return null; } };
  assert.equal((await crearManejador(base)(pedir({ reporte_id: ID }, null))).status, 401);
  assert.equal((await crearManejador(base)(pedir({ reporte_id: 'x' }))).status, 400);
  assert.equal((await crearManejador({ ...base, leer: async () => null })(pedir({ reporte_id: ID }))).status, 404);
  assert.deepEqual(await (await crearManejador({ ...base, url: () => undefined })(pedir({ reporte_id: ID }))).json(),
    { ok: true, enviado: false, motivo: 'Discord no está configurado (falta DISCORD_REPORTES_URL).' });
  assert.equal((await (await crearManejador({ ...base, url: () => 'https://evil.com/x' })(pedir({ reporte_id: ID }))).json()).enviado, false);
  const r = await (await crearManejador(base)(pedir({ reporte_id: ID }))).json();
  assert.deepEqual(r, { ok: true, enviado: true });
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0][0], URL_OK);
  const caido = await (await crearManejador({ ...base, enviar: async () => 'Discord respondió 500' })(pedir({ reporte_id: ID }))).json();
  assert.deepEqual(caido, { ok: true, enviado: false, motivo: 'Discord respondió 500' });
});
