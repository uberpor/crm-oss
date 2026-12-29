// Lo que encontró el ataque a la copia local (24/12/2026). Cada prueba falla sin 20261224001200_nucleo_ataque.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admin, baseNueva, como, enHoras, hoyLocal, ID, q, sumarDias, v } from './ayuda.js';

const HOY = hoyLocal();
const D = (n) => sumarDias(HOY, n);
const MES = `date_trunc('month', $1::date)::date, (date_trunc('month', $1::date) + interval '1 month - 1 day')::date`;
const contacto = (db, nombre, extra = {}) => v(db, ID.dueno, 'select fn_crear_contacto(p_nombre => $1, p_instagram => $2, p_email => $3)', [nombre, extra.ig ?? null, extra.email ?? null]);
const vender = (db, c, cuotas, precio = cuotas.reduce((s, x) => s + x.monto, 0), fecha = HOY) =>
  v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', $2, $3::jsonb, $4::date, null, $5)`, [c, precio, JSON.stringify(cuotas), fecha, ID.closer]);
const devolver = (db, venta, monto, fecha = null) => v(db, ID.dueno, `select fn_registrar_reembolso($1, $2, 'Se arrepintió', $3::date)`, [venta, monto, fecha]);
/** Como si hubieran pasado diez minutos desde lo último que se registró. */
const pasaElTiempo = (db) => db.exec(`update ventas set creado_el = creado_el - interval '10 minutes'; update reembolsos set registrado_el = registrado_el - interval '10 minutes'`);

let n = 0;
const reserva = (extra = {}, ig = null) => {
  const i = ++n;
  return {
    uri: `https://api.calendly.com/x/ATAQUE${i}`, name: `Lead ${i}`, email: `lead${i}@mail.com`, created_at: new Date().toISOString(),
    questions_and_answers: ig === null ? [] : [{ question: '¿Cuál es tu Instagram?', answer: ig, position: 0 }],
    scheduled_event: { uri: `https://api.calendly.com/e/${i}`, start_time: enHoras(48), end_time: enHoras(49), name: 'Llamada' }, ...extra,
  };
};
const aviso = async (db, evento, p) => (await admin(db, 'select interno.calendly_evento($1, $2::text::jsonb) as r', [evento, JSON.stringify(p)]))[0].r;
const llamada = async (db, p) => (await admin(db, 'select l.estado, l.nota_agenda, l.contacto_id, c.instagram, c.nombre from llamadas l join contactos c on c.id = l.contacto_id where calendly_invitado_uri = $1', [p.uri]))[0];

test('usuarios: dar de alta a alguien que ya está no le cambia el rol ni lo reactiva', async () => {
  const db = await baseNueva();
  const alta = (quien, a, rol) => db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: quien, role: 'authenticated' })]);
    await tx.query('select interno.crear_perfil($1, $2, $3, $4)', [a, 'x@ejemplo.com', 'X', rol]);
  });
  await assert.rejects(alta(ID.director, ID.dueno, 'setter'), /ya tiene usuario/);
  await assert.rejects(alta(ID.sistemas, ID.sistemas, 'director'), /ya tiene usuario/);
  await admin(db, 'update perfiles set activo = false where id = $1', [ID.setter]);
  await assert.rejects(alta(ID.director, ID.setter, 'setter'), /ya tiene usuario/);
  assert.deepEqual(await admin(db, `select rol::text, activo from perfiles where id in ($1, $2, $3) order by id`, [ID.dueno, ID.setter, ID.sistemas]),
    [{ rol: 'dueno', activo: true }, { rol: 'setter', activo: false }, { rol: 'sistemas', activo: true }]);
  await admin(db, `select interno.crear_perfil($1, 'director@ejemplo.com', 'Dani', 'director')`, [ID.director]); // el script de instalación sí puede repetirse
});

test('conector: con una clave no se crea otra', async () => {
  const db = await baseNueva();
  await assert.rejects(como(db, ID.director, (tx) => tx.query('select fn_crear_clave()'), { via: 'conector' }), /se crean en la web/);
  assert.ok((await v(db, ID.director, 'select fn_crear_clave()')).clave, 'desde la web, sí');
});

test('enlaces de acceso: el registro es interno y dice quién lo creó y para quién', async () => {
  const db = await baseNueva();
  await assert.rejects(q(db, ID.director, 'select interno.anotar_enlace($1, $1)', [ID.director]), /permission denied/);
  await admin(db, 'select interno.anotar_enlace($1, $2)', [ID.sistemas, ID.dueno]);
  const [a] = await admin(db, `select autor_id, registro_id, accion from auditoria where accion like 'enlace%'`);
  assert.deepEqual(a, { autor_id: ID.sistemas, registro_id: ID.dueno, accion: 'enlace de acceso creado para Dora Dueña' });
});

test('grabaciones ajenas a ventas: su título, link e invitados no quedan en el historial', async () => {
  const db = await baseNueva();
  await admin(db, `insert into grabaciones_fathom (id, estado, titulo, url, inicio, invitados) values (77, 'sin_asignar', 'Consulta privada', 'https://fathom.video/share/privada', now(), array['privado@mail.com'])`);
  await v(db, ID.director, 'select fn_descartar_grabacion(77)');
  const filas = await admin(db, `select * from auditoria where tabla = 'grabaciones_fathom'`);
  assert.equal(filas.length, 2, 'el cambio sí queda anotado');
  assert.doesNotMatch(JSON.stringify(filas), /privad/i);
});

test('venta cancelada: devolver todo lo cobrado no la vuelve a contar ni mueve al contacto que ya agendó otra vez', async () => {
  const db = await baseNueva();
  await vender(db, await contacto(db, 'Otra persona'), [{ monto: 1000, vence_el: HOY, pagado: true }]);
  const c = await contacto(db, 'Ana');
  const venta = await vender(db, c, [{ monto: 300, vence_el: HOY, pagado: true }, { monto: 700, vence_el: D(20) }]);
  await v(db, ID.dueno, `select fn_cancelar_venta($1, 'No siguió')`, [venta]);
  await v(db, ID.dueno, 'select fn_agendar_llamada($1, $2)', [c, enHoras(24)]);
  const numeros = async () => ({ ...(await v(db, ID.dueno, `select to_jsonb(x) from (select fn_plata(${MES}) as plata, fn_embudo(${MES}) as embudo) x`, [HOY])) });
  const antes = await numeros();
  await devolver(db, venta, 300);
  const despues = await numeros();
  assert.equal(despues.plata.contratado, antes.plata.contratado, 'el contratado no sube');
  assert.equal(despues.plata.ventas, antes.plata.ventas);
  assert.equal(despues.embudo.cierres, antes.embudo.cierres);
  assert.equal(Number(despues.plata.reembolsado) - Number(antes.plata.reembolsado), 300, 'lo devuelto sí se cuenta');
  assert.deepEqual(await admin(db, 'select v.estado::text, c.etapa::text from ventas v join contactos c on c.id = v.contacto_id where v.id = $1', [venta]), [{ estado: 'cancelada', etapa: 'agendado' }]);
  // La comisión descuenta lo devuelto igual que antes
  assert.equal(Number((await q(db, ID.dueno, `select comision_descontada from fn_comision(${MES}) where beneficiario_id = $2`, [HOY, ID.director]))[0].comision_descontada), 60);
});

test('una venta vigente devuelta por completo sigue quedando como reembolsada', async () => {
  const db = await baseNueva();
  const venta = await vender(db, await contacto(db, 'Ana'), [{ monto: 300, vence_el: HOY, pagado: true }, { monto: 700, vence_el: D(20) }]);
  await devolver(db, venta, 300);
  assert.deepEqual(await admin(db, 'select v.estado::text, c.etapa::text from ventas v join contactos c on c.id = v.contacto_id where v.id = $1', [venta]), [{ estado: 'reembolsada', etapa: 'perdido' }]);
});

test('fechas de plata: ni un pago del año 202 ni una devolución anterior al primer pago', async () => {
  const db = await baseNueva();
  const c = await contacto(db, 'Ana');
  for (const mala of ['0202-12-24', '-infinity', D(-61)]) await assert.rejects(vender(db, c, [{ monto: 500, vence_el: HOY, pagado: true, pagado_el: mala }]), /más de 60 días antes/, mala);
  const venta = await vender(db, c, [{ monto: 500, vence_el: HOY, pagado: true, pagado_el: D(-1) }]);
  for (const mala of ['2001-01-01', '-infinity', D(-2)]) await assert.rejects(devolver(db, venta, 100, mala), /anterior al primer pago/, mala);
  await devolver(db, venta, 100, D(-1));
});

test('la misma venta o el mismo reembolso no entran dos veces seguidas; más tarde, sí', async () => {
  const db = await baseNueva();
  const c = await contacto(db, 'Ana');
  const cuotas = [{ monto: 500, vence_el: HOY, pagado: true }];
  const venta = await vender(db, c, cuotas);
  await assert.rejects(vender(db, c, cuotas), /ya quedó registrada hace un momento/);
  await vender(db, c, [{ monto: 501, vence_el: HOY, pagado: true }]); // otra venta distinta
  await vender(db, await contacto(db, 'Beto'), cuotas); // otra persona
  await devolver(db, venta, 100);
  await assert.rejects(devolver(db, venta, 100), /ya quedó registrado hace un momento/);
  await devolver(db, venta, 50);
  await pasaElTiempo(db);
  await vender(db, c, cuotas);
  await devolver(db, venta, 100);
  assert.deepEqual((await admin(db, 'select (select count(*)::int from ventas) as ventas, (select sum(monto)::int from reembolsos) as devuelto'))[0], { ventas: 4, devuelto: 250 });
});

test('una venta cancelada por error se puede volver a cargar enseguida', async () => {
  const db = await baseNueva();
  const c = await contacto(db, 'Ana');
  const cuotas = [{ monto: 500, vence_el: HOY }];
  await v(db, ID.dueno, `select fn_cancelar_venta($1, 'La cargué mal')`, [await vender(db, c, cuotas)]);
  await vender(db, c, cuotas);
});

test('mes cerrado: el mensaje manda a donde de verdad se reabre', async () => {
  const db = await baseNueva();
  const [{ mes }] = await admin(db, `select (date_trunc('month', $1::date) - interval '1 month')::date::text as mes`, [HOY]);
  await v(db, ID.dueno, 'select fn_cerrar_mes($1::date)', [mes]);
  await assert.rejects(admin(db, 'select interno.exigir_mes_abierto($1::date)', [mes]), /Caja → Cierre de mes/);
});

test('reservas: quien responde «No» a su Instagram no se une a otra persona', async () => {
  const db = await baseNueva();
  for (const r of ['No', 'no', '@no', 'N/A', 'n.a.', 'Ninguno', 'no tengo', 'No.', '-', '...', 'x', 'Sí', 'sin instagram']) {
    const p = reserva({}, r);
    const x = await aviso(db, 'invitee.created', p);
    assert.equal(x.ok, true, `${r}: ${x.error}`);
    assert.equal((await llamada(db, p)).instagram, null, r);
  }
  for (const [r, ig] of [['@Ana.Prueba', 'ana.prueba'], ['https://www.instagram.com/noemi_/', 'noemi_'], ['nora', 'nora'], ['sinfiltro', 'sinfiltro']]) {
    const p = reserva({}, r);
    await aviso(db, 'invitee.created', p);
    assert.equal((await llamada(db, p)).instagram, ig);
  }
});

test('reservas: el Instagram de otro contacto no tira la reserva ni se copia', async () => {
  const db = await baseNueva();
  await contacto(db, 'Beto', { ig: 'beto' });
  const ana = await contacto(db, 'Ana', { email: 'ana@mail.com' });
  const p = reserva({ email: 'ana@mail.com' }, '@beto');
  const x = await aviso(db, 'invitee.created', p);
  assert.equal(x.ok, true, x.error);
  const l = await llamada(db, p);
  assert.deepEqual([l.contacto_id, l.instagram], [ana, null]);
  assert.match(l.nota_agenda, /@beto/, 'lo que escribió se ve en la llamada');
});

test('reservas: una cancelación que llega antes que su reserva se aplica igual', async () => {
  const db = await baseNueva();
  const p = reserva();
  assert.match((await aviso(db, 'invitee.canceled', { ...p, cancellation: { reason: 'Viaje' } })).resultado, /no encontré/);
  assert.match((await aviso(db, 'invitee.created', p)).resultado, /^cancelada: /);
  assert.equal((await llamada(db, p)).estado, 'cancelada');
  assert.match((await aviso(db, 'invitee.created', p)).resultado, /repetido/);
  // La cancelación vieja de una reprogramación no cancela la nueva
  const otra = reserva();
  await aviso(db, 'invitee.canceled', { ...otra, rescheduled: true });
  assert.match((await aviso(db, 'invitee.created', otra)).resultado, /^agendada: /);
});

test('reservas: si falló, volver a mandar el aviso la carga; si entró, no la repite', async () => {
  const db = await baseNueva();
  const primera = reserva();
  const segunda = reserva({ email: primera.email });
  await aviso(db, 'invitee.created', primera);
  await admin(db, `update llamadas set agendada_el = now() - interval '3 days', inicio = now() - interval '1 hour' where calendly_invitado_uri = $1`, [primera.uri]);
  assert.match((await aviso(db, 'invitee.created', segunda)).error, /ya tiene una llamada agendada/);
  await aviso(db, 'invitee.canceled', primera);
  assert.match((await aviso(db, 'invitee.created', segunda)).resultado, /^agendada: /);
  assert.match((await aviso(db, 'invitee.created', segunda)).resultado, /repetido/);
  assert.deepEqual(await admin(db, `select count(*)::int as n, count(error)::int as errores from calendly_eventos where invitado_uri = $1`, [segunda.uri]), [{ n: 1, errores: 0 }]);
});

test('reservas: un dato roto no tira la reserva, y uno enorme se recorta', async () => {
  const db = await baseNueva();
  const buena = { question: '¿Tu WhatsApp?', answer: 'nada' };
  for (const [caso, extra] of Object.entries({
    'preguntas como objeto': { questions_and_answers: { a: 1 } }, 'preguntas como texto': { questions_and_answers: 'hola' }, 'preguntas null': { questions_and_answers: null },
    'posición con letras': { questions_and_answers: [{ ...buena, position: 'uno' }] }, 'posición decimal': { questions_and_answers: [{ ...buena, position: 1.5 }] },
    'una pregunta null': { questions_and_answers: [null, buena] }, 'creada en una fecha rara': { created_at: 'ayer por la tarde, creo' }, 'creada nunca': { created_at: '-infinity' },
    'fin raro': { scheduled_event: { ...reserva().scheduled_event, end_time: 'luego' } }, 'reprogramada rara': { rescheduled: 'quizás' },
  })) {
    const p = reserva(extra);
    const x = await aviso(db, 'invitee.created', p);
    assert.match(x.resultado ?? x.error, /^agendada: /, caso);
  }
  assert.equal((await admin(db, `select count(*)::int as n from llamadas where not isfinite(agendada_el)`))[0].n, 0);
  const p = reserva({ name: 'N'.repeat(200000), questions_and_answers: Array.from({ length: 300 }, (_, i) => ({ question: `P${i}`, answer: 'z'.repeat(9000), position: i })) });
  assert.match((await aviso(db, 'invitee.created', p)).resultado, /^agendada: /);
  const l = await llamada(db, p);
  assert.ok(l.nombre.length <= 200 && l.nota_agenda.length <= 10000, `${l.nombre.length} y ${l.nota_agenda.length}`);
  // Sin hora no hay reserva: queda como error, a la vista
  const sinHora = reserva({ scheduled_event: { start_time: 'mañana a la tarde' } });
  assert.equal((await aviso(db, 'invitee.created', sinHora)).ok, false);
});

test('las funciones internas nuevas no se pueden llamar desde la web', async () => {
  const db = await baseNueva();
  for (const f of ['anotar_enlace(uuid, uuid)', 'ig_de_respuesta(text)', 'momento(text)', 'calendly_limpio(jsonb)']) {
    for (const rol of ['anon', 'authenticated']) assert.equal((await admin(db, `select has_function_privilege($1, $2, 'execute') as p`, [rol, `interno.${f}`]))[0].p, false, `${rol} ${f}`);
  }
});

test('restaurar: no acepta un respaldo recortado ni dañado, y no borra los ajustes de fábrica si no los trae', async () => {
  const db = await baseNueva();
  await vender(db, await contacto(db, 'Ana'), [{ monto: 400, vence_el: HOY, pagado: true }, { monto: 600, vence_el: D(30) }]);
  await contacto(db, 'Beto');
  const [{ r: respaldo }] = await admin(db, 'select interno.exportar() as r');
  const probar = async (cambiar) => {
    const r = structuredClone(respaldo);
    cambiar(r);
    const nueva = await baseNueva({ usuarios: false });
    for (const p of respaldo.tablas.perfiles) await nueva.query('insert into auth.users (id, email) values ($1, $2)', [p.id, p.email]);
    return { nueva, hecho: admin(nueva, 'select interno.restaurar($1::jsonb) as r', [JSON.stringify(r)]) };
  };
  await assert.rejects((await probar((r) => { r.tablas.cobros.pop(); })).hecho, /incompleto: la tabla cobros tenía 2 filas y el archivo trae 1/);
  await assert.rejects((await probar((r) => { delete r.tablas.contactos[0].notas; })).hecho, /dañado: en la tabla contactos/);
  const { nueva, hecho } = await probar((r) => { for (const t of ['ajustes', 'reglas_leads']) { delete r.tablas[t]; delete r.conteo[t]; } });
  await hecho;
  assert.deepEqual((await admin(nueva, 'select (select count(*)::int from ajustes) as ajustes, (select count(*)::int from reglas_leads) as reglas, (select count(*)::int from cobros) as cobros'))[0], { ajustes: 1, reglas: 1, cobros: 2 });
});
