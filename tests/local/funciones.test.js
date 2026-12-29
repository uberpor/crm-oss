// Invitaciones, Calendly y el servidor local: quién puede qué, y que nadie se cuele.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firmar } from '../../supabase/functions/calendly/firma.ts';
import { CLAVE_DEMO, correoDemo, iniciar } from '../../scripts/local/servidor.mjs';
import { CLIENTE } from '../db/ayuda.js';

// Un puerto libre: así se pueden probar dos CRM a la vez en la misma computadora
const puertoLibre = () => new Promise((ok, mal) => { const x = createServer().once('error', mal).listen(0, '127.0.0.1', () => { const { port } = x.address(); x.close(() => ok(port)); }); });
const CALENDLY = 'clave-de-calendly-de-prueba';
const MANYCHAT = 'secreto-de-manychat-de-prueba-0123456789';
let s;
before(async () => {
  const web = mkdtempSync(join(tmpdir(), 'crm-web-'));
  writeFileSync(join(web, 'index.html'), '<p>web</p>');
  s = await iniciar({ puerto: await puertoLibre(), web, claveCalendly: CALENDLY, secretoManychat: MANYCHAT });
});
after(() => s.cerrar());

const pedir = async (ruta, { token, metodo = 'POST', cuerpo, cabeceras = {} } = {}) => {
  const r = await fetch(s.origen + ruta, {
    method: metodo, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...cabeceras },
    body: cuerpo === undefined ? undefined : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos = texto;
  try { datos = JSON.parse(texto); } catch { /* no era JSON */ }
  return { estado: r.status, datos };
};
const entrar = async (rol) => (await pedir('/auth/v1/token?grant_type=password', { cuerpo: { email: correoDemo(rol), password: CLAVE_DEMO } })).datos.access_token;
const usuarios = (token, cuerpo) => pedir('/functions/v1/admin-usuarios', { token, cuerpo: { sitio: s.origen, ...cuerpo } });

test('invitar: hace falta sesión y permiso de administrar', async () => {
  assert.equal((await usuarios(null, { accion: 'estado' })).estado, 401);
  assert.equal((await usuarios('a.b.c', { accion: 'estado' })).estado, 401);
  const sinPermiso = Object.keys(CLIENTE.roles).find((r) => !CLIENTE.roles[r].administra);
  if (sinPermiso) assert.equal((await usuarios(await entrar(sinPermiso), { accion: 'invitar', email: 'x@y.com', nombre: 'X', rol: 'dueno' })).estado, 403);
});

test('invitar: solo genera enlaces hacia el propio CRM (no hacia una página falsa)', async () => {
  const token = await entrar('dueno');
  const r = await usuarios(token, { accion: 'invitar', email: 'x@y.com', nombre: 'X', rol: 'dueno', sitio: 'https://crm-falso.com' });
  assert.equal(r.estado, 400);
  assert.match(r.datos.error, /no está permitida/);
});

test('invitar: revisa los datos; el enlace sirve una sola vez y el estado avanza paso a paso', async () => {
  const token = await entrar('dueno');
  for (const [malo, re] of [[{ email: 'x', nombre: 'X', rol: 'dueno' }, /correo/], [{ email: 'x@y.com', nombre: ' ', rol: 'dueno' }, /nombre/],
    [{ email: 'x@y.com', nombre: 'X', rol: 'jefazo' }, /rol/], [{ email: correoDemo('dueno'), nombre: 'X', rol: 'dueno' }, /Ya existe/]]) {
    assert.match((await usuarios(token, { accion: 'invitar', ...malo })).datos.error, re);
  }
  const rol = Object.keys(CLIENTE.roles).at(-1);
  const { datos } = await usuarios(token, { accion: 'invitar', email: 'Nueva@Cliente.com', nombre: 'Nueva', rol });
  const estado = async () => (await usuarios(token, { accion: 'estado' })).datos.usuarios.find((u) => u.id === datos.perfil_id);
  assert.deepEqual(await estado(), { id: datos.perfil_id, ultimo_ingreso: null, clave_creada_el: null });
  const hash = new URLSearchParams(datos.enlace.split('?')[1]).get('token_hash');
  const verificar = () => pedir('/auth/v1/verify', { cuerpo: { token_hash: hash, type: 'invite' } });
  const sesion = await verificar();
  assert.equal(sesion.estado, 200);
  assert.equal((await verificar()).estado, 403, 'la segunda vez no sirve');
  assert.ok((await estado()).ultimo_ingreso);
  assert.equal((await estado()).clave_creada_el, null, 'abrir el enlace no es haber creado la contraseña');
  assert.equal((await usuarios(token, { accion: 'enlace_acceso', perfil_id: 'no-es-un-id' })).estado, 404);
});

test('enlace de acceso: queda en el historial quién lo creó y para quién', async () => {
  const token = await entrar('dueno');
  const leer = async (ruta) => (await pedir(ruta, { metodo: 'GET', token })).datos;
  const [yo] = await leer(`/rest/v1/perfiles?select=id,nombre&email=eq.${correoDemo('dueno')}`);
  assert.equal((await usuarios(token, { accion: 'enlace_acceso', perfil_id: yo.id })).estado, 200);
  const [a] = await leer('/rest/v1/auditoria?select=tabla,registro_id,accion,autor_id&order=id.desc&limit=1');
  assert.deepEqual(a, { tabla: 'perfiles', registro_id: yo.id, accion: `enlace de acceso creado para ${yo.nombre}`, autor_id: yo.id });
});

test('sin sesión no se leen datos, nadie se registra solo y un token falso no sirve', async () => {
  assert.equal((await pedir('/rest/v1/contactos?select=*', { metodo: 'GET' })).estado, 403);
  assert.equal((await pedir('/rest/v1/rpc/fn_plata', { cuerpo: {} })).estado, 403);
  assert.equal((await pedir('/auth/v1/signup', { cuerpo: { email: 'a@b.c', password: 'x'.repeat(12) } })).datos.error_code, 'signup_disabled');
  const bueno = await entrar('dueno');
  const [h, , f] = bueno.split('.');
  const otro = Buffer.from(JSON.stringify({ sub: '00000000-0000-4000-8000-000000000001', exp: 9e9 })).toString('base64url');
  assert.equal((await pedir('/rest/v1/contactos?select=*', { metodo: 'GET', token: `${h}.${otro}.${f}` })).estado, 403);
  assert.equal((await pedir('/rest/v1/contactos?select=*', { metodo: 'GET', token: bueno })).estado, 200);
});

test('el servidor local avisa si la web pide algo que no imita (no inventa)', async () => {
  const token = await entrar('dueno');
  const r = await pedir('/rest/v1/contactos?nombre=fts.ana', { metodo: 'GET', token });
  assert.equal(r.estado, 400);
  assert.match(r.datos.message, /no imitado/);
  assert.equal((await pedir('/rest/v1/contactos', { metodo: 'DELETE', token })).estado, 400, 'nunca borra sin filtro');
});

test('Calendly: solo entra lo que viene firmado', async () => {
  const cuerpo = JSON.stringify({ event: 'invitee.canceled', payload: { uri: 'https://api.calendly.com/x' } });
  assert.equal((await pedir('/functions/v1/calendly', { cuerpo })).estado, 401);
  const t = String(Math.floor(Date.now() / 1000));
  const firma = async (clave) => ({ 'calendly-webhook-signature': `t=${t},v1=${await firmar(clave, t, cuerpo)}` });
  assert.equal((await pedir('/functions/v1/calendly', { cuerpo, cabeceras: await firma('otra') })).estado, 401);
  const bien = await pedir('/functions/v1/calendly', { cuerpo, cabeceras: await firma(CALENDLY) });
  assert.equal(bien.estado, 200);
  assert.match(bien.datos.resultado, /no encontré esa reserva/);
});

test('manychat: con el secreto entra una sola vez; sin él, nada', async () => {
  const cuerpo = { tipo: 'comento', manychat_id: '9001', palabra: 'GUIA', reel: 'https://www.instagram.com/reel/PRUEBA2222/' };
  const avisar = (clave) => pedir('/functions/v1/manychat', { cuerpo, cabeceras: clave ? { 'x-crm-secreto': clave } : {} });
  assert.equal((await avisar()).estado, 401);
  assert.equal((await avisar('falso')).estado, 401);
  assert.equal((await avisar(MANYCHAT)).datos.resultado, 'registrado');
  assert.match((await avisar(MANYCHAT)).datos.resultado, /repetido/);
});

test('metricas: pide sesión de administrador y, sin Instagram conectado, manda al CSV', async () => {
  assert.equal((await pedir('/functions/v1/metricas')).estado, 401);
  const r = await pedir('/functions/v1/metricas', { token: await entrar('dueno') });
  assert.equal(r.estado, 503);
  assert.match(r.datos.error, /CSV/);
  const sinPermiso = Object.keys(CLIENTE.roles).find((x) => !CLIENTE.roles[x].administra);
  if (sinPermiso) assert.equal((await pedir('/functions/v1/metricas', { token: await entrar(sinPermiso) })).estado, 403);
});
