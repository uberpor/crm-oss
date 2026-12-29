import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, q, v, admin, como } from './ayuda.js';

let db;
let venta;
let cobro;
let contacto;
before(async () => {
  db = await baseNueva();
  contacto = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Ana', p_instagram => 'ana')`);
  venta = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000)`, [contacto]);
  [{ id: cobro }] = await admin(db, 'select id from cobros where venta_id = $1', [venta]);
});

const TABLAS = ['perfiles', 'ajustes', 'reglas_comision', 'contactos', 'contactos_calificacion', 'eventos_contacto',
  'seguimientos', 'llamadas', 'ventas', 'cobros', 'comprobantes', 'reembolsos', 'reportes_dia', 'auditoria',
  'meses_cerrados', 'permisos_rol', 'v_contactos', 'v_reembolsos', 'v_llamadas', 'v_ventas', 'v_cobros', 'v_hitos_contacto', 'v_reportes_dia'];

test('quien tiene «ve la plata» ve todo (dueña, directora y entrega)', async () => {
  for (const uid of [ID.dueno, ID.director, ID.entrega]) {
    const [vv] = await q(db, uid, 'select pagado, pendiente from v_ventas where id = $1', [venta]);
    assert.equal(Number(vv.pendiente), 1000, `rol ${uid} ve la venta`);
    const p = await v(db, uid, 'select fn_plata()');
    assert.equal(Number(p.por_cobrar), 1000);
    for (const t of TABLAS) await q(db, uid, `select * from ${t} limit 1`);
  }
});

test('un usuario con sesión pero sin perfil no ve nada ni llama funciones', async () => {
  for (const t of TABLAS) {
    const filas = await q(db, ID.extrano, `select * from ${t}`);
    assert.equal(filas.length, 0, `${t} debería verse vacía`);
  }
  await assert.rejects(v(db, ID.extrano, 'select fn_plata()'), /No tienes acceso/);
  await assert.rejects(v(db, ID.extrano, 'select fn_embudo()'), /No tienes acceso/);
  await assert.rejects(v(db, ID.extrano, 'select fn_vence_hoy()'), /No tienes acceso/);
  await assert.rejects(v(db, ID.extrano, `select fn_crear_clave()`), /No tienes acceso/);
});

test('sin sesión (anon) no hay acceso a nada', async () => {
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query(`select set_config('role', 'anon', true)`);
    await tx.query('select * from contactos');
  }), /permission denied/);
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query(`select set_config('role', 'anon', true)`);
    await tx.query('select fn_plata()');
  }), /permission denied/);
});

test('las funciones internas no se pueden llamar desde la web', async () => {
  await assert.rejects(v(db, ID.dueno, `select interno.conector_usuario('x')`), /permission denied/);
  await assert.rejects(v(db, ID.dueno, `select interno.calendly_evento('invitee.created', '{}'::jsonb)`), /permission denied/);
  await assert.rejects(v(db, ID.dueno, `select interno.crear_perfil(gen_random_uuid(), 'a@b.c', 'X', 'dueno')`), /permission denied/);
  await assert.rejects(q(db, ID.dueno, `select * from interno.claves_hash`), /permission denied/);
});

test('nadie se cambia su propio rol ni se crea perfiles a mano', async () => {
  await assert.rejects(q(db, ID.entrega, `update perfiles set rol = 'dueno' where id = $1`, [ID.entrega]), /permission denied/);
  await assert.rejects(q(db, ID.extrano, `insert into perfiles (id, email, nombre, rol) values ($1, 'x@y.z', 'X', 'dueno')`, [ID.extrano]),
    /permission denied/);
  await assert.rejects(v(db, ID.director, `select fn_cambiar_rol($1, 'dueno')`, [ID.director]), /tu propio rol/);
  await assert.rejects(v(db, ID.entrega, `select fn_cambiar_rol($1, 'dueno')`, [ID.director]), /Solo un administrador/);
});

test('seguimientos: cualquiera del equipo anota; borra el autor o un admin', async () => {
  const [s] = await q(db, ID.entrega, `insert into seguimientos (contacto_id, nota, para_el) values ($1, 'Mandar requisitos', current_date) returning *`, [contacto]);
  assert.equal(s.autor_id, ID.entrega);
  await assert.rejects(q(db, ID.entrega, `insert into seguimientos (contacto_id, nota, autor_id) values ($1, 'x', $2)`, [contacto, ID.dueno]),
    /permission denied/);
  await q(db, ID.dueno, `update seguimientos set hecho = true, hecho_el = now() where id = $1`, [s.id]);
  const s2 = await v(db, ID.dueno, `insert into seguimientos (contacto_id, nota) values ($1, 'del dueño') returning id`, [contacto]);
  const borrado = await q(db, ID.entrega, `delete from seguimientos where id = $1 returning id`, [s2]);
  assert.equal(borrado.length, 0, 'la socia no borra notas ajenas');
  assert.equal((await q(db, ID.director, `delete from seguimientos where id = $1 returning id`, [s2])).length, 1);
});

test('auditoría: guarda autor, antes/después y vía (web o conector)', async () => {
  await como(db, ID.director, (tx) => tx.query(`select fn_registrar_pago($1, 'transferencia')`, [cobro]), { via: 'conector' });
  const [a] = await admin(db, `select * from auditoria where tabla = 'cobros' and registro_id = $1 and accion = 'update' order by id desc limit 1`, [cobro]);
  assert.equal(a.autor_id, ID.director);
  assert.equal(a.via, 'conector');
  assert.equal(a.antes.estado, 'pendiente');
  assert.equal(a.despues.estado, 'pagado');
  const [ev] = await admin(db, `select * from eventos_contacto where contacto_id = $1 and tipo = 'pago'`, [contacto]);
  assert.equal(ev.via, 'conector');
  assert.equal(ev.autor_id, ID.director);
  const [w] = await admin(db, `select via from auditoria where tabla = 'ventas' and accion = 'insert' and registro_id = $1`, [venta]);
  assert.equal(w.via, 'web');
});

test('comprobantes: solo quien cobra sube, en la carpeta de una cuota que existe', async () => {
  const ruta = `${cobro}/foto-1.jpg`;
  await assert.rejects(
    q(db, ID.entrega, `insert into storage.objects (bucket_id, name) values ('comprobantes', $1)`, [ruta]), /row-level security/);
  await assert.rejects(
    q(db, ID.director, `insert into storage.objects (bucket_id, name) values ('comprobantes', $1)`, ['00000000-0000-4000-8000-00000000abcd/x.jpg']),
    /row-level security/);
  await q(db, ID.director, `insert into storage.objects (bucket_id, name) values ('comprobantes', $1)`, [ruta]);
  await assert.rejects(v(db, ID.director, `select fn_registrar_comprobante($1, 'otra-carpeta/x.jpg')`, [cobro]), /carpeta de su cuota/);
  await assert.rejects(v(db, ID.director, `select fn_registrar_comprobante($1, $2)`, [cobro, `${cobro}/no-existe.jpg`]), /No encuentro el archivo/);
  const id = await v(db, ID.director, `select fn_registrar_comprobante($1, $2, 'foto.jpg', 'image/jpeg')`, [cobro, ruta]);
  assert.ok(id);
  const [vc] = await q(db, ID.entrega, 'select n_comprobantes from v_cobros where id = $1', [cobro]);
  assert.equal(Number(vc.n_comprobantes), 1);
  assert.equal((await q(db, ID.entrega, `select name from storage.objects where bucket_id = 'comprobantes'`)).length, 1);
  assert.equal((await q(db, ID.extrano, `select name from storage.objects where bucket_id = 'comprobantes'`)).length, 0);
  await assert.rejects(q(db, ID.director, `delete from comprobantes where id = $1`, [id]), /permission denied/);
});

test('los avisos de Calendly solo los ven los administradores', async () => {
  await admin(db, `select interno.calendly_evento('invitee.canceled', '{"uri":"x"}'::jsonb)`);
  assert.equal((await q(db, ID.director, 'select * from calendly_eventos')).length, 1);
  assert.equal((await q(db, ID.entrega, 'select * from calendly_eventos')).length, 0);
});
