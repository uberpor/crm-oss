import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { prefijoClave } from '../../scripts/aplicar-cliente.mjs';
import { baseNueva, CLIENTE, ID, TEL, q, v, admin } from './ayuda.js';

const PREFIJO = prefijoClave(CLIENTE);

let db;
before(async () => { db = await baseNueva(); });

test('clave del conector: se muestra una vez, se guarda solo el hash y funciona', async () => {
  const k = await v(db, ID.director, `select fn_crear_clave('Mi Mac', 30)`);
  assert.match(k.clave, new RegExp(`^${PREFIJO}_[0-9a-f]{64}$`));
  assert.equal(k.prefijo, k.clave.slice(0, PREFIJO.length + 8));
  const [fila] = await admin(db, 'select * from claves_conector where id = $1', [k.id]);
  assert.equal(JSON.stringify(fila).includes(k.clave), false, 'la clave completa no queda en la tabla');
  const [h] = await admin(db, 'select hash from interno.claves_hash where clave_id = $1', [k.id]);
  assert.notEqual(h.hash, k.clave);
  const [u] = await admin(db, 'select interno.conector_usuario($1) as uid', [k.clave]);
  assert.equal(u.uid, ID.director);
  const [x] = await admin(db, `select interno.conector_usuario('falsa') as uid`);
  assert.equal(x.uid, null);
  const [uso] = await admin(db, 'select ultimo_uso_el from claves_conector where id = $1', [k.id]);
  assert.ok(uso.ultimo_uso_el);
});

test('clave: vence, se revoca y muere si se desactiva a la persona', async () => {
  const k = await v(db, ID.entrega, `select fn_crear_clave('Socia', 1)`);
  await admin(db, `update claves_conector set vence_el = now() - interval '1 second' where id = $1`, [k.id]);
  assert.equal((await admin(db, 'select interno.conector_usuario($1) as u', [k.clave]))[0].u, null, 'vencida');

  const k2 = await v(db, ID.entrega, `select fn_crear_clave('Socia 2', 10)`);
  await v(db, ID.dueno, `select fn_revocar_clave($1)`, [k2.id]); // el dueño (admin) puede revocar claves ajenas
  assert.equal((await admin(db, 'select interno.conector_usuario($1) as u', [k2.clave]))[0].u, null, 'revocada por el dueño');

  const k3 = await v(db, ID.entrega, `select fn_crear_clave('Socia 3', 10)`);
  await v(db, ID.director, `select fn_activar_usuario($1, false)`, [ID.entrega]);
  assert.equal((await admin(db, 'select interno.conector_usuario($1) as u', [k3.clave]))[0].u, null, 'persona desactivada');
  const [r] = await admin(db, 'select revocada_el from claves_conector where id = $1', [k3.id]);
  assert.ok(r.revocada_el, 'al desactivar se revocan sus claves');
  await v(db, ID.director, `select fn_activar_usuario($1, true)`, [ID.entrega]);
  assert.equal((await admin(db, 'select interno.conector_usuario($1) as u', [k3.clave]))[0].u, null, 'reactivar no revive la clave');
});

test('clave: cada uno ve las suyas; los administradores ven todas; nadie revoca las ajenas sin ser admin', async () => {
  const kn = await v(db, ID.director, `select fn_crear_clave('Nico 2', 10)`);
  const ks = await v(db, ID.entrega, `select fn_crear_clave('Socia 4', 10)`);
  const deSocia = await q(db, ID.entrega, 'select perfil_id from claves_conector');
  assert.ok(deSocia.every((k) => k.perfil_id === ID.entrega));
  const deJohn = await q(db, ID.dueno, 'select distinct perfil_id from claves_conector');
  assert.ok(deJohn.length >= 2);
  await assert.rejects(v(db, ID.entrega, `select fn_revocar_clave($1)`, [kn.id]), /tus propias/);
  await v(db, ID.entrega, `select fn_revocar_clave($1)`, [ks.id]);
  await assert.rejects(v(db, ID.director, `select fn_crear_clave('x', 400)`), /entre 1 y 365/);
});

// ---------------- Calendly ----------------
const reserva = (n, extra = {}) => ({
  uri: `https://api.calendly.com/scheduled_events/EV${n}/invitees/IN${n}`,
  email: `persona${n}@mail.com`,
  name: `Persona ${n}`,
  created_at: new Date(Date.now() - 3600e3).toISOString(),
  text_reminder_number: TEL.completo,
  questions_and_answers: [
    { question: '¿Cuál es tu Instagram?', answer: `@persona_${n}`, position: 0 },
    { question: '¿Qué te interesa?', answer: 'Programa grupal', position: 1 },
  ],
  scheduled_event: {
    uri: `https://api.calendly.com/scheduled_events/EV${n}`,
    name: 'Llamada de evaluación',
    start_time: new Date(Date.now() + 2 * 86400e3).toISOString(),
    end_time: new Date(Date.now() + 2 * 86400e3 + 30 * 60e3).toISOString(),
  },
  ...extra,
});
const aviso = async (evento, p) =>
  (await admin(db, 'select interno.calendly_evento($1, $2::jsonb) as r', [evento, JSON.stringify(p)]))[0].r;

test('Calendly: una reserva nueva crea el contacto y la llamada', async () => {
  const r = await aviso('invitee.created', reserva(1));
  assert.equal(r.ok, true);
  assert.match(r.resultado, /^agendada/);
  const [l] = await admin(db, `select * from v_llamadas where calendly_invitado_uri like '%IN1'`);
  assert.equal(l.fuente, 'calendly');
  assert.equal(l.duracion_min, 30);
  assert.equal(l.contacto_nombre, 'Persona 1');
  assert.equal(l.instagram, 'persona_1');
  assert.equal(l.telefono, TEL.completo);
  assert.equal(l.email, 'persona1@mail.com');
  assert.equal(l.closer_id, ID.dueno);
  assert.match(l.nota_agenda, /Qué te interesa\?: Programa grupal/);
  const [ev] = await admin(db, `select via, autor_id from eventos_contacto where contacto_id = $1 and tipo = 'llamada_agendada'`, [l.contacto_id]);
  assert.equal(ev.via, 'webhook');
  assert.equal(ev.autor_id, null);
});

test('Calendly: el mismo aviso dos veces no duplica', async () => {
  const r = await aviso('invitee.created', reserva(1));
  assert.match(r.resultado, /repetido/);
  assert.equal((await admin(db, `select count(*)::int as n from llamadas where calendly_invitado_uri like '%IN1'`))[0].n, 1);
});

test('Calendly: si el contacto ya existe (por correo) lo reutiliza', async () => {
  const c = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Ya existía', p_email => 'persona2@mail.com')`);
  await aviso('invitee.created', reserva(2));
  const [l] = await admin(db, `select contacto_id from llamadas where calendly_invitado_uri like '%IN2'`);
  assert.equal(l.contacto_id, c);
  const [ct] = await admin(db, 'select telefono, instagram, etapa from contactos where id = $1', [c]);
  assert.equal(ct.instagram, 'persona_2', 'completa datos que faltaban');
  assert.equal(ct.etapa, 'agendado');
});

test('Calendly: reprogramar = la vieja queda reagendada y se crea la nueva', async () => {
  await aviso('invitee.canceled', { ...reserva(1), rescheduled: true, new_invitee: 'https://api.calendly.com/x/IN1b' });
  const nueva = reserva('1b', {
    old_invitee: reserva(1).uri, email: 'persona1@mail.com',
    scheduled_event: { ...reserva(1).scheduled_event, uri: 'https://api.calendly.com/scheduled_events/EV1b',
      start_time: new Date(Date.now() + 4 * 86400e3).toISOString() },
  });
  const r = await aviso('invitee.created', nueva);
  assert.match(r.resultado, /^reagendada/);
  const [vieja] = await admin(db, `select estado, reagendada_a from llamadas where calendly_invitado_uri like '%IN1'`);
  assert.equal(vieja.estado, 'reagendada');
  const [n] = await admin(db, `select id, estado, fuente, reagendada_de from llamadas where calendly_invitado_uri like '%IN1b'`);
  assert.equal(vieja.reagendada_a, n.id);
  assert.equal(n.estado, 'agendada');
  assert.equal(n.fuente, 'calendly');
});

test('Calendly: una cancelación de verdad deja la llamada cancelada', async () => {
  const r = await aviso('invitee.canceled', { ...reserva(2), cancellation: { reason: 'Ya no viaja' } });
  assert.match(r.resultado, /^cancelada/);
  const [l] = await admin(db, `select estado, nota_resultado from llamadas where calendly_invitado_uri like '%IN2'`);
  assert.equal(l.estado, 'cancelada');
  assert.equal(l.nota_resultado, 'Cancelada en Calendly: Ya no viaja');
});

test('Calendly: si algo falla, el error queda anotado y no rompe nada', async () => {
  // misma persona con una llamada que ya pasó y nadie cargó → esa no se mueve, y el CRM no acepta dos
  const p = reserva(3);
  await aviso('invitee.created', p);
  await admin(db, `update llamadas set agendada_el = now() - interval '3 days', inicio = now() - interval '1 hour' where calendly_invitado_uri = $1`, [p.uri]);
  const r = await aviso('invitee.created', { ...reserva(4), email: p.email });
  assert.equal(r.ok, false);
  assert.match(r.error, /ya tiene una llamada agendada/);
  const [e] = await admin(db, `select error from calendly_eventos where invitado_uri like '%IN4'`);
  assert.match(e.error, /ya tiene una llamada agendada/);
  assert.equal((await admin(db, `select count(*)::int as n from llamadas where calendly_invitado_uri like '%IN4'`))[0].n, 0);
});

test('Calendly: datos raros (teléfono o Instagram inválidos) no bloquean la reserva', async () => {
  const r = await aviso('invitee.created', reserva(5, {
    text_reminder_number: 'no tengo',
    questions_and_answers: [{ question: 'Instagram', answer: 'mi insta es @@ raro!!', position: 0 }],
  }));
  assert.equal(r.ok, true);
  const [l] = await admin(db, `select instagram, telefono from v_llamadas where calendly_invitado_uri like '%IN5'`);
  assert.equal(l.instagram, null);
  assert.equal(l.telefono, null);
});

// ---------------- Zona horaria del lead ----------------
test('Zona del lead: se guarda la de la reserva, se conserva al reagendar y una rara queda SIN DATO', async () => {
  const zona = async (n) => (await admin(db, `select zona_lead from v_llamadas where calendly_invitado_uri like '%IN' || $1`, [n]))[0].zona_lead;
  assert.equal((await aviso('invitee.created', reserva('z1', { timezone: 'Europe/Madrid' }))).ok, true);
  assert.equal(await zona('z1'), 'Europe/Madrid');
  assert.equal((await aviso('invitee.created', reserva('z2', { timezone: 'Marte/Crater' }))).ok, true, 'no bloquea la reserva');
  assert.equal(await zona('z2'), null);
  assert.equal((await aviso('invitee.created', reserva('z3'))).ok, true);
  assert.equal(await zona('z3'), null);

  // Reprogramada desde otro país: vale la zona nueva
  await aviso('invitee.created', reserva('z1b', { old_invitee: reserva('z1').uri, email: 'personaz1@mail.com', timezone: 'America/New_York' }));
  assert.equal(await zona('z1b'), 'America/New_York');
  // Reagendada a mano: conserva la que tenía
  const [l] = await admin(db, `select id from llamadas where calendly_invitado_uri like '%INz1b'`);
  const nueva = (await admin(db, `select interno.reagendar($1, now() + interval '6 days', 'a mano', null, null, now()) as id`, [l.id]))[0].id;
  assert.equal((await admin(db, 'select zona_lead from v_llamadas where id = $1', [nueva]))[0].zona_lead, 'America/New_York');
  await assert.rejects(v(db, ID.dueno, `update llamadas set zona_lead = 'UTC' where id = $1`, [nueva]), /permission denied/);
});
