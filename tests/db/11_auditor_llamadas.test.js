// Auditor de llamadas: el agente guarda su feedback con el minuto exacto; cada closer ve solo lo suyo.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, q, v, admin } from './ayuda.js';

let db;
before(async () => { db = await baseNueva(); });

const FATHOM = 'https://fathom.video/share/abc123';
async function llamada(nombre, { closer = ID.closer, link = FATHOM, asistio = true } = {}) {
  const c = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => $1)`, [nombre]);
  const l = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() - interval '1 day', p_closer_id => $2,
                                   p_agendada_el => now() - interval '3 days')`, [c, closer]);
  if (asistio) {
    await v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'seguimiento'::resultado_llamada, p_grabacion_url => $2)`, [l, link]);
  }
  return l;
}
const H = [
  { minuto: '12:40', etiqueta: 'precio-antes-de-valor', que_paso: 'Dio el precio antes de cerrar el dolor', costo: 'El lead se enfrió', que_decir: '«Antes del precio, ¿qué cambiaría para ti si lo resolvemos?»', regla: 'C-04' },
  { minuto: '03:05', etiqueta: 'sin-marco', que_paso: 'No explicó cómo iba a ser la llamada' },
];
const guardar = (quien, l, h = H, extra = {}) => v(db, quien,
  `select fn_guardar_auditoria($1, $2::jsonb, $3, $4, $5)`, [l, JSON.stringify(h), extra.puntaje ?? 72.5, extra.resumen ?? 'Seguimiento: 2 puntos', extra.feedback ?? 'Buen arranque…']);

test('guardar: solo quien administra, con minuto exacto, ordenado por minuto y con segundos', async () => {
  const l = await llamada('Ana Auditada');
  await assert.rejects(guardar(ID.closer, l), /Solo quien administra/);
  await assert.rejects(guardar(ID.setter, l), /Solo quien administra/);
  const id = await guardar(ID.director, l);
  const [a] = await admin(db, 'select * from auditorias_llamada where id = $1', [id]);
  assert.equal(a.closer_id, ID.closer, 'queda a nombre del closer de la llamada');
  assert.equal(Number(a.puntaje), 72.5);
  assert.deepEqual(a.hallazgos.map((h) => [h.minuto, h.segundos]), [['03:05', 185], ['12:40', 760]], 'en el orden de la llamada');
  assert.equal(a.hallazgos[1].que_decir, '«Antes del precio, ¿qué cambiaría para ti si lo resolvemos?»');
  assert.equal(a.hallazgos[0].costo, undefined, 'lo vacío no se guarda');
  await assert.rejects(guardar(ID.dueno, l, [{ etiqueta: 'x', que_paso: 'algo' }]), /minuto exacto/);
  await assert.rejects(guardar(ID.dueno, l, [{ minuto: '12.40', que_paso: 'algo' }]), /minuto exacto/);
  await assert.rejects(guardar(ID.dueno, l, [{ minuto: '01:02:03' }]), /qué pasó/);
  await assert.rejects(guardar(ID.dueno, l, H, { puntaje: 120 }), /0 a 100/);
  const largo = await guardar(ID.dueno, l, [{ minuto: '1:02:03', que_paso: 'Pasada la hora' }]);
  assert.equal((await admin(db, 'select hallazgos from auditorias_llamada where id = $1', [largo]))[0].hallazgos[0].segundos, 3723);
});

test('guardar: pide asistencia y el link de la grabación; volver a guardar reemplaza y vuelve a «sin ver»', async () => {
  await assert.rejects(guardar(ID.dueno, await llamada('Sin asistencia', { asistio: false })), /asistió/);
  const sinLink = await llamada('Sin link', { link: null });
  await assert.rejects(guardar(ID.dueno, sinLink), /link de la grabación/);
  const l = await llamada('Beto Dos Veces');
  const id = await guardar(ID.dueno, l);
  await v(db, ID.closer, 'select fn_auditoria_vista($1)', [id]);
  assert.ok((await admin(db, 'select visto_el from auditorias_llamada where id = $1', [id]))[0].visto_el);
  const id2 = await guardar(ID.dueno, l, [H[0]], { puntaje: 90 });
  assert.equal(id2, id, 'una auditoría por llamada');
  const [a] = await admin(db, 'select * from auditorias_llamada where id = $1', [id]);
  assert.equal(a.visto_el, null);
  assert.equal(a.hallazgos.length, 1);
  assert.equal(Number(a.puntaje), 90);
});

test('ver: el closer solo las suyas; quien administra todas; setter y entrega nada', async () => {
  const otro = await llamada('De otro closer', { closer: ID.dueno });
  const idOtro = await guardar(ID.dueno, otro);
  const mias = await q(db, ID.closer, 'select closer_id from v_auditorias');
  assert.ok(mias.length >= 1 && mias.every((x) => x.closer_id === ID.closer));
  assert.ok((await q(db, ID.director, 'select id from v_auditorias')).some((x) => x.id === idOtro));
  assert.equal((await q(db, ID.setter, 'select id from v_auditorias')).length, 0);
  assert.equal((await q(db, ID.entrega, 'select id from auditorias_llamada')).length, 0);
  await assert.rejects(v(db, ID.closer, 'select fn_auditoria_vista($1)', [idOtro]), /Solo el closer/);
  await assert.rejects(q(db, ID.director, `update auditorias_llamada set puntaje = 1`), /permission|permiso/);
  const [fila] = await q(db, ID.closer, 'select contacto_nombre, grabacion_url, n_hallazgos from v_auditorias limit 1');
  assert.ok(fila.contacto_nombre && fila.grabacion_url && fila.n_hallazgos >= 1);
});

test('pendientes: llamadas con link que el agente todavía no revisó (solo para quien administra)', async () => {
  const antes = await v(db, ID.dueno, 'select fn_auditorias_pendientes()');
  await llamada('Pendiente de auditar');
  assert.equal(await v(db, ID.dueno, 'select fn_auditorias_pendientes()'), antes + 1);
  assert.equal(await v(db, ID.closer, 'select fn_auditorias_pendientes()'), null);
});
