// Seguimiento post-call: calendario del hub de closers, reglas y permisos.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, q, v, admin, hoyLocal, sumarDias } from './ayuda.js';

let db;
before(async () => { db = await baseNueva(); });

const nuevo = (nombre) => v(db, ID.dueno, `select fn_crear_contacto(p_nombre => $1, p_etapa => 'conversacion')`, [nombre]);
const fup = async (id) => (await admin(db, 'select * from fups where id = $1', [id]))[0];
const etapa = async (id) => (await admin(db, 'select etapa from contactos where id = $1', [id]))[0].etapa;
const hoy = hoyLocal();
const dia = (d) => d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);

/** Contacto con una llamada de hace N días a la que asistió y no compró. */
async function llamadaPerdida(nombre, { dias = 1, resultado = 'seguimiento', objecion = null } = {}) {
  const c = await nuevo(nombre);
  const l = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() - make_interval(days => $2), p_closer_id => $3,
                                p_agendada_el => now() - make_interval(days => $2 + 1))`,
    [c, dias, ID.closer]);
  await v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', $2::resultado_llamada, p_objecion_principal => $3)`,
    [l, resultado, objecion]);
  return { c, l };
}

/** Como si el último mensaje hubiera sido hace unos días: así se puede anotar el siguiente hoy. */
const pasarDias = (id) => admin(db, `update fups set ultimo_envio = ultimo_envio - 5, proximo_el = $2 where id = $1`, [id, hoy]);

test('iniciar: pide asistencia sin compra y la objeción real', async () => {
  const sinObjecion = await llamadaPerdida('Ana Pérez');
  await assert.rejects(v(db, ID.closer, 'select fn_iniciar_fup($1)', [sinObjecion.l]), /objeción real/);
  const id = await v(db, ID.closer, `select fn_iniciar_fup($1, 'Lo tiene que hablar con su pareja')`, [sinObjecion.l]);
  const f = await fup(id);
  assert.equal(f.estado, 'activo');
  assert.equal(f.enviados, 0);
  assert.equal(f.responsable_id, ID.closer, 'el responsable es el closer de la llamada');
  assert.equal(dia(f.proximo_el), hoy, 'la llamada fue ayer: el primer mensaje toca hoy');
  await assert.rejects(v(db, ID.closer, `select fn_iniciar_fup($1, 'otra')`, [sinObjecion.l]), /ya tiene un seguimiento activo/);

  // Usa la objeción que se cargó con el resultado de la llamada
  const conObjecion = await llamadaPerdida('Beto', { resultado: 'no_compra', objecion: 'Le parece caro' });
  const id2 = await v(db, ID.setter, 'select fn_iniciar_fup($1)', [conObjecion.l]);
  assert.equal((await fup(id2)).objecion, 'Le parece caro');

  // Una llamada que todavía no ocurrió o que terminó en venta no lleva seguimiento
  const c3 = await nuevo('Ceci');
  const futura = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '2 days')`, [c3]);
  await assert.rejects(v(db, ID.closer, `select fn_iniciar_fup($1, 'x')`, [futura]), /no compró/);
});

test('iniciar: una llamada de hace más días empieza hoy, no en el pasado', async () => {
  const { l } = await llamadaPerdida('Dani', { dias: 6, objecion: 'Tiene que juntar el dinero' });
  const id = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [l]);
  assert.equal(dia((await fup(id)).proximo_el), hoy);
});

test('calendario: chequeo, valor, testimonio y la rotación hasta la despedida', async () => {
  const { l } = await llamadaPerdida('Eli', { objecion: 'Miedo a no tener tiempo' });
  const id = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [l]);
  const esperado = [['chequeo', 1], ['valor', 1], ['testimonio', 2], ['chequeo', 3], ['agenda', 2], ['valor', 3], ['testimonio', 2], ['despedida', 3]];
  for (const [i, [variante, dias]] of esperado.entries()) {
    if (i > 0) await pasarDias(id);
    const r = await v(db, ID.closer, 'select fn_fup_enviado($1)', [id]);
    assert.equal(r.mensaje, i + 1);
    assert.equal(r.variante, variante, `el mensaje ${i + 1} es ${variante}`);
    assert.equal(dia(r.proximo_el), sumarDias(hoy, dias), `después del mensaje ${i + 1}, el próximo va en ${dias} día(s)`);
  }
  await pasarDias(id);
  await assert.rejects(v(db, ID.closer, 'select fn_fup_enviado($1)', [id]), /Ya se mandó la despedida/);
  const eventos = await admin(db, `select detalle ->> 'variante' as v from eventos_contacto
                                   where tipo = 'fup_enviado' and detalle ->> 'fup_id' = $1 order by id`, [id]);
  assert.deepEqual(eventos.map((e) => e.v), esperado.map(([x]) => x), 'cada mensaje queda en la línea de tiempo');
});

test('calendario: nunca dos mensajes el mismo día', async () => {
  const { l } = await llamadaPerdida('Fer', { objecion: 'Lo quiere pensar' });
  const id = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [l]);
  await v(db, ID.closer, 'select fn_fup_enviado($1)', [id]);
  await assert.rejects(v(db, ID.closer, 'select fn_fup_enviado($1)', [id]), /Ya le escribiste hoy/);
});

test('cola de hoy: a quién escribirle y con qué mensaje base', async () => {
  const { c, l } = await llamadaPerdida('Gabi Ruiz', { objecion: 'Lo tiene que hablar con su socio' });
  const id = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [l]);
  const cola = await v(db, ID.setter, 'select fn_fups_hoy()');
  const item = cola.para_enviar.find((x) => x.id === id);
  assert.ok(item, 'aparece en la cola del día');
  assert.equal(item.variante, 'chequeo');
  assert.equal(item.mensaje_n, 1);
  assert.match(item.mensaje, /Gabi\?$/, 'el mensaje usa el nombre de pila');
  assert.equal(item.responsable, 'Ciro Closer');
  assert.equal(item.contacto_id, c);

  await v(db, ID.closer, 'select fn_fup_enviado($1)', [id]);
  const despues = await v(db, ID.setter, 'select fn_fups_hoy()');
  assert.ok(!despues.para_enviar.some((x) => x.id === id), 'el que ya se mandó hoy sale de la cola');

  // El mensaje de valor trae la objeción
  await pasarDias(id);
  const valor = (await v(db, ID.setter, 'select fn_fups_hoy()')).para_enviar.find((x) => x.id === id);
  assert.equal(valor.variante, 'valor');
  assert.match(valor.mensaje, /Lo tiene que hablar con su socio/);
});

test('cola de hoy: llamadas recientes que todavía no tienen seguimiento', async () => {
  const sin = await llamadaPerdida('Hugo', { objecion: 'Caro' });
  const vieja = await llamadaPerdida('Iris', { dias: 20, objecion: 'Caro' });
  const reagendado = await llamadaPerdida('Juan', { objecion: 'Quiere otra llamada' });
  await v(db, ID.dueno, `select fn_agendar_llamada($1, now() + interval '2 days')`, [reagendado.c]);
  const cola = await v(db, ID.closer, 'select fn_fups_hoy()');
  const ids = cola.para_iniciar.map((x) => x.llamada_id);
  assert.ok(ids.includes(sin.l), 'la llamada de ayer sin seguimiento aparece');
  assert.ok(!ids.includes(vieja.l), 'una de hace más de 14 días no');
  assert.ok(!ids.includes(reagendado.l), 'si ya tiene otra llamada agendada, no');
  await v(db, ID.closer, 'select fn_iniciar_fup($1)', [sin.l]);
  const despues = await v(db, ID.closer, 'select fn_fups_hoy()');
  assert.ok(!despues.para_iniciar.some((x) => x.llamada_id === sin.l), 'al iniciarlo, sale de «para iniciar»');
});

test('cerrar: respondió, no quiere y perdido', async () => {
  const a = await llamadaPerdida('Karla', { objecion: 'Pareja' });
  const fa = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [a.l]);
  await v(db, ID.closer, `select fn_cerrar_fup($1, 'respondio')`, [fa]);
  assert.equal((await fup(fa)).estado, 'respondio');
  await assert.rejects(v(db, ID.closer, 'select fn_fup_enviado($1)', [fa]), /ya está cerrado/);

  const b = await llamadaPerdida('Leo', { objecion: 'Tiempo' });
  const fb = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [b.l]);
  await assert.rejects(v(db, ID.closer, `select fn_cerrar_fup($1, 'no_quiere')`, [fb]), /Escribe qué dijo/);
  await v(db, ID.closer, `select fn_cerrar_fup($1, 'no_quiere', 'Pidió que no le escribamos más')`, [fb]);
  assert.equal(await etapa(b.c), 'perdido');
  const [ev] = await admin(db, `select detalle ->> 'motivo' as m from eventos_contacto
                                 where contacto_id = $1 and tipo = 'etapa' order by id desc limit 1`, [b.c]);
  assert.equal(ev.m, 'Pidió que no le escribamos más');

  const c = await llamadaPerdida('Mar', { objecion: 'Dinero' });
  const fc = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [c.l]);
  await assert.rejects(v(db, ID.closer, `select fn_cerrar_fup($1, 'perdido')`, [fc]), /Antes de darlo por perdido va la despedida/);
  await assert.rejects(v(db, ID.closer, `select fn_cerrar_fup($1, 'compro')`, [fc]), /se cierra solo/);
});

test('despedida sin respuesta: aparece para cerrar como perdido', async () => {
  const { c, l } = await llamadaPerdida('Nora', { objecion: 'Lo va a pensar' });
  const id = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [l]);
  await admin(db, `update fups set enviados = 7, ultimo_envio = $2::date - 2, proximo_el = $2 where id = $1`, [id, hoy]);
  await v(db, ID.closer, 'select fn_fup_enviado($1)', [id]);
  await admin(db, `update fups set ultimo_envio = ultimo_envio - 3, proximo_el = $2 where id = $1`, [id, hoy]);
  const cola = await v(db, ID.closer, 'select fn_fups_hoy()');
  assert.ok(cola.despedidas_sin_respuesta.some((x) => x.id === id));
  assert.ok(!cola.para_enviar.some((x) => x.id === id));
  await v(db, ID.closer, `select fn_cerrar_fup($1, 'perdido')`, [id]);
  const f = await fup(id);
  assert.equal(f.estado, 'perdido');
  assert.equal(f.motivo_cierre, 'Sin respuesta después de la despedida');
  assert.equal(await etapa(c), 'perdido');
});

test('si compra, el seguimiento se cierra solo', async () => {
  const { c, l } = await llamadaPerdida('Olga', { objecion: 'Esperaba el sueldo' });
  const id = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [l]);
  await v(db, ID.closer, 'select fn_fup_enviado($1)', [id]);
  await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000)`, [c]);
  const f = await fup(id);
  assert.equal(f.estado, 'compro');
  assert.ok(f.cerrado_el);
  const cola = await v(db, ID.closer, 'select fn_fups_hoy()');
  assert.ok(!cola.para_enviar.some((x) => x.id === id));
  await assert.rejects(v(db, ID.closer, `select fn_iniciar_fup($1, 'x')`, [l]), /ya compró/);
});

test('permisos: opera quien opera; nadie lo cambia sin las funciones', async () => {
  const { l } = await llamadaPerdida('Pía', { objecion: 'Caro' });
  await assert.rejects(v(db, ID.entrega, 'select fn_iniciar_fup($1)', [l]), /No tienes permiso/);
  await assert.rejects(v(db, ID.extrano, 'select fn_iniciar_fup($1)', [l]), /No tienes permiso/);
  const id = await v(db, ID.setter, 'select fn_iniciar_fup($1)', [l]);
  await assert.rejects(v(db, ID.entrega, 'select fn_fup_enviado($1)', [id]), /No tienes permiso/);
  await assert.rejects(v(db, ID.extrano, 'select fn_fups_hoy()'), /No tienes acceso/);

  // Todo el equipo lo ve; nadie lo edita directo
  assert.equal((await q(db, ID.entrega, 'select id from fups where id = $1', [id])).length, 1);
  assert.equal((await q(db, ID.extrano, 'select id from fups where id = $1', [id])).length, 0);
  await assert.rejects(q(db, ID.dueno, `update fups set enviados = 5 where id = $1`, [id]), /permission denied/);
  await assert.rejects(q(db, ID.dueno, `insert into fups (contacto_id, llamada_id, objecion, proximo_el)
                                        select contacto_id, llamada_id, 'x', current_date from fups where id = $1`, [id]),
    /permission denied/);
  await assert.rejects(q(db, ID.dueno, 'delete from fups where id = $1', [id]), /permission denied/);
});

test('línea de tiempo: el setter (que no ve la plata) ve los eventos del seguimiento', async () => {
  const { c, l } = await llamadaPerdida('Quique', { objecion: 'Pareja' });
  const id = await v(db, ID.closer, 'select fn_iniciar_fup($1)', [l]);
  await v(db, ID.closer, 'select fn_fup_enviado($1)', [id]);
  const tipos = (await q(db, ID.setter, `select tipo from eventos_contacto where contacto_id = $1 and tipo like 'fup%' order by id`, [c]))
    .map((x) => x.tipo);
  assert.deepEqual(tipos, ['fup_iniciado', 'fup_enviado']);
  const auditado = await admin(db, `select count(*)::int as n from auditoria where tabla = 'fups' and registro_id = $1`, [id]);
  assert.ok(auditado[0].n >= 2, 'cada cambio queda en la auditoría');
});
