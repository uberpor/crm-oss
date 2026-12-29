// La actualización diaria de Instagram y el permiso de Meta: cuándo toca, reintentos, y que ninguna clave salga de la base.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { admin, baseNueva, ID, q, v, ZONA } from './ayuda.js';

const URL = 'https://proyecto.supabase.co/functions/v1/metricas';
const CLAVE = 'permiso-renovado-de-mentira';
let db;
before(async () => { db = await baseNueva(); });
beforeEach(() => admin(db, 'delete from vault.secrets; ').then(() => db.exec('delete from cron.job; delete from net.pedidos; delete from interno.metricas_tarea; delete from interno.metricas_conexion; delete from public.importaciones_contenido;')));
const uno = async (sql, p = []) => Object.values((await admin(db, sql, p))[0] ?? {})[0];
const programar = () => uno('select interno.metricas_programar($1)', [URL]);
/** Un momento en la hora del negocio. */
const local = (t) => uno(`select ($1::timestamp at time zone '${ZONA}')`, [t]);
const disparar = async (t) => uno('select interno.metricas_disparar($1::timestamptz)', [await local(t)]);
const quedo = async (estado, t, fuente = 'meta') => admin(db, `insert into public.importaciones_contenido (fuente, estado, hecha_el) values ($1, $2, $3::timestamptz)`, [fuente, estado, await local(t)]);
const estado = (quien = ID.dueno) => v(db, quien, 'select fn_metricas_estado()');
const tomar = (h = 'h1') => uno('select interno.metricas_clave($1)', [h]);

test('apagada no hace nada; encendida corre una sola vez por día, después de las 6 del negocio', async () => {
  assert.equal(await disparar('2026-12-20 07:17'), false);
  await programar();
  assert.equal(await disparar('2026-12-20 05:17'), false);
  assert.equal(await disparar('2026-12-20 06:17'), true);
  assert.equal(await disparar('2026-12-20 06:18'), false, 'no se repite mientras la anterior trabaja');
  await quedo('ok', '2026-12-20 06:19');
  for (const h of ['07', '12', '23']) assert.equal(await disparar(`2026-12-20 ${h}:17`), false, 'ya salió bien');
  assert.equal(await disparar('2026-12-21 06:17'), true, 'al otro día, otra vez');
  const pedidos = await admin(db, 'select * from net.pedidos');
  assert.equal(pedidos.length, 2);
  assert.equal(pedidos[0].url, URL);
  assert.equal(pedidos[0].headers['x-crm-secreto'], await uno(`select interno.leer_del_vault('metricas_tarea')`));
  assert.ok(pedidos[0].headers['x-crm-secreto'].length >= 32);
});

test('si falla, prueba de nuevo 1, 3 y 6 horas después, y no más de 4 veces en el día', async () => {
  await programar();
  const horas = [];
  for (let h = 0; h < 24; h++) {
    const t = `2026-12-20 ${String(h).padStart(2, '0')}:17`;
    if (await disparar(t)) { horas.push(h); await quedo('error', t); }
  }
  assert.deepEqual(horas, [6, 7, 10, 16]);
  assert.equal(await disparar('2026-12-21 06:17'), true);
});

test('una carga por CSV no cuenta como la actualización de Instagram; una manual sí', async () => {
  await programar();
  await quedo('ok', '2026-12-20 06:01', 'csv');
  assert.equal(await disparar('2026-12-20 06:17'), true);
  await quedo('ok', '2026-12-21 00:30');
  assert.equal(await disparar('2026-12-21 06:17'), false);
});

test('encenderla dos veces deja una sola tarea; apagarla borra el secreto; una dirección rara no entra', async () => {
  await programar();
  const antes = await uno(`select interno.leer_del_vault('metricas_tarea')`);
  await programar();
  assert.notEqual(await uno(`select interno.leer_del_vault('metricas_tarea')`), antes);
  assert.deepEqual((await admin(db, 'select jobname, schedule from cron.job')), [{ jobname: 'metricas-diarias', schedule: '17 * * * *' }]);
  await assert.rejects(uno(`select interno.metricas_programar('http://otro.com/x')`), /no es válida/);
  await uno('select interno.metricas_apagar()');
  await uno('select interno.metricas_apagar()');
  assert.equal((await admin(db, 'select 1 from cron.job')).length + (await admin(db, 'select 1 from vault.secrets')).length, 0);
  assert.equal((await estado()).diaria, null);
});

test('el permiso se renueva con 30 días de margen, un intento por día, y pegar otra clave olvida la vieja', async () => {
  assert.deepEqual(await tomar(), { clave: null, renovar: true }, 'recién pegada no se sabe cuándo vence: se intenta');
  assert.deepEqual(await tomar(), { clave: null, renovar: false }, 'dos a la vez no la renuevan dos veces');
  await uno(`select interno.metricas_no_renovada('h1', 'Instagram no respondió.')`);
  assert.equal((await estado()).permiso.error, 'Instagram no respondió.');
  await admin(db, `update interno.metricas_conexion set intento_el = now() - interval '21 hours'`);
  assert.equal((await tomar()).renovar, true);
  await uno(`select interno.metricas_renovada('h1', $1, $2)`, [CLAVE, 60 * 86400]);
  assert.equal((await estado()).permiso.error, null);
  await admin(db, `update interno.metricas_conexion set intento_el = null`);
  assert.deepEqual(await tomar(), { clave: CLAVE, renovar: false }, 'faltan 60 días');
  await admin(db, `update interno.metricas_conexion set vence_el = now() + interval '29 days'`);
  assert.deepEqual(await tomar(), { clave: CLAVE, renovar: true });

  assert.deepEqual(await tomar('h2'), { clave: null, renovar: true }, 'pegaron otra: manda la nueva');
  await uno(`select interno.metricas_renovada('h1', 'atrasada', 86400)`);
  assert.equal((await tomar('h2')).clave, null, 'una renovación atrasada de la vieja no la pisa');
});

test('la página ve fechas y errores, nunca claves; y nadie llega a la base ni al respaldo por otro lado', async () => {
  await programar();
  await tomar();
  await uno(`select interno.metricas_renovada('h1', $1, 5000000)`, [CLAVE]);
  await disparar('2026-12-20 06:17');
  const secreto = await uno(`select interno.leer_del_vault('metricas_tarea')`);
  const visto = JSON.stringify(await estado(ID.setter));
  const respaldo = JSON.stringify(await uno('select interno.exportar()'));
  for (const s of [CLAVE, secreto, 'h1']) assert.ok(!visto.includes(s));
  for (const s of [CLAVE, secreto]) assert.ok(!respaldo.includes(s));
  assert.equal((await estado()).diaria.sin_respuesta, true);
  await quedo('error', '2026-12-20 06:18');
  const e = await estado();
  assert.deepEqual([e.diaria.sin_respuesta, e.fallo.fuente], [false, 'meta']);
  await assert.rejects(estado(ID.extrano), /acceso/);
  for (const sql of ['select * from interno.metricas_conexion', `select interno.metricas_clave('h1')`, `select interno.leer_del_vault('metricas_meta')`, 'select interno.metricas_disparar()']) {
    await assert.rejects(q(db, ID.dueno, sql), /permission denied/);
  }
});
