import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, CLIENTE, ID, TEL, q, v, admin } from './ayuda.js';

let db;
before(async () => { db = await baseNueva(); });

test('crea un contacto y normaliza Instagram, correo y celular local', async () => {
  const id = await v(db, ID.dueno,
    `select fn_crear_contacto(p_nombre => ' Ana Pérez ', p_instagram => '@Ana.Perez', p_email => ' ANA@Mail.com ',
                              p_telefono => $1, p_interes => 'Programa 1 a 1')`,
    [TEL.local.replace(/(...)(?=.)/g, '$1 ')]);
  const [c] = await admin(db, 'select * from contactos where id = $1', [id]);
  assert.equal(c.nombre, 'Ana Pérez');
  assert.equal(c.instagram, 'ana.perez');
  assert.equal(c.email, 'ana@mail.com');
  assert.equal(c.telefono, TEL.completo);
  assert.equal(c.pais, CLIENTE.pais);
  assert.equal(c.etapa, 'nuevo');
  assert.equal(c.creado_por, ID.dueno);
  const ev = await admin(db, `select tipo from eventos_contacto where contacto_id = $1`, [id]);
  assert.deepEqual(ev.map((e) => e.tipo), ['creado']);
});

test('acepta el link de Instagram y lo deja como usuario', async () => {
  const id = await v(db, ID.director,
    `select fn_crear_contacto(p_nombre => 'Luis', p_instagram => 'https://www.instagram.com/Luis_99/?hl=es', p_etapa => 'conversacion')`);
  const [c] = await admin(db, 'select instagram, etapa from contactos where id = $1', [id]);
  assert.equal(c.instagram, 'luis_99');
  assert.equal(c.etapa, 'conversacion');
  const [h] = await admin(db, 'select conversacion_el from v_hitos_contacto where contacto_id = $1', [id]);
  assert.ok(h.conversacion_el, 'guarda la fecha en que entró a conversación');
});

test('rechaza duplicados por Instagram o correo', async () => {
  await assert.rejects(
    v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Otra Ana', p_instagram => 'ana.perez')`),
    /Ya existe un contacto con ese Instagram o correo: Ana Pérez/);
  await assert.rejects(
    v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Otra', p_email => 'Ana@mail.com')`),
    /Ya existe/);
});

test('valida datos mal escritos con mensajes claros', async () => {
  await assert.rejects(v(db, ID.dueno, `select fn_crear_contacto(p_nombre => '  ')`), /Falta el nombre/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'X', p_instagram => 'no valido!')`), /Instagram/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'X', p_email => 'sin-arroba')`), /correo/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'X', p_telefono => '12')`), /teléfono/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'X', p_etapa => 'cliente')`), /empieza en/);
});

test('la socia (entrega) y un extraño no crean contactos', async () => {
  await assert.rejects(v(db, ID.entrega, `select fn_crear_contacto(p_nombre => 'X')`), /No tienes permiso/);
  await assert.rejects(v(db, ID.extrano, `select fn_crear_contacto(p_nombre => 'X')`), /No tienes permiso/);
});

test('marcar etapa: solo nuevo, conversación, perdido y no califica; perdido pide motivo', async () => {
  const id = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Carla')`);
  await v(db, ID.dueno, `select fn_marcar_contacto($1, 'conversacion')`, [id]);
  await assert.rejects(v(db, ID.dueno, `select fn_marcar_contacto($1, 'cliente')`, [id]), /se marca sola/);
  await assert.rejects(v(db, ID.dueno, `select fn_marcar_contacto($1, 'perdido')`, [id]), /motivo/);
  await v(db, ID.dueno, `select fn_marcar_contacto($1, 'perdido', 'No responde')`, [id]);
  const [c] = await admin(db, 'select etapa from contactos where id = $1', [id]);
  assert.equal(c.etapa, 'perdido');
  const [h] = await admin(db, 'select perdido_el, conversacion_el from v_hitos_contacto where contacto_id = $1', [id]);
  assert.ok(h.perdido_el && h.conversacion_el);
  await assert.rejects(v(db, ID.entrega, `select fn_marcar_contacto($1, 'conversacion')`, [id]), /No tienes permiso/);
});

test('calificación: capital declarado, no califica con motivo y vuelve a calificar', async () => {
  const id = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Diego', p_etapa => 'conversacion')`);
  await assert.rejects(v(db, ID.dueno, `select fn_calificar_contacto($1, 500, false)`, [id]), /por qué no califica/);
  await assert.rejects(v(db, ID.dueno, `select fn_calificar_contacto($1, -1)`, [id]), /mayor que cero/);
  await assert.rejects(v(db, ID.dueno, `select fn_calificar_contacto($1, 10.555)`, [id]), /decimales/);
  await assert.rejects(v(db, ID.dueno, `select fn_calificar_contacto($1, null, null, null, 11)`, [id]), /0 a 10/);
  await v(db, ID.dueno, `select fn_calificar_contacto($1, 300, false, 'No tiene el capital')`, [id]);
  let [c] = await admin(db, `select c.etapa, q.* from contactos c join contactos_calificacion q on q.contacto_id = c.id where c.id = $1`, [id]);
  assert.equal(c.etapa, 'no_califica');
  assert.equal(Number(c.capital_declarado), 300);
  assert.equal(c.motivo_no_califica, 'No tiene el capital');
  await v(db, ID.dueno, `select fn_calificar_contacto($1, 3000, true, null, 8, 'Juntó la plata')`, [id]);
  [c] = await admin(db, `select c.etapa, q.* from contactos c join contactos_calificacion q on q.contacto_id = c.id where c.id = $1`, [id]);
  assert.equal(c.etapa, 'conversacion');
  assert.equal(c.motivo_no_califica, null);
  assert.equal(c.puntaje, 8);
});

test('edición directa: datos sueltos sí, la etapa no', async () => {
  const id = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Eva')`);
  await q(db, ID.entrega, `update contactos set telefono = $2, notas = 'Prefiere audios' where id = $1`, [id, TEL.completo.slice(1)]);
  const [c] = await admin(db, 'select telefono, notas, actualizado_el > creado_el as cambio from contactos where id = $1', [id]);
  assert.equal(c.telefono, TEL.completo, 'acepta el número con código de país pero sin el +');
  assert.equal(c.notas, 'Prefiere audios');
  await assert.rejects(q(db, ID.dueno, `update contactos set etapa = 'cliente' where id = $1`, [id]), /permission denied/);
  await assert.rejects(
    q(db, ID.dueno, `insert into contactos (nombre, etapa) values ('Atajo', 'cliente')`), /permission denied/);
});

test('borrar contacto: solo admin, y no si tiene historial de llamadas', async () => {
  const id = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Spam')`);
  const borradas = await q(db, ID.entrega, `delete from contactos where id = $1 returning id`, [id]);
  assert.equal(borradas.length, 0, 'la RLS no deja que la socia borre');
  const ok = await q(db, ID.director, `delete from contactos where id = $1 returning id`, [id]);
  assert.equal(ok.length, 1);
  const otro = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => 'Con llamada')`);
  await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '2 days')`, [otro]);
  await assert.rejects(q(db, ID.director, `delete from contactos where id = $1`, [otro]), /foreign key|violates/);
});
