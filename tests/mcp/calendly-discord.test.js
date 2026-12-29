import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enviar, marcas, mensaje, montos, urlValida } from '../../supabase/functions/calendly/discord.ts';
import { crearManejador } from '../../supabase/functions/calendly/core.ts';
import { firmar } from '../../supabase/functions/calendly/firma.ts';

const CFG = { marca: 'Marca de Prueba', simbolo: 'US$', presupuesto_minimo: 650 };
const q = (question, answer, position = 0) => ({ question, answer, position });
const reserva = (respuestas, extra = {}) => ({
  uri: 'https://api.calendly.com/scheduled_events/EV1/invitees/IN1', name: 'Persona Prueba', email: 'p@mail.com',
  text_reminder_number: '+51987654321', questions_and_answers: respuestas,
  scheduled_event: { start_time: '2026-12-20T15:00:00Z', end_time: '2026-12-20T15:45:00Z', name: 'Llamada' }, ...extra,
});

test('Discord: montos de una respuesta', () => {
  assert.deepEqual(montos('Menos de 500 €'), [500]);
  assert.deepEqual(montos('Entre 1.000 y 1,500 US$'), [1000, 1500]);
  assert.deepEqual(montos('2k'), [2000]);
  assert.deepEqual(montos('1,5 mil'), [1500]);
  assert.deepEqual(montos('No sé todavía'), []);
});

test('Discord: reconoce las formas comunes de decir que no hay apuro, y no marca a quien sí lo tiene', () => {
  const urgencia = (r) => marcas([q('¿Qué tan urgente es resolverlo?', r)], CFG).length;
  for (const r of ['La verdad no es muy urgente', 'No es algo urgente', 'No tengo apuro', 'No hay prisa', 'Sin apuro', 'No muy urgente', 'No estoy apurada']) assert.equal(urgencia(r), 1, r);
  for (const r of ['Muy urgente', 'Es urgente, no puedo seguir así', 'Lo antes posible', 'Tengo prisa']) assert.equal(urgencia(r), 0, r);
});

test('Discord: marca poca urgencia, decisor ausente y presupuesto bajo; no marca lo que está bien', () => {
  const mal = marcas([
    q('¿Qué tan urgente es resolverlo?', 'Me interesa, pero no es urgente'),
    q('Si decides avanzar, ¿alguien más tiene que participar en la decisión?', 'Sí, mi pareja'),
    q('¿Cuánto estarías dispuesto a invertir?', 'Menos de 500 US$'),
  ], CFG);
  assert.equal(mal.length, 3);
  assert.match(mal[0], /Poca urgencia/);
  assert.match(mal[1], /alguien más/);
  assert.match(mal[2], /mínimo \(US\$650\)/);
  const bien = marcas([
    q('¿Qué tan urgente es resolverlo?', 'Urgente'),
    q('¿Alguien más tiene que participar en la decisión?', 'Sí, y entra a la llamada'),
    q('¿Alguien más decide?', 'No'),
    q('¿Cuánto estarías dispuesto a invertir?', 'Más de 1.000 US$'),
    q('¿Cuánto estarías dispuesto a invertir?', 'Lo que haga falta'),
  ], CFG);
  assert.deepEqual(bien, []);
  assert.deepEqual(marcas([q('¿Cuánto invertirías?', '100')], { marca: 'X', presupuesto_minimo: null }), [], 'sin mínimo no marca el presupuesto');
});

test('Discord: aviso de agenda en el formato de #agendas, con alertas, WhatsApp, sin correo y sin menciones', () => {
  const p = reserva([
    q('¿Cuál es tu Instagram?', '@persona_prueba', 0),
    q('¿A qué te dedicas hoy?', 'Diseño', 1),
    q('¿Cuánto generas hoy por mes?', '$1000 - $3000 USD', 2),
    q('¿Qué tan urgente es resolverlo?', 'No es prioridad @everyone', 3),
    q('¿Cuánto estarías dispuesto a invertir?', 'Menos de $500 USD', 4),
    q('¿Cuál es tu correo?', 'otro@mail.com', 5),
    q('¿Cómo nos conociste?', 'Por un reel', 6),
  ]);
  const m = mensaje('invitee.created', p, 'agendada: 123', CFG);
  const t = m.content;
  assert.match(t, /^🔴 \*\*Nueva agenda · 2 alertas\*\*/);
  assert.match(t, /Revisar antes de pasarlo al closer/);
  assert.match(t, /👤 Persona Prueba/);
  assert.match(t, /🕐 <t:1797778800:F>/, 'la hora sale en la zona de quien lo lee');
  assert.match(t, /📱 WhatsApp: \+51987654321/);
  assert.match(t, /📸 Instagram: @persona_prueba/);
  assert.match(t, /💼 Se dedica a: Diseño/);
  assert.match(t, /💰 Gana al mes: \$1000 - \$3000 USD/);
  assert.match(t, /🔥 Prioridad: No es prioridad/);
  assert.match(t, /💵 Puede invertir: Menos de \$500 USD/);
  assert.match(t, /❓ ¿Cómo nos conociste\?: Por un reel/, 'una pregunta sin etiqueta sale con su texto');
  assert.equal(t.includes('mail.com'), false, 'el correo no sale en Discord');
  assert.equal(t.indexOf('Instagram: @persona_prueba'), t.lastIndexOf('Instagram: @persona_prueba'), 'el Instagram no se repite');
  assert.deepEqual(m.allowed_mentions, { parse: [] });
  assert.equal(m.username, 'Agendas · Marca de Prueba');
});

test('Discord: agenda limpia, reprogramación, cancelación y lo que no avisa', () => {
  assert.match(mensaje('invitee.created', reserva([q('¿Qué tan urgente?', 'Urgente')]), 'agendada: 1', CFG).content, /^📅 \*\*Nueva agenda\*\*/);
  assert.match(mensaje('invitee.created', reserva([]), 'reagendada: 2', CFG).content, /^🔁 \*\*Reprogramó\*\*/);
  const c = mensaje('invitee.canceled', reserva([], { cancellation: { reason: 'Me surgió algo' } }), 'cancelada: 3', CFG).content;
  assert.match(c, /^❌ \*\*Canceló\*\*/);
  assert.match(c, /💬 Motivo: Me surgió algo/);
  for (const r of ['ya estaba registrada', 'ignorado: es una reprogramación', 'repetido: ya se procesó']) {
    assert.equal(mensaje('invitee.created', reserva([]), r, CFG), null, r);
  }
  const largo = mensaje('invitee.created', reserva(Array.from({ length: 20 }, (_, i) => q(`¿Pregunta ${i}?`, 'x'.repeat(500), i))), 'agendada: 4', CFG);
  assert.ok(largo.content.length <= 1900, 'respeta el límite de Discord');
});

test('Discord: con el puntaje del CRM muestra su nivel y sus alertas, no las marcas generales', () => {
  const p = reserva([q('¿Qué tan urgente es resolverlo?', 'No es prioridad', 0)]);
  const t = mensaje('invitee.created', p, 'agendada: 1', CFG, { nivel: 'C', alertas: ['Decide con alguien más', 'Sin tarjeta'] }).content;
  assert.match(t, /^🔴 \*\*Nueva agenda · 2 alertas\*\*\n📊 Nivel: C\n🚨 .*\n• Decide con alguien más\n• Sin tarjeta\n/);
  assert.doesNotMatch(t, /Poca urgencia/);
  const limpia = mensaje('invitee.created', p, 'agendada: 1', CFG, { nivel: 'frio', alertas: [] }).content;
  assert.match(limpia, /^📅 \*\*Nueva agenda\*\*\n📊 Nivel: Frío\n/);
  assert.match(mensaje('invitee.created', p, 'agendada: 1', CFG, null).content, /Poca urgencia/, 'sin puntaje, las marcas de siempre');
});

test('Discord: avisa lo que no entró al CRM y la reserva doble, con los datos para resolverlo', () => {
  const p = reserva([q('Instagram', '@lead'), q('¿Qué tan urgente?', 'Urgente')], { uri: 'https://api.calendly.com/x/1' });
  const t = mensaje('invitee.created', p, 'error: Este contacto ya tiene una llamada agendada. [Mira](https://malo.test)', CFG).content;
  assert.match(t, /^🚨 \*\*Una reserva NO entró al CRM\*\*\nCárgala a mano en Llamadas\. Motivo: Este contacto ya tiene/);
  assert.match(t, /👤 .+\n🕐 .+/);
  assert.match(t, /📸 Instagram: @lead/);
  assert.doesNotMatch(t, /\[Mira\]\(/, 'ni el motivo puede armar un link disfrazado');
  assert.match(mensaje('invitee.canceled', p, 'error: x', CFG).content, /^🚨 \*\*Una cancelación NO entró/);
  assert.match(mensaje('invitee.created', p, 'reagendada: 1 (reservó otra vez)', CFG).content, /^🔁 \*\*Reprogramó\*\*\n⚠️ Reservó otra vez sin cancelar la anterior: cancela la vieja en Calendly\./);
  assert.match(mensaje('invitee.created', { ...p, uri: 'https://cal.com/booking/1' }, 'reagendada: 1 (reservó otra vez)', CFG).content, /la vieja en Cal\.com\./);
  assert.doesNotMatch(mensaje('invitee.created', p, 'reagendada: 1', CFG).content, /cancela la vieja/);
  for (const r of ['repetido: ya se procesó', 'ignorado: ya tiene una reserva hecha después de esta', 'ya estaba agendada a esa hora: 1']) assert.equal(mensaje('invitee.created', p, r, CFG), null, r);
});

test('Discord: solo acepta URLs de webhooks de Discord', () => {
  assert.ok(urlValida('https://discord.com/api/webhooks/123456/abc-DEF_9'));
  assert.ok(urlValida('https://discordapp.com/api/webhooks/1/x'));
  for (const u of [undefined, '', 'http://discord.com/api/webhooks/1/x', 'https://evil.com/api/webhooks/1/x',
                   'https://discord.com.evil.com/api/webhooks/1/x']) assert.equal(urlValida(u), false, String(u));
});

test('Discord: enviar devuelve el problema sin lanzar', async () => {
  assert.equal(await enviar('https://discord.com/api/webhooks/1/x', {}, async () => new Response(null, { status: 204 })), null);
  assert.equal(await enviar('https://discord.com/api/webhooks/1/x', {}, async () => new Response('', { status: 429 })), 'Discord respondió 429');
  assert.match(await enviar('https://discord.com/api/webhooks/1/x', {}, async () => { throw new TypeError('red'); }), /No se pudo avisar/);
});

test('Calendly: si el aviso a Discord falla, Calendly igual recibe la reserva guardada', async () => {
  const clave = 'clave-de-prueba';
  const cuerpo = JSON.stringify({ event: 'invitee.created', payload: reserva([]) });
  const t = String(Math.floor(Date.now() / 1000));
  const firma = `t=${t},v1=${await firmar(clave, t, cuerpo)}`;
  const avisos = [];
  const pedir = () => new Request('https://x/calendly', { method: 'POST', body: cuerpo, headers: { 'calendly-webhook-signature': firma } });
  const base = { clave: () => clave, registrar: async () => ({ ok: true, resultado: 'agendada: 1' }) };

  let r = await crearManejador({ ...base, avisar: async (...a) => { avisos.push(a); } })(pedir());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, resultado: 'agendada: 1' });
  assert.equal(avisos[0][2], 'agendada: 1');

  r = await crearManejador({ ...base, avisar: async () => { throw new Error('Discord caído'); } })(pedir());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, resultado: 'agendada: 1' });

  const sinAviso = [];
  r = await crearManejador({ clave: () => clave, registrar: async () => ({ ok: false, error: 'x' }),
                             avisar: async (...a) => { sinAviso.push(a); } })(pedir());
  assert.deepEqual(sinAviso.map((a) => a[2]), ['error: x'], 'si no se guardó, también avisa (decisión del 24/12/2026)');
});

test('Discord: dice desde dónde agendó y qué hora es allá; sin zona, SIN DATO', () => {
  const cfg = { ...CFG, zona_horaria: 'America/Argentina/Buenos_Aires' };
  const t = mensaje('invitee.created', reserva([], { timezone: 'Europe/Madrid' }), 'agendada: 1', cfg).content;
  assert.match(t, /🕐 <t:1797778800:F>/);
  assert.match(t, /🌎 Agendó desde: España · allá es domingo 20 de diciembre, 16:00/);
  assert.match(mensaje('invitee.created', reserva([]), 'agendada: 1', cfg).content, /🌎 Agendó desde: SIN DATO/);
});
