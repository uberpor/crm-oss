// El prefijo del país según desde dónde agendó (Nicolás, 25/12/2026). Falla sin 20261224001400_nucleo_prefijo_pais.sql.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baseNueva, ID, v, admin } from './ayuda.js';

let db;
before(async () => { db = await baseNueva(); });
const completar = async (tel, zona) => (await admin(db, 'select interno.completar_telefono($1, $2) as t', [tel, zona]))[0].t;
const AR = 'America/Argentina/Buenos_Aires';

const reservar = async (n, telefono, timezone, extra = {}) => {
  const uri = `https://api.calendly.com/scheduled_events/PV${n}/invitees/PN${n}`;
  const inicio = new Date(Date.now() + 3 * 86400e3).toISOString();
  const [{ r }] = await admin(db, 'select interno.calendly_evento($1, $2) as r', ['invitee.created', JSON.stringify({
    uri, email: `prefijo${n}@mail.com`, name: `Prefijo ${n}`, created_at: new Date(Date.now() - 3600e3).toISOString(), timezone,
    questions_and_answers: [{ question: 'WhatsApp', answer: telefono, position: 0 }],
    scheduled_event: { uri: uri.split('/invitees')[0], name: 'Llamada', start_time: inicio }, ...extra })]);
  assert.equal(r.ok, true, JSON.stringify(r));
  return (await admin(db, 'select telefono, contacto_id from v_llamadas where calendly_invitado_uri = $1', [uri]))[0];
};

test('prefijo: cada país con la forma en que se escribe ahí', async () => {
  for (const [tel, zona, esperado] of [
    ['11 2345-6789', AR, '+5491123456789'], ['011 2345 6789', AR, '+5491123456789'], ['351 234 5678', 'America/Argentina/Cordoba', '+5493512345678'],
    ['91123456789', AR, '+5491123456789'], ['541123456789', AR, '+5491123456789'], ['5491123456789', AR, '+5491123456789'],
    ['987654321', 'America/Lima', '+51987654321'], ['3001234567', 'America/Bogota', '+573001234567'], ['55 1234 5678', 'America/Mexico_City', '+525512345678'],
    ['612345678', 'Europe/Madrid', '+34612345678'], ['099123456', 'America/Montevideo', '+59899123456'], ['0412 1234567', 'America/Caracas', '+584121234567'],
    ['912345678', 'America/Santiago', '+56912345678'], ['305 555 1234', 'America/New_York', '+13055551234'],
  ]) assert.equal(await completar(tel, zona), esperado, `${tel} desde ${zona}`);
});

test('prefijo: con + no se toca, y lo que no calza con el país queda como lo escribió', async () => {
  assert.equal(await completar('+34 612 345 678', AR), '+34612345678');
  assert.equal(await completar('0034612345678', AR), '+34612345678');
  assert.equal(await completar('2345678', AR), '2345678', 'le faltan números');
  assert.equal(await completar('1123456789', 'Europe/Madrid'), '1123456789', 'no es un celular de España');
  assert.equal(await completar('1123456789', 'Asia/Dubai'), '1123456789', 'país sin regla');
  assert.equal(await completar('1123456789', null), '1123456789', 'sin zona');
  assert.equal(await completar(null, AR), null);
});

test('prefijo: la reserva entra con el número completo, y una sin zona entra igual', async () => {
  assert.equal((await reservar(1, '1123456789', AR)).telefono, '+5491123456789');
  assert.equal((await reservar(2, '55 1234 5678', 'America/Mexico_City')).telefono, '+525512345678');
  assert.equal((await reservar(6, '912345678', 'America/Santiago')).telefono, '+56912345678', 'manda el país de la reserva, no el del negocio');
  assert.equal((await reservar(3, '+34612345678', AR)).telefono, '+34612345678');
  assert.equal((await reservar(4, '1123456780', undefined)).telefono, '1123456780');
});

test('prefijo: a quien ya estaba sin prefijo se le completa, y lo corregido a mano se respeta', async () => {
  const { contacto_id: id } = await reservar(5, '1123456781', undefined);
  await admin(db, `update llamadas set zona_lead = $1 where contacto_id = $2`, [AR, id]);
  const tel = async () => (await admin(db, 'select telefono from contactos where id = $1', [id]))[0].telefono;
  assert.equal(await tel(), '+5491123456781');
  await admin(db, `update contactos set telefono = '+34612345678' where id = $1`, [id]);
  await admin(db, `update llamadas set zona_lead = 'America/Lima' where contacto_id = $1`, [id]);
  assert.equal(await tel(), '+34612345678');

  // Lo que hace la migración con los contactos que ya estaban
  const sql = readFileSync(new URL('../../supabase/migrations/20261224001400_nucleo_prefijo_pais.sql', import.meta.url), 'utf8');
  const arreglo = sql.match(/^update public\.contactos c set[\s\S]*?;$/m)[0];
  // Se guarda sin pasar por la normalización: en un CRM de Chile, 987654321 también es un celular local y saldría con +56 antes de probar nada
  await db.exec('alter table public.contactos disable trigger normalizar');
  await admin(db, `update contactos set telefono = '987654321' where id = $1`, [id]);
  await db.exec('alter table public.contactos enable trigger normalizar');
  assert.equal(await tel(), '987654321', 'el contacto viejo tiene que quedar sin prefijo');
  await admin(db, arreglo);
  assert.equal(await tel(), '+51987654321');
});

test('prefijo: nadie llama a la función desde la web', async () => {
  await assert.rejects(v(db, ID.dueno, `select interno.completar_telefono('1123456789', 'America/Lima')`), /permission denied/);
});
