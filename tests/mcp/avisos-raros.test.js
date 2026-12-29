// Avisos de afuera rotos, enormes o maliciosos (ataque del 24/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearManejador as crearCalendly } from '../../supabase/functions/calendly/core.ts';
import { mensaje } from '../../supabase/functions/calendly/discord.ts';
import { firmar } from '../../supabase/functions/calendly/firma.ts';
import { crearManejador as crearFathom } from '../../supabase/functions/fathom/core.ts';
import { crearManejador as crearUsuarios } from '../../supabase/functions/admin-usuarios/core.ts';
import { crearManejador as crearReporte } from '../../supabase/functions/reporte-dia/core.ts';
import { admin, baseNueva, enHoras } from '../db/ayuda.js';

const CFG = { marca: 'Marca de Prueba', simbolo: 'US$', presupuesto_minimo: 650 };
const pedir = (body, headers = {}) => new Request('https://x/f', { method: 'POST', body, headers, duplex: 'half' });
const firmado = async (texto) => {
  const t = String(Math.floor(Date.now() / 1000));
  return pedir(texto, { 'calendly-webhook-signature': `t=${t},v1=${await firmar('k', t, texto)}` });
};

test('Calendly: un carácter que la base no puede guardar no pierde la reserva', async () => {
  const db = await baseNueva();
  const manejar = crearCalendly({ clave: () => 'k', registrar: async (e, p) => (await admin(db, 'select interno.calendly_evento($1, $2::text::jsonb) as r', [e, JSON.stringify(p)]))[0].r });
  const cuerpo = JSON.stringify({ event: 'invitee.created', payload: { uri: 'https://api.calendly.com/x/1', name: 'Ana\u0000 \ud83d Pérez 😀', email: 'ana@mail.com',
    scheduled_event: { start_time: enHoras(24), end_time: enHoras(25), name: 'Llamada' } } });
  const r = await manejar(await firmado(cuerpo));
  assert.equal(r.status, 200);
  assert.match((await r.json()).resultado, /^agendada: /);
  assert.equal((await admin(db, 'select nombre from contactos'))[0].nombre, 'Ana  Pérez 😀');
});

test('un cuerpo enorme se corta antes de leerlo entero, diga o no cuánto pesa', async () => {
  let leido = 0;
  const infinito = () => new ReadableStream({ pull(c) { leido += 65536; c.enqueue(new Uint8Array(65536)); if (leido > 60e6) c.close(); } });
  const registrar = async () => { throw new Error('no debía llegar'); };
  for (const [nombre, manejar, maximo] of [['calendly', crearCalendly({ clave: () => 'k', registrar }), 1e6], ['fathom', crearFathom({ clave: () => `whsec_${btoa('clave')}`, registrar }), 10e6]]) {
    leido = 0;
    assert.equal((await manejar(pedir(infinito()))).status, 413, nombre);
    assert.ok(leido < maximo + 1e6, `${nombre} leyó ${leido}`);
    assert.equal((await manejar(pedir('{}', { 'content-length': '99999999' }))).status, 413, nombre);
  }
});

test('Discord: el texto de un lead no arma un link disfrazado', () => {
  const t = mensaje('invitee.created', { name: '[Factura](https://malo.test)', questions_and_answers: [{ question: '¿A qué te dedicas?', answer: 'Mira \\[aquí](https://malo.test)' }] }, 'agendada: 1', CFG).content;
  assert.doesNotMatch(t, /(?<!\\)(?:\\\\)*\[[^\]]*(?<!\\)(?:\\\\)*\]\(/);
  assert.match(t, /Factura/);
});

test('un pedido «null» responde con un mensaje, no con un error del servidor', async () => {
  const usuarios = crearUsuarios({ quienLlama: async () => 'x', perfil: async () => ({ nombre: 'D', email: 'd@x.com', activo: true, administra: true }), sitios: ['https://crm'] });
  assert.equal((await usuarios(pedir('null', { authorization: 'Bearer x' }))).status, 400);
  assert.equal((await crearReporte({ marca: 'M', url: () => undefined, quienLlama: async () => 'x', leer: async () => null })(pedir('null', { authorization: 'Bearer x' }))).status, 400);
});
