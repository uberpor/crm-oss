// Lo que decidió Nicolás después del ataque (24/12/2026; ATAQUE.md, decisiones 1 a 7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admin, baseNueva, enHoras, hoyLocal, ID, q, sumarDias, v } from './ayuda.js';
import { crearManejador } from '../../supabase/functions/admin-usuarios/core.ts';
import { alcanzaRol } from '../../web/src/leads.ts';

const HOY = hoyLocal();
const mesAntes = (n) => { const d = new Date(`${HOY.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
const contacto = (db, nombre, email = null) => v(db, ID.dueno, 'select fn_crear_contacto(p_nombre => $1, p_email => $2)', [nombre, email]);
const vender = (db, c, cuotas, fecha = HOY) => v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', $2, $3::jsonb, $4::date, null, $5, $6)`,
  [c, cuotas.reduce((s, x) => s + x.monto, 0), JSON.stringify(cuotas), fecha, ID.closer, ID.setter]);
const pagada = (monto, fecha) => ({ monto, vence_el: fecha, pagado: true, pagado_el: fecha });

let n = 0;
const reserva = (email, horas, extra = {}) => ({
  uri: `https://api.calendly.com/x/DEC${++n}`, name: 'Lead', email, created_at: new Date(Date.now() - 60_000 + n * 1000).toISOString(), questions_and_answers: [],
  scheduled_event: { uri: `https://api.calendly.com/e/DEC${n}`, start_time: enHoras(horas), end_time: enHoras(horas + 1), name: 'Llamada' }, ...extra,
});
const aviso = async (db, evento, p) => (await admin(db, 'select interno.calendly_evento($1, $2::text::jsonb) as r', [evento, JSON.stringify(p)]))[0].r;
const llamadas = (db, email) => admin(db, `select l.estado, l.inicio, l.calendly_invitado_uri as uri, l.duracion_min, l.nota_agenda from llamadas l join contactos c on c.id = l.contacto_id where c.email = $1 order by l.agendada_el, l.inicio`, [email]);

test('decisiones 1 y 7: nadie crea un enlace ni da un rol con más permisos que los suyos', async () => {
  const db = await baseNueva();
  const permisos = Object.fromEntries((await admin(db, 'select rol::text, ve_plata, opera, cobra, administra from permisos_rol')).map((r) => [r.rol, r]));
  const roles = Object.keys(permisos);
  const perfil = async (id) => (await admin(db, 'select p.nombre, p.email, p.rol::text as rol, p.activo, r.administra from perfiles p join permisos_rol r using (rol) where p.id = $1', [id]))[0] ?? null;
  let generados = 0;
  const pedir = (quien, cuerpo) => crearManejador({
    sitios: ['http://crm.test'], quienLlama: async () => quien, perfil, perfilPorEmail: async () => null, roles: async () => roles, usuarios: async () => [],
    exigirAlcance: async (l, rol) => { await db.query('select interno.exigir_alcance($1, $2)', [l, rol]); },
    crearPerfil: async () => {}, generarEnlace: async () => { generados++; return { id: ID.setter, hash: 'h' }; },
    anotarEnlace: async (l, id) => { await db.query('select interno.anotar_enlace($1, $2)', [l, id]); },
  })(new Request('http://crm.test', { method: 'POST', headers: { authorization: 'Bearer x' }, body: JSON.stringify({ sitio: 'http://crm.test', ...cuerpo }) }));

  const admins = roles.filter((r) => ID[r] && permisos[r].administra);
  assert.ok(admins.includes('dueno'));
  for (const yo of admins) {
    for (const otro of roles.filter((r) => ID[r] && r !== yo)) {
      const puede = alcanzaRol(yo, otro, permisos); // lo que muestra la web tiene que coincidir con lo que deja la base
      const caso = `${yo} → ${otro}`;
      const antes = generados;
      const enlace = await pedir(ID[yo], { accion: 'enlace_acceso', perfil_id: ID[otro] });
      assert.equal(enlace.status, puede ? 200 : 403, `enlace ${caso}`);
      assert.equal(generados - antes, puede ? 1 : 0, `frenado antes de generar nada: ${caso}`);
      assert.equal((await pedir(ID[yo], { accion: 'invitar', email: 'n@mail.com', nombre: 'N', rol: otro })).status, puede ? 200 : 403, `invitar ${caso}`);
      const quien = Object.entries(ID).find(([r, id]) => roles.includes(r) && !['dueno', yo, otro].includes(r) && id)?.[1];
      if (!quien) continue;
      const cambiar = v(db, ID[yo], 'select fn_cambiar_rol($1, $2)', [quien, otro]);
      if (puede) await cambiar; else await assert.rejects(cambiar, /Solo un dueño|Pídeselo a un dueño/, `rol ${caso}`);
      await admin(db, 'update perfiles set rol = $2::rol_usuario where id = $1', [quien, Object.entries(ID).find(([, id]) => id === quien)[0]]);
    }
  }
  assert.equal(alcanzaRol('dueno', 'dueno', permisos), true);
  assert.equal(alcanzaRol('director', 'dueno', permisos), false, 'con los mismos permisos, el dueño igual es solo de los dueños');
  assert.equal(alcanzaRol('sistemas', 'director', permisos), false, 'el director cobra y sistemas no');
});

test('decisión 3: quien reserva otra vez sin cancelar queda con la hora nueva', async () => {
  const db = await baseNueva();
  const [uno, dos] = [reserva('doble@mail.com', 48), reserva('doble@mail.com', 72, { questions_and_answers: [{ question: '¿A qué te dedicas?', answer: 'Canto', position: 0 }] })];
  await aviso(db, 'invitee.created', uno);
  assert.match((await aviso(db, 'invitee.created', dos)).resultado, /^reagendada: [0-9a-f-]{36} \(reservó otra vez\)$/);
  let l = await llamadas(db, 'doble@mail.com');
  assert.deepEqual(l.map((x) => x.estado), ['reagendada', 'agendada']);
  assert.equal(l[1].uri, dos.uri);
  assert.equal(l[1].duracion_min, 60);
  assert.match(l[1].nota_agenda, /^Reservó otra vez sin cancelar la anterior · .*Canto/);
  // Cancelar la vieja en Calendly no toca la nueva; cancelar la nueva sí
  assert.match((await aviso(db, 'invitee.canceled', uno)).resultado, /ignorado/);
  assert.equal((await llamadas(db, 'doble@mail.com'))[1].estado, 'agendada');
  assert.match((await aviso(db, 'invitee.canceled', dos)).resultado, /^cancelada/);

  // Si llegan al revés, manda la que se hizo después
  const [vieja, nueva] = [reserva('orden@mail.com', 48), reserva('orden@mail.com', 96)];
  await aviso(db, 'invitee.created', nueva);
  assert.match((await aviso(db, 'invitee.created', vieja)).resultado, /hecha después/);
  l = await llamadas(db, 'orden@mail.com');
  assert.deepEqual(l.map((x) => [x.estado, x.uri]), [['agendada', nueva.uri]]);

  // Una cargada a mano a la misma hora no se duplica: queda unida a la reserva, y cancelarla ahí la cancela
  const c = await contacto(db, 'Mano', 'mano@mail.com');
  const p = reserva('mano@mail.com', 50);
  await v(db, ID.setter, 'select fn_agendar_llamada($1, $2)', [c, p.scheduled_event.start_time]);
  assert.match((await aviso(db, 'invitee.created', p)).resultado, /^ya estaba agendada a esa hora/);
  assert.equal((await llamadas(db, 'mano@mail.com')).length, 1);
  assert.match((await aviso(db, 'invitee.canceled', p)).resultado, /^cancelada/);
});

test('decisión 3: una llamada que ya pasó sin resultado no se mueve: la reserva nueva queda como error, a la vista', async () => {
  const db = await baseNueva();
  await aviso(db, 'invitee.created', reserva('paso@mail.com', 48));
  await admin(db, `update llamadas set agendada_el = now() - interval '3 days', inicio = now() - interval '1 hour'`);
  const r = await aviso(db, 'invitee.created', reserva('paso@mail.com', 72));
  assert.equal(r.ok, false);
  assert.match(r.error, /ya tiene una llamada agendada/);
  assert.deepEqual((await llamadas(db, 'paso@mail.com')).map((x) => x.estado), ['agendada']);
});

test('decisión 4: un mes cerrado no acepta ventas nuevas; si se reabre, sí', async () => {
  const db = await baseNueva();
  const mes = mesAntes(1);
  const c = await contacto(db, 'Tarde');
  await v(db, ID.dueno, 'select fn_cerrar_mes($1::date)', [mes]);
  await assert.rejects(vender(db, c, [{ monto: 900, vence_el: HOY }], mes), /está cerrado/);
  assert.equal((await admin(db, 'select count(*)::int as n from ventas'))[0].n, 0);
  await v(db, ID.dueno, `select fn_reabrir_mes($1::date, 'Faltaba una venta')`, [mes]);
  await vender(db, c, [{ monto: 900, vence_el: HOY }], mes);
});

test('decisión 5: un reembolso descuenta el % que se pagó al cobrar', async () => {
  const db = await baseNueva();
  await admin(db, 'delete from reglas_comision');
  const [antes, ahora] = [mesAntes(1), mesAntes(0)];
  const regla = (pct, desde) => admin(db, `insert into reglas_comision (beneficiario_id, sobre, pct, descuenta_reembolsos, vigente_desde) values ($1, 'closer', $2, true, $3)`, [ID.closer, pct, desde]);
  await regla(10, antes); await regla(20, ahora);
  const total = async (desde = antes) => { const [r] = await q(db, ID.dueno, 'select comision, comision_descontada from fn_comision($1::date, $2::date) where beneficiario_id = $3', [desde, HOY, ID.closer]); return [Number(r.comision), Number(r.comision_descontada)]; };
  const cerca = (a, b, m) => assert.ok(Math.abs(a - b) <= 0.02, `${m}: ${a} y se esperaba ${b}`);

  const uno = await vender(db, await contacto(db, 'Uno'), [pagada(1000, antes)], antes);
  cerca((await total())[0], 100, 'cobrada al 10 %');
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 1000, 'Se arrepintió')`, [uno]);
  cerca((await total())[0], 0, 'devuelta entera: ni a favor ni en contra');

  // Dos cuotas a distinto %: devolver todo devuelve lo pagado; devolver la mitad, la mitad
  const dos = await vender(db, await contacto(db, 'Dos'), [pagada(1000, antes), pagada(1000, ahora)], antes);
  cerca((await total())[0], 300, 'mil al 10 % y mil al 20 %');
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 1000, 'Parte')`, [dos]);
  cerca((await total())[0], 150, 'devuelta la mitad');
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 1000, 'El resto', null, 'efectivo')`, [dos]).catch(async () => {
    await admin(db, `update reembolsos set registrado_el = registrado_el - interval '10 minutes'`); // el freno de repetidos, probado en 19_ataque
    await v(db, ID.dueno, `select fn_registrar_reembolso($1, 1000, 'El resto')`, [dos]);
  });
  cerca((await total())[0], 0, 'devuelta entera');

  // Los que ya estaban registrados antes del cambio siguen contando como antes
  await admin(db, 'update reembolsos set comision_del_cobro = false');
  cerca((await total())[1], 600, 'los de antes: 3.000 devueltos al 20 % vigente ese día');
});

test('decisión 6: setter y closer no ven por qué se canceló o se devolvió; quien ve la plata sí', async () => {
  const db = await baseNueva();
  const a = await contacto(db, 'Cancela');
  await v(db, ID.dueno, `select fn_cancelar_venta($1, 'MOTIVO-PRIVADO-1')`, [await vender(db, a, [pagada(500, HOY), { monto: 500, vence_el: sumarDias(HOY, 30) }])]);
  const b = await contacto(db, 'Devuelve');
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 700, 'MOTIVO-PRIVADO-2')`, [await vender(db, b, [pagada(700, HOY)])]);
  const linea = async (quien) => JSON.stringify(await q(db, quien, 'select * from eventos_contacto'));
  for (const quien of [ID.setter, ID.closer]) {
    const t = await linea(quien);
    assert.doesNotMatch(t, /MOTIVO-PRIVADO/);
    assert.match(t, /Venta cancelada/); assert.match(t, /Reembolso total/);
  }
  const t = await linea(ID.dueno);
  assert.match(t, /MOTIVO-PRIVADO-1/); assert.match(t, /MOTIVO-PRIVADO-2/);
});
