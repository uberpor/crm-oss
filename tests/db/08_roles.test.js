// Quién ve la plata, comisión por closer/setter y los permisos EXACTOS que pide cliente.json.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, CLIENTE, ID, q, v, admin, hoyLocal } from './ayuda.js';

const HOY = hoyLocal();
const MES = HOY.slice(0, 8) + '01';
const n = Number;
let db;
let contacto;
let venta;
let llamada;

before(async () => {
  db = await baseNueva();
  contacto = await v(db, ID.setter, `select fn_crear_contacto(p_nombre => 'Ana', p_etapa => 'conversacion')`);
  llamada = await v(db, ID.setter,
    `select fn_agendar_llamada($1, now() - interval '1 hour', p_agendada_el => now() - interval '1 day', p_closer_id => $2)`, [contacto, ID.closer]);
  await v(db, ID.closer, `select fn_resultado_llamada($1, 'asistio', 'venta')`, [llamada]);
  venta = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb, p_llamada_id => $3)`,
    [contacto, JSON.stringify([{ monto: 1000, vence_el: HOY, pagado: true }]), llamada]);
});

test('closer y setter trabajan (contactos y llamadas) pero no ven nada de plata', async () => {
  for (const uid of [ID.closer, ID.setter]) {
    assert.equal((await q(db, uid, 'select * from v_contactos')).length, 1);
    assert.equal((await q(db, uid, 'select * from v_llamadas')).length, 1);
    for (const t of ['ventas', 'cobros', 'comprobantes', 'reembolsos', 'auditoria', 'meses_cerrados', 'v_ventas', 'v_cobros', 'v_reembolsos']) {
      assert.equal((await q(db, uid, `select * from ${t}`)).length, 0, `${t} no se ve`);
    }
    await assert.rejects(v(db, uid, 'select fn_plata()'), /Tu rol no ve la plata/);
    await assert.rejects(v(db, uid, `select fn_crear_venta($1, 'X', 100)`, [contacto]), /No tienes permiso/);
    await assert.rejects(v(db, uid, `select fn_registrar_reembolso($1, 100, 'x')`, [venta]), /No tienes permiso/);
    await assert.rejects(v(db, uid, `select fn_cerrar_mes('2020-01-01')`), /Solo un administrador/);
  }
});

test('sin ver la plata, lo oculto llega vacío (no en cero) y la llamada sabe que ya tiene venta', async () => {
  const [c] = await q(db, ID.closer, 'select etapa, n_ventas_vigentes from v_contactos');
  assert.equal(c.etapa, 'cliente');
  assert.equal(c.n_ventas_vigentes, null, 'vacío: no se sabe, no es «cero ventas»');
  assert.equal((await q(db, ID.closer, 'select tiene_venta from v_llamadas'))[0].tiene_venta, true);
  const hoy = await v(db, ID.closer, 'select fn_vence_hoy()');
  assert.equal(hoy.cuotas_hoy, null);
  assert.equal(hoy.cuotas_en_mora, null);
  assert.deepEqual(hoy.ventas_sin_registrar, [], 'no avisa de una venta que ya está registrada');
  const e = await v(db, ID.setter, 'select fn_embudo()');
  assert.equal(e.cierres, 1, 'el embudo cuenta cierres, sin montos');
});

test('la línea de tiempo no filtra montos a quien no ve la plata', async () => {
  const ve = (await q(db, ID.entrega, 'select tipo from eventos_contacto')).map((e) => e.tipo);
  assert.ok(ve.includes('venta'));
  const filas = await q(db, ID.closer, 'select tipo, detalle from eventos_contacto');
  assert.ok(filas.length > 0);
  assert.ok(!filas.some((e) => ['venta', 'pago', 'reembolso', 'comprobante'].includes(e.tipo)));
  assert.ok(!JSON.stringify(filas).includes('1000'), 'ningún monto de la venta');
});

test('los comprobantes solo los ve quien ve la plata', async () => {
  const [{ id: cobro }] = await admin(db, 'select id from cobros limit 1');
  await q(db, ID.director, `insert into storage.objects (bucket_id, name) values ('comprobantes', $1)`, [`${cobro}/foto.jpg`]);
  const cuenta = async (uid) => (await q(db, uid, `select name from storage.objects where bucket_id = 'comprobantes'`)).length;
  assert.equal(await cuenta(ID.entrega), 1);
  assert.equal(await cuenta(ID.closer), 0);
  assert.equal(await cuenta(ID.extrano), 0);
});

test('comisión del closer y del setter: solo sobre sus ventas, y cada uno ve solo la suya', async () => {
  // Otra venta donde no participan
  const otro = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Beto')`);
  await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 500, $2::jsonb, p_closer_id => $3, p_setter_id => $3)`,
    [otro, JSON.stringify([{ monto: 500, vence_el: HOY, pagado: true }]), ID.dueno]);
  await v(db, ID.dueno, `select fn_guardar_regla_comision($1, 10, true, $2::date, null, 'closer')`, [ID.closer, MES]);
  await v(db, ID.dueno, `select fn_guardar_regla_comision($1, 5, false, $2::date, null, 'setter')`, [ID.setter, MES]);
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 200, 'Parcial')`, [venta]);

  const todas = await q(db, ID.dueno, 'select * from fn_comision()');
  const de = (id) => todas.find((c) => c.beneficiario_id === id);
  assert.deepEqual([n(de(ID.director).cobrado), n(de(ID.director).comision)], [1500, 260], '20 % de 1500 menos 20 % de 200');
  assert.deepEqual([n(de(ID.closer).cobrado), n(de(ID.closer).reembolsado), n(de(ID.closer).comision)], [1000, 200, 80]);
  assert.deepEqual([n(de(ID.setter).cobrado), n(de(ID.setter).comision)], [1000, 50], 'su regla no descuenta reembolsos');

  const suya = await q(db, ID.closer, 'select * from fn_comision()');
  assert.deepEqual(suya.map((c) => c.beneficiario_id), [ID.closer]);
  assert.deepEqual((await q(db, ID.closer, 'select beneficiario_id from reglas_comision')).map((r) => r.beneficiario_id), [ID.closer]);
  assert.equal((await q(db, ID.extrano, 'select * from reglas_comision')).length, 0);
});

test('una persona puede tener comisión como closer y como setter a la vez', async () => {
  const base = await baseNueva();
  const c = await v(base, ID.dueno, `select fn_crear_contacto(p_nombre => 'Cami')`);
  await v(base, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb, p_closer_id => $3, p_setter_id => $3)`,
    [c, JSON.stringify([{ monto: 1000, vence_el: HOY, pagado: true }]), ID.dueno]);
  await v(base, ID.dueno, `select fn_guardar_regla_comision($1, 10, true, $2::date, null, 'closer')`, [ID.dueno, MES]);
  await v(base, ID.dueno, `select fn_guardar_regla_comision($1, 3, true, $2::date, null, 'setter')`, [ID.dueno, MES]);
  const mias = (await q(base, ID.dueno, 'select * from fn_comision()')).filter((x) => x.beneficiario_id === ID.dueno);
  assert.deepEqual(mias.map((x) => [x.sobre, n(x.comision)]), [['closer', 100], ['setter', 30]]);
});

test('director de sistemas: administra y opera, ve la plata, pero no registra ventas, cobros ni reembolsos', async () => {
  const uid = ID.sistemas;
  assert.ok((await q(db, uid, 'select * from v_ventas')).length > 0, 've las ventas');
  await v(db, uid, 'select fn_plata()');
  const c = await v(db, uid, `select fn_crear_contacto(p_nombre => 'De sistemas')`);
  await v(db, uid, `select fn_agendar_llamada($1, now() + interval '1 day')`, [c]);
  await v(db, uid, `select fn_guardar_ajustes('Marca de sistemas')`);
  await v(db, uid, `select fn_cambiar_rol($1, 'closer')`, [ID.setter]);
  await v(db, uid, `select fn_cambiar_rol($1, 'setter')`, [ID.setter]);
  await assert.rejects(v(db, uid, `select fn_cambiar_rol($1, 'sistemas')`, [ID.dueno]), /Solo un dueño/);
  await assert.rejects(v(db, uid, `select fn_crear_venta($1, 'X', 100)`, [c]), /No tienes permiso/);
  const [{ id: cobro }] = await admin(db, 'select id from cobros limit 1');
  await assert.rejects(v(db, uid, 'select fn_registrar_pago($1)', [cobro]), /No tienes permiso/);
  await assert.rejects(v(db, uid, `select fn_registrar_reembolso($1, 100, 'x')`, [venta]), /No tienes permiso/);
});

test('cliente.json: la base aplica exactamente los permisos de cada rol', async () => {
  const base = await baseNueva({ permisos: 'cliente', usuarios: false });
  const roles = Object.entries(CLIENTE.roles);
  const id = (i) => `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`;
  for (const [i, [rol, p]] of roles.entries()) {
    await base.query('insert into auth.users (id, email) values ($1, $2)', [id(i), `${rol}@cliente.com`]);
    await base.query('select interno.crear_perfil($1, $2, $3, $4)', [id(i), `${rol}@cliente.com`, p.nombre, rol]);
  }
  const jefe = id(roles.findIndex(([r]) => r === 'dueno'));
  const ct = await v(base, jefe, `select fn_crear_contacto(p_nombre => 'Cliente')`);
  await v(base, jefe, `select fn_crear_venta($1, 'Programa', 100)`, [ct]);
  for (const [i, [rol, p]] of roles.entries()) {
    const uid = id(i);
    assert.deepEqual(await v(base, uid, 'select mis_permisos()'),
      { rol, ve_plata: p.ve_plata, opera: p.opera, cobra: p.cobra, administra: p.administra });
    const puede = async (sql, args = []) => v(base, uid, sql, args).then(() => true, (e) => {
      assert.match(e.message, /No tienes permiso|Solo un administrador|Tu rol no ve la plata/, `${rol}: ${e.message}`);
      return false;
    });
    assert.equal((await q(base, uid, 'select * from ventas')).length > 0, p.ve_plata, `${rol} ve ventas`);
    assert.equal(await puede('select fn_plata()'), p.ve_plata, `${rol} ve la caja`);
    assert.equal(await puede(`select fn_crear_contacto(p_nombre => 'De ${rol}')`), p.opera, `${rol} opera`);
    const otro = await v(base, jefe, `select fn_crear_contacto(p_nombre => 'Para ${rol}')`);
    assert.equal(await puede(`select fn_crear_venta($1, 'Curso', 50)`, [otro]), p.cobra, `${rol} vende y cobra`);
    assert.equal(await puede(`select fn_guardar_ajustes('Marca de ${rol}')`), p.administra, `${rol} administra`);
  }
  // Un rol que el cliente no usa no se puede asignar
  const sinUsar = ['director', 'sistemas', 'closer', 'setter', 'entrega'].find((r) => !CLIENTE.roles[r]);
  if (sinUsar) {
    await base.query(`insert into auth.users (id, email) values ($1, 'x@cliente.com')`, [id(90)]);
    await assert.rejects(base.query('select interno.crear_perfil($1, $2, $3, $4)', [id(90), 'x@cliente.com', 'X', sinUsar]), /no se usa en este CRM/);
  }
});

test('cliente.json: la base (con todas sus migraciones) tiene los mismos datos', async () => {
  const base = await baseNueva({ permisos: 'cliente', usuarios: false });
  const [d] = await admin(base, `select public.zona_horaria() as zona_horaria, public.moneda() as moneda, interno.hora_de() as hora_de,
    interno.simbolo() as simbolo, interno.decimales() as decimales, interno.monto_maximo()::float8 as monto_maximo, interno.pais() as pais,
    interno.prefijo_telefono() as prefijo, interno.celular_local() as celular_local, interno.telefono_ejemplo() as ejemplo,
    interno.fuente_principal() as fuente_principal`);
  const c = CLIENTE;
  assert.deepEqual(d, {
    zona_horaria: c.zona_horaria, moneda: c.moneda, hora_de: c.hora_de, simbolo: c.simbolo, decimales: c.decimales,
    monto_maximo: c.monto_maximo, pais: c.pais, prefijo: c.telefono.prefijo, celular_local: c.telefono.celular_local,
    ejemplo: c.telefono.ejemplo, fuente_principal: c.fuente_principal,
  }, 'si ya está publicado, al cambio de cliente.json le falta su migración nueva');
  const enBase = (await admin(base, 'select rol::text as rol from permisos_rol')).map((r) => r.rol).sort();
  assert.deepEqual(enBase, Object.keys(c.roles).sort(), 'los roles de la base son los de cliente.json');
});

test('seguro contra olvidos: toda tabla tiene RLS y anon no lee ninguna', async () => {
  const sin = await admin(db, `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'interno') and c.relkind = 'r' and not c.relrowsecurity`);
  assert.deepEqual(sin, [], 'tablas sin RLS');
  const anon = await admin(db, `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v') and has_table_privilege('anon', c.oid, 'SELECT')`);
  assert.deepEqual(anon, [], 'tablas que anon puede leer');
  const fns = await admin(db, `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')`);
  assert.deepEqual(fns, [], 'funciones que anon puede llamar');
  const vistas = await admin(db, `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v' and not coalesce(c.reloptions::text like '%security_invoker=true%', false)`);
  assert.deepEqual(vistas, [], 'vistas que se saltan los permisos');
});
