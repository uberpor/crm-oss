// Atribución (UTM) y scoring automático de la aplicación (15/12/2026).
// El scoring de cada cliente sale de cliente.json; aquí se usa uno fijo para que las cuentas no dependan del cliente.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, CLIENTE, ID, TEL, q, v, admin } from './ayuda.js';

const SCORING = {
  niveles: { A: 7, B: 5, C: 3 },
  preguntas: [
    { nombre: 'Ocupación', pregunta: 'dedica|ocupacion', capa: 'calificacion',
      reglas: [{ si: 'desemplead', puntos: -5 }, { si: 'empresari|dueno', puntos: 4 }, { si: '.', puntos: 1 }] },
    { nombre: 'Inversión', pregunta: 'invert|inversion', capa: 'calificacion',
      reglas: [{ si: 'no puedo', puntos: -10 }],
      montos: [{ desde: 1500, puntos: 5 }, { desde: 500, puntos: 2 }, { desde: 0, puntos: -5 }] },
    { nombre: 'Urgencia', pregunta: 'cuando|empezar', capa: 'intencion',
      reglas: [{ si: 'lo antes posible|esta semana', puntos: 5 }, { si: 'en un mes', puntos: -2 }, { si: 'buscando informacion', puntos: -5 }] },
    { nombre: 'Costo de no cambiar', pregunta: 'no haces nada', capa: 'intencion',
      reglas: [{ si: 'nada|no me afecta', puntos: -3 }], largo: [{ desde: 100, puntos: 3 }, { desde: 30, puntos: 1 }] },
  ],
  puertas: [
    { pregunta: 'cuando|empezar', si: 'en un mes', maximo: 'B', motivo: 'Empieza en un mes' },
    { pregunta: 'no haces nada', largo_menor: 30, maximo: 'B', motivo: 'Respuesta corta' },
    { pregunta: 'invert|inversion', si: 'no puedo', maximo: 'frio', motivo: 'No puede invertir' },
  ],
  banderas: [{ pregunta: 'decidir', si: '^si', texto: 'Decide con alguien más' }],
};
const PATRON = '(^|[^a-z])(paid|cpc|ads?)([^a-z]|$)';

const resp = (obj) => Object.entries(obj).map(([pregunta, respuesta]) => ({ pregunta, respuesta }));
const LARGA = 'Si sigo igual voy a perder clientes, el negocio va a seguir estancado y no voy a poder crecer este año ni el siguiente.';

let db;
let contacto = 0;
const nuevoContacto = async () => v(db, ID.setter, `select fn_crear_contacto(p_nombre => $1)`, [`Lead ${++contacto}`]);
const aplicar = (uid, c, respuestas) => v(db, uid, 'select fn_guardar_aplicacion($1, $2::jsonb)', [c, JSON.stringify(respuestas)]);
const aplicacion = async (c) => (await admin(db, 'select * from aplicaciones where contacto_id = $1', [c]))[0];

before(async () => {
  db = await baseNueva();
  await v(db, ID.director, 'select fn_guardar_reglas_leads($1::jsonb, $2)', [JSON.stringify(SCORING), PATRON]);
});

test('el scoring inicial sale de cliente.json y es válido', async () => {
  const fresca = await baseNueva();
  const [r] = await admin(fresca, 'select scoring, patron_pagado from reglas_leads');
  assert.deepEqual(r.scoring, CLIENTE.scoring ?? {});
  assert.equal(r.patron_pagado, CLIENTE.atribucion?.pagado ?? r.patron_pagado);
  assert.equal((await admin(fresca, 'select interno.revisar_scoring(scoring) as p from reglas_leads'))[0].p, null);
});

test('scoring: un lead ideal es A, con las dos capas de 0 a 10 y el detalle por pregunta', async () => {
  const c = await nuevoContacto();
  const r = await aplicar(ID.setter, c, resp({
    '¿A qué te dedicas?': 'Soy empresario', '¿Cuánto puedes invertir?': 'Entre US$ 1.000 y 2.000',
    '¿Cuándo quieres empezar?': 'Lo antes posible', '¿Qué pasa si no haces nada?': LARGA,
    '¿Cuál es tu Instagram?': '@lead',
  }));
  assert.equal(r.nivel, 'A');
  assert.equal(Number(r.calificacion), 10);
  assert.equal(Number(r.intencion), 10);
  assert.equal(Number(r.promedio), 10);
  assert.deepEqual(r.detalle.map((d) => [d.nombre, Number(d.puntos)]),
    [['Ocupación', 4], ['Inversión', 5], ['Urgencia', 5], ['Costo de no cambiar', 3]]);
  const a = await aplicacion(c);
  assert.equal(a.nivel, 'A');
  assert.equal(a.via, 'manual');
  assert.equal(a.respuestas.length, 5, 'guarda todas las respuestas, también las de contacto');
});

test('scoring: la primera regla que calza gana, los montos se leen del texto y el largo cuenta', async () => {
  const c = await nuevoContacto();
  const r = await aplicar(ID.setter, c, resp({
    'Ocupación': 'Profesional independiente', 'Inversión': 'Unos 600 dólares',
    '¿Cuándo empezar?': 'Esta semana', '¿Qué pasa si no haces nada?': 'Pierdo plata y tiempo, sigo estancado.',
  }));
  assert.deepEqual(r.detalle.map((d) => Number(d.puntos)), [1, 2, 5, 1]);
  // calificación: (1+2) sobre el rango [-15, 9] → (3+15)/24·10 = 7.5 · intención: (5+1) sobre [-8, 8] → 14/16·10 = 8.8
  assert.equal(Number(r.calificacion), 7.5);
  assert.equal(Number(r.intencion), 8.8);
  assert.equal(r.nivel, 'A');
  const k = await aplicar(ID.setter, await nuevoContacto(), resp({ 'Inversión': '2k', 'Ocupación': 'Dueño de una tienda' }));
  assert.deepEqual(k.detalle.map((d) => Number(d.puntos)), [4, 5], '«2k» son 2.000 y «Dueño» sin tilde calza con dueno');
  assert.equal(k.intencion, null, 'sin preguntas de intención, esa capa queda SIN DATO');
  assert.equal(k.nivel, 'A');
});

test('scoring: las puertas bajan el nivel (y dicen si tuvieron efecto) y las banderas se anotan', async () => {
  const c = await nuevoContacto();
  const r = await aplicar(ID.setter, c, resp({
    'Ocupación': 'Empresario', 'Inversión': '2000', '¿Cuándo empezar?': 'En un mes',
    '¿Qué pasa si no haces nada?': LARGA, '¿Tienes que decidir con alguien?': 'Sí, con mi socio',
  }));
  assert.equal(r.nivel, 'B', 'A por puntaje, pero empieza en un mes: máximo B');
  assert.deepEqual(r.puertas, [{ motivo: 'Empieza en un mes', maximo: 'B', efecto: true }]);
  assert.deepEqual(r.banderas, ['Decide con alguien más']);

  const frio = await aplicar(ID.setter, await nuevoContacto(), resp({ 'Ocupación': 'Empresario', 'Inversión': 'No puedo invertir ahora' }));
  assert.equal(frio.nivel, 'frio');
  assert.equal(frio.puertas[0].motivo, 'No puede invertir');

  const sinEfecto = await aplicar(ID.setter, await nuevoContacto(), resp({ 'Ocupación': 'Desempleado', 'Inversión': '100', '¿Qué pasa si no haces nada?': 'Nada' }));
  assert.equal(sinEfecto.nivel, 'frio');
  assert.deepEqual(sinEfecto.puertas, [{ motivo: 'Respuesta corta', maximo: 'B', efecto: false }]);
});

test('scoring: sin respuestas que puntúen el nivel queda SIN DATO, nunca frío', async () => {
  const r = await aplicar(ID.setter, await nuevoContacto(), resp({ '¿Cuál es tu Instagram?': '@nadie' }));
  assert.equal(r.nivel, null);
  assert.equal(r.promedio, null);
});

test('aplicación: la carga quien opera; nadie escribe la tabla directo ni la ve sin ser del equipo', async () => {
  const c = await nuevoContacto();
  await assert.rejects(aplicar(ID.entrega, c, resp({ 'Ocupación': 'x' })), /permiso/);
  await assert.rejects(aplicar(ID.setter, c, []), /respuestas/);
  await assert.rejects(aplicar(ID.setter, '00000000-0000-4000-8000-0000000000aa', resp({ a: 'b' })), /contacto/);
  await aplicar(ID.closer, c, resp({ 'Ocupación': 'Empresario' }));
  await assert.rejects(q(db, ID.director, `update aplicaciones set nivel = 'A' where contacto_id = $1`, [c]), /permission denied/);
  await assert.rejects(q(db, ID.director, `insert into aplicaciones (contacto_id, respuestas) values ($1, '[]')`, [c]), /permission denied/);
  assert.equal((await q(db, ID.entrega, 'select nivel from aplicaciones where contacto_id = $1', [c])).length, 1, 'todo el equipo la lee');
  assert.equal((await q(db, ID.extrano, 'select * from aplicaciones')).length, 0);
  const [e] = await q(db, ID.setter, `select detalle from eventos_contacto where contacto_id = $1 and tipo = 'aplicacion'`, [c]);
  assert.ok(e, 'queda en la línea de tiempo y la ve quien no ve la plata');
  const [vc] = await q(db, ID.setter, 'select nivel, nivel_promedio from v_contactos where id = $1', [c]);
  assert.equal(vc.nivel, 'A');
});

test('reglas: solo un administrador las cambia, se validan y se recalcula todo', async () => {
  const c = await nuevoContacto();
  await aplicar(ID.setter, c, resp({ 'Ocupación': 'Empresario', 'Inversión': '600' }));
  assert.equal((await aplicacion(c)).nivel, 'A');
  await assert.rejects(v(db, ID.setter, 'select fn_guardar_reglas_leads($1::jsonb, $2)', [JSON.stringify(SCORING), PATRON]), /administrador/);
  const malo = (cambio) => { const s = structuredClone(SCORING); cambio(s); return v(db, ID.director, 'select fn_guardar_reglas_leads($1::jsonb, $2)', [JSON.stringify(s), PATRON]); };
  await assert.rejects(malo((s) => { s.preguntas[0].pregunta = 'ocupación'; }), /sin tildes/);
  await assert.rejects(malo((s) => { s.preguntas[0].reglas[0].si = '(sin cerrar'; }), /patrón/);
  await assert.rejects(malo((s) => { s.niveles = { A: 3, B: 5, C: 1 }; }), /A > B > C/);
  await assert.rejects(malo((s) => { s.preguntas[0].capa = 'otra'; }), /capa/);
  await assert.rejects(malo((s) => { s.puertas[0].maximo = 'D'; }), /máximo/);
  await assert.rejects(malo((s) => { s.preguntas[1].montos[0].puntos = 500; }), /puntos/);
  await assert.rejects(v(db, ID.director, 'select fn_guardar_reglas_leads($1::jsonb, $2)', [JSON.stringify(SCORING), '(malo']), /patrón/);

  const exigente = structuredClone(SCORING);
  exigente.niveles = { A: 9.9, B: 9.5, C: 9 };
  const n = await v(db, ID.director, 'select fn_guardar_reglas_leads($1::jsonb, $2)', [JSON.stringify(exigente), PATRON]);
  assert.ok(n >= 1, 'devuelve cuántas aplicaciones recalculó');
  assert.equal((await aplicacion(c)).nivel, 'frio', 'con niveles más exigentes, el mismo lead baja');
  const [h] = await admin(db, `select via from auditoria where tabla = 'reglas_leads' order by id desc limit 1`);
  assert.ok(h, 'el cambio de reglas queda en el historial');
  await v(db, ID.director, 'select fn_guardar_reglas_leads($1::jsonb, $2)', [JSON.stringify(SCORING), PATRON]);
  assert.equal((await aplicacion(c)).nivel, 'A');
});

// ---------------- Calendly: atribución y aplicación ----------------
let n = 100;
const reserva = (extra = {}, respuestas = null) => {
  n++;
  return {
    uri: `https://api.calendly.com/scheduled_events/EV${n}/invitees/IN${n}`,
    email: `lead${n}@mail.com`, name: `Lead Calendly ${n}`,
    created_at: new Date(Date.now() - 3600e3).toISOString(),
    text_reminder_number: TEL.completo,
    questions_and_answers: respuestas ?? [
      { question: '¿A qué te dedicas?', answer: 'Empresario', position: 0 },
      { question: '¿Cuánto puedes invertir?', answer: '1.500 dólares', position: 1 },
      { question: '¿Cuándo quieres empezar?', answer: 'Lo antes posible', position: 2 },
    ],
    scheduled_event: {
      uri: `https://api.calendly.com/scheduled_events/EV${n}`, name: 'Llamada',
      start_time: new Date(Date.now() + 2 * 86400e3).toISOString(),
      end_time: new Date(Date.now() + 2 * 86400e3 + 30 * 60e3).toISOString(),
    },
    ...extra,
  };
};
const aviso = async (p) => (await admin(db, `select interno.calendly_evento('invitee.created', $1::jsonb) as r`, [JSON.stringify(p)]))[0].r;
const cancelar = (p) => admin(db, `select interno.calendly_evento('invitee.canceled', $1::jsonb)`, [JSON.stringify({ uri: p.uri })]);
const contactoDe = async (p) => (await admin(db, 'select * from contactos where email = $1', [p.email]))[0];

test('Calendly: los UTM de la reserva quedan en el contacto y un anuncio cuenta como pagado', async () => {
  const p = reserva({ tracking: { utm_source: 'ig', utm_medium: 'paid', utm_campaign: 'Webinar dic', utm_content: 'AD8 reel', utm_term: 'Instagram_Reels' } });
  assert.match((await aviso(p)).resultado, /^agendada/);
  const c = await contactoDe(p);
  assert.equal(c.origen, 'pagado');
  assert.equal(c.fuente, 'anuncio');
  assert.deepEqual([c.utm_source, c.utm_medium, c.utm_campaign, c.utm_content, c.utm_term], ['ig', 'paid', 'Webinar dic', 'AD8 reel', 'Instagram_Reels']);
  const a = await aplicacion(c.id);
  assert.equal(a.via, 'calendly');
  assert.equal(a.nivel, 'A');
  assert.deepEqual(a.respuestas.map((x) => x.pregunta), ['¿A qué te dedicas?', '¿Cuánto puedes invertir?', '¿Cuándo quieres empezar?']);
});

test('Calendly: con UTM que no son de pauta es orgánico; sin UTM queda SIN DATO; la primera atribución no se pisa', async () => {
  const org = reserva({ tracking: { utm_source: 'instagram', utm_medium: 'link-in-bio' } });
  await aviso(org);
  assert.equal((await contactoDe(org)).origen, 'organico');
  assert.equal((await contactoDe(org)).fuente, 'calendly');

  const sin = reserva({ tracking: { utm_source: null, utm_campaign: '' } });
  await aviso(sin);
  assert.equal((await contactoDe(sin)).origen, null);

  // cancela y vuelve a agendar (misma persona, otra reserva) desde un anuncio: la atribución original se queda
  await cancelar(org);
  await cancelar(sin);
  const otra = reserva({ email: org.email, tracking: { utm_source: 'fb', utm_medium: 'cpc', utm_content: 'AD2' } });
  assert.match((await aviso(otra)).resultado, /^agendada/);
  const c = await contactoDe(org);
  assert.equal(c.origen, 'organico');
  assert.equal(c.utm_content, null);
  // y la que no tenía atribución la toma
  assert.match((await aviso(reserva({ email: sin.email, tracking: { utm_source: 'fb', utm_medium: 'cpc', utm_content: 'AD2' } }))).resultado, /^agendada/);
  const s = await contactoDe(sin);
  assert.equal(s.origen, 'pagado');
  assert.equal(s.utm_content, 'AD2');
});

test('Calendly: si el scoring falla, la reserva igual se guarda', async () => {
  const [r0] = await admin(db, 'select scoring from reglas_leads');
  // una configuración rota que se coló sin pasar por fn_guardar_reglas_leads
  await admin(db, `update reglas_leads set scoring = jsonb_set(scoring, '{preguntas,0,reglas,0,si}', '"(roto"')`);
  const p = reserva();
  assert.match((await aviso(p)).resultado, /^agendada/);
  const c = await contactoDe(p);
  assert.equal((await admin(db, `select count(*)::int as n from llamadas where contacto_id = $1`, [c.id]))[0].n, 1);
  const a = await aplicacion(c.id);
  assert.equal(a.nivel, null);
  assert.ok(a.resultado.error, 'el error queda anotado en la aplicación');
  await admin(db, 'update reglas_leads set scoring = $1::jsonb', [JSON.stringify(r0.scoring)]);
});

test('atribución: los contactos editan origen y UTM a mano, con límites', async () => {
  const c = await nuevoContacto();
  await q(db, ID.setter, `update contactos set origen = 'pagado', utm_campaign = 'Campaña manual' where id = $1`, [c]);
  assert.equal((await admin(db, 'select origen from contactos where id = $1', [c]))[0].origen, 'pagado');
  await assert.rejects(q(db, ID.setter, `update contactos set origen = 'otro' where id = $1`, [c]), /origen_check/);
});

test('fn_atribucion: por origen, campaña y anuncio, con el embudo; el cash solo para quien ve la plata', async () => {
  const fresca = db;
  const filas = await v(fresca, ID.director, 'select fn_atribucion(current_date - 1, current_date + 1)');
  const ad8 = filas.find((f) => f.anuncio === 'AD8 reel');
  assert.equal(ad8.origen, 'pagado');
  assert.equal(ad8.campana, 'Webinar dic');
  assert.equal(ad8.contactos, 1);
  assert.equal(ad8.agendaron, 1);
  assert.equal(ad8.asistieron, 0);
  assert.equal(ad8.clientes, 0);
  assert.equal(ad8.nivel_a, 1);
  assert.equal(Number(ad8.cash_cobrado), 0, 'quien ve la plata ve 0 de verdad');
  const sinDato = filas.find((f) => f.origen === null);
  assert.ok(sinDato && sinDato.contactos > 0, 'los que no tienen UTM salen aparte, como SIN DATO');
  const delCloser = await v(fresca, ID.closer, 'select fn_atribucion(current_date - 1, current_date + 1)');
  assert.ok(delCloser.every((f) => f.cash_cobrado === null), 'quien no ve la plata recibe SIN DATO, no cero');
  await assert.rejects(v(fresca, ID.director, 'select fn_atribucion(current_date, current_date - 1)'), /anterior/);
  await assert.rejects(v(fresca, ID.extrano, 'select fn_atribucion()'), /acceso/);
});

test('las funciones nuevas no se pueden llamar sin sesión', async () => {
  const abiertas = await admin(db, `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fn_guardar_aplicacion', 'fn_guardar_reglas_leads', 'fn_recalcular_niveles', 'fn_atribucion')
      and has_function_privilege('anon', p.oid, 'execute')`);
  assert.deepEqual(abiertas, []);
});

test('respaldo: las aplicaciones y las reglas vigentes vuelven igual', async () => {
  const r = (await admin(db, 'select interno.exportar() as r'))[0].r;
  assert.ok(r.conteo.aplicaciones > 0 && r.conteo.reglas_leads === 1);
  const otra = await baseNueva({ usuarios: false });
  for (const p of r.tablas.perfiles) await otra.query('insert into auth.users (id, email) values ($1, $2)', [p.id, p.email]);
  await admin(otra, 'select interno.restaurar($1::jsonb)', [JSON.stringify(r)]);
  const [a, b] = await Promise.all([db, otra].map((x) => admin(x, 'select contacto_id, nivel, promedio, respuestas from aplicaciones order by contacto_id')));
  assert.deepEqual(b, a);
  assert.equal((await admin(otra, 'select patron_pagado from reglas_leads'))[0].patron_pagado, PATRON, 'las reglas cambiadas, no las de cliente.json');
});

test('seguimientos: una puerta o bandera con «mensaje» deja el mensaje para el lead, sin repetirlo', async () => {
  const s = structuredClone(SCORING);
  s.puertas[0].mensaje = '{nombre}, ¿estarías para empezar?';
  s.puertas.push({ pregunta: 'cuando|empezar', si: 'un mes', maximo: 'B', motivo: 'Otro', mensaje: '{nombre}, ¿estarías para empezar?' });
  s.banderas[0].mensaje = '{nombre}, ¿puede entrar a la llamada?';
  // interno no está expuesto: se prueba guardando las reglas y cargando una aplicación
  await v(db, ID.director, 'select fn_guardar_reglas_leads($1::jsonb, $2)', [JSON.stringify(s), PATRON]);
  const a = await aplicar(ID.setter, await nuevoContacto(), resp({ '¿Cuándo empezar?': 'En un mes', '¿Tienes que decidir con alguien?': 'Sí' }));
  assert.deepEqual(a.seguimientos, [
    { motivo: 'Empieza en un mes', mensaje: '{nombre}, ¿estarías para empezar?' },
    { motivo: 'Decide con alguien más', mensaje: '{nombre}, ¿puede entrar a la llamada?' },
  ]);
  const sin = await aplicar(ID.setter, await nuevoContacto(), resp({ '¿Cuándo empezar?': 'Esta semana' }));
  assert.deepEqual(sin.seguimientos, []);
  await assert.rejects(v(db, ID.director, 'select fn_guardar_reglas_leads($1::jsonb, $2)',
    [JSON.stringify({ ...s, banderas: [{ ...s.banderas[0], mensaje: '' }] }), PATRON]), /mensaje/);
  await v(db, ID.director, 'select fn_guardar_reglas_leads($1::jsonb, $2)', [JSON.stringify(SCORING), PATRON]);
});
