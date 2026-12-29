// Fathom: cada grabación va a su llamada; lo dudoso lo decide una persona y lo personal no se guarda.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { admin, baseNueva, ID, q, v } from './ayuda.js';

let db;
let n = 1000;
before(async () => { db = await baseNueva(); });
const en = (horas) => new Date(Math.floor(Date.now() / 60e3) * 60e3 + horas * 3600e3).toISOString();
async function llamada(correo, horas) {
  const c = await v(db, ID.setter, 'select fn_crear_contacto(p_nombre => $1, p_email => $2)', [`Lead ${correo}`, correo]);
  return v(db, ID.setter, 'select fn_agendar_llamada($1, $2::timestamptz, p_agendada_el => $2::timestamptz - interval \'1 day\')', [c, en(horas)]);
}
const aviso = (correos, horas, extra = {}) => ({
  recording_id: ++n, title: 'Prueba y Dany', meeting_title: 'Prueba y Dany', share_url: `https://fathom.video/share/s${n}`,
  scheduled_start_time: en(horas), recording_start_time: en(horas + 0.05), recorded_by: { email: 'dany@mail.com' },
  calendar_invitees: [...correos, 'dany@mail.com'].map((email) => ({ email })), ...extra });
const recibir = async (p) => (await admin(db, 'select interno.fathom_evento($1::jsonb) as r', [JSON.stringify(p)]))[0].r.resultado;
const url = async (id) => (await admin(db, 'select grabacion_url from llamadas where id = $1', [id]))[0].grabacion_url;
const fila = async (id) => (await admin(db, 'select * from grabaciones_fathom where id = $1', [id]))[0];

test('correo y hora coinciden: el link queda en su llamada, sin cambiar el estado, y el aviso repetido no hace nada', async () => {
  const l = await llamada('ana@mail.com', -2);
  const p = aviso(['ANA@mail.com'], -2);
  assert.equal(await recibir(p), `asignada: ${l}`);
  assert.equal(await url(l), p.share_url);
  assert.equal((await admin(db, 'select estado::text from llamadas where id = $1', [l]))[0].estado, 'agendada', 'el resultado lo carga una persona');
  assert.match(await recibir(p), /^repetida/);
  const otra = aviso(['ana@mail.com'], -2);
  assert.match(await recibir(otra), /ya tenía otra grabación/);
  assert.equal(await url(l), p.share_url, 'no pisa la que ya estaba');
  assert.equal((await fila(otra.recording_id)).sugerida_id, l);
});

test('una reunión que no es del CRM: no se guarda ni título, ni link, ni invitados', async () => {
  const p = aviso(['familia@mail.com'], -50);
  assert.match(await recibir(p), /^ignorada/);
  const g = await fila(p.recording_id);
  assert.equal(g.estado, 'ignorada');
  assert.deepEqual([g.titulo, g.url, g.inicio, g.invitados], [null, null, null, []]);
  const rastro = await admin(db, `select despues::text as t from auditoria where tabla = 'grabaciones_fathom' and registro_id = $1`, [String(p.recording_id)]);
  assert.doesNotMatch(rastro.map((x) => x.t).join(), /familia|Prueba y Dany|fathom\.video/);
});

test('coincide la hora pero no el correo: se sugiere, no se asigna; quien administra la asigna', async () => {
  const l = await llamada('beto@mail.com', -80);
  const p = aviso(['otro-correo@mail.com'], -80);
  assert.match(await recibir(p), /^sin asignar: Coincide la hora/);
  assert.equal(await url(l), null);
  assert.equal((await fila(p.recording_id)).sugerida_id, l);
  for (const u of [ID.setter, ID.closer]) {
    assert.equal((await q(db, u, 'select * from grabaciones_fathom')).length, 0, 'solo la ve quien administra');
    await assert.rejects(v(db, u, 'select fn_asignar_grabacion($1, $2)', [p.recording_id, l]), /Solo quien administra/);
    await assert.rejects(v(db, u, 'select fn_descartar_grabacion($1)', [p.recording_id]), /Solo quien administra/);
  }
  await v(db, ID.director, 'select fn_asignar_grabacion($1, $2)', [p.recording_id, l]);
  assert.equal(await url(l), p.share_url);
  const g = await fila(p.recording_id);
  assert.equal(g.resuelta_por, ID.director);
  assert.deepEqual(g.invitados, []);
  await assert.rejects(v(db, ID.director, 'select fn_asignar_grabacion($1, $2)', [p.recording_id, l]), /ya no está pendiente/);
});

test('contacto conocido sin llamada cerca: queda sin asignar y, al descartarla, se borran sus datos', async () => {
  await llamada('cata@mail.com', -120);
  const p = aviso(['cata@mail.com'], -200);
  assert.match(await recibir(p), /^sin asignar: Es de un contacto/);
  await assert.rejects(v(db, ID.director, 'select fn_asignar_grabacion($1, $2)', [p.recording_id, (await admin(db, 'select id from llamadas where grabacion_url is not null limit 1'))[0].id]), /ya tiene una grabación/);
  await v(db, ID.director, 'select fn_descartar_grabacion($1)', [p.recording_id]);
  const g = await fila(p.recording_id);
  assert.deepEqual([g.estado, g.titulo, g.url, g.invitados], ['descartada', null, null, []]);
});

test('dos personas invitadas con llamada a esa hora: no elige', async () => {
  const a = await llamada('dora@mail.com', -300);
  const b = await llamada('eva@mail.com', -300);
  assert.match(await recibir(aviso(['dora@mail.com', 'eva@mail.com'], -300)), /más de una llamada/);
  assert.deepEqual([await url(a), await url(b)], [null, null]);
});

test('avisos raros: sin hora, con otro link o sin invitados no rompen nada', async () => {
  assert.match(await recibir(aviso([], -400, { share_url: 'https://malo.example/x' })), /^ignorada/);
  assert.match(await recibir(aviso([], -400, { scheduled_start_time: null, recording_start_time: null })), /^ignorada/);
  assert.match(await recibir(aviso([], -400, { calendar_invitees: null })), /^ignorada/);
});
