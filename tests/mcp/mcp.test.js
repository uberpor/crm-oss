// Pruebas del conector de Claude Code contra una base local (PGlite).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { types } from '@electric-sql/pglite';
import { baseNueva, CLIENTE, ID, ZONA, v, admin } from '../db/ayuda.js';
import { prefijoClave, servidorMcp } from '../../scripts/aplicar-cliente.mjs';
import { crearManejador } from '../../supabase/functions/mcp/core.ts';

const crudo = (x) => x;
const parsers = { [types.TIMESTAMPTZ]: crudo, [types.TIMESTAMP]: crudo, [types.DATE]: crudo };

let db;
let manejar;
let claveNico;
let claveEntrega;
let rpcId = 0;

before(async () => {
  db = await baseNueva();
  manejar = crearManejador({
    autenticar: async (clave) => (await db.query('select interno.conector_usuario($1) as uid', [clave])).rows[0].uid,
    conTransaccion: (soloLectura, trabajo) =>
      db.transaction(async (tx) => {
        if (soloLectura) await tx.query('set transaction read only');
        return trabajo(async (texto, params = []) => (await tx.query(texto, params, { parsers })).rows);
      }),
  });
  claveNico = (await v(db, ID.director, `select fn_crear_clave('Pruebas', 5)`)).clave;
  claveEntrega = (await v(db, ID.entrega, `select fn_crear_clave('Pruebas', 5)`)).clave;
});

async function rpc(clave, method, params, { crudoHttp = false } = {}) {
  const res = await manejar(new Request('http://local/functions/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(clave ? { authorization: `Bearer ${clave}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  }));
  if (crudoHttp) return res;
  return res.json();
}
async function tool(clave, name, args = {}) {
  const r = await rpc(clave, 'tools/call', { name, arguments: args });
  const texto = r.result.content[0].text;
  return { error: r.result.isError ? texto : null, datos: r.result.isError ? null : JSON.parse(texto) };
}

test('sin clave o con una clave falsa responde 401 con instrucciones', async () => {
  const sin = await rpc(null, 'tools/list', {}, { crudoHttp: true });
  assert.equal(sin.status, 401);
  assert.match((await sin.json()).error.message, /CONECTAR-CRM/);
  const falsa = await rpc(`${prefijoClave(CLIENTE)}_` + '0'.repeat(64), 'tools/list', {}, { crudoHttp: true });
  assert.equal(falsa.status, 401);
  assert.match((await falsa.json()).error.message, /venció|revocaron/);
});

test('protocolo MCP: initialize, notificación, tools/list y ping', async () => {
  const ini = await rpc(claveNico, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: 'x' } });
  assert.equal(ini.result.protocolVersion, '2025-06-18');
  assert.ok(ini.result.capabilities.tools);
  assert.match(ini.result.instructions, /SIN DATO/);
  assert.ok(ini.result.instructions.includes(CLIENTE.marca));
  assert.equal(ini.result.serverInfo.name, servidorMcp(CLIENTE));
  const notif = await manejar(new Request('http://local/mcp', {
    method: 'POST', headers: { authorization: `Bearer ${claveNico}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  }));
  assert.equal(notif.status, 202);
  const lista = await rpc(claveNico, 'tools/list', {});
  assert.deepEqual(lista.result.tools.map((t) => t.name),
    ['crm_quien_soy', 'crm_esquema', 'crm_leer', 'crm_consultar', 'crm_ejecutar', 'crm_insertar', 'crm_actualizar', 'crm_borrar']);
  assert.deepEqual((await rpc(claveNico, 'ping', {})).result, {});
  assert.equal((await rpc(claveNico, 'metodo/raro', {})).error.code, -32601);
  const get = await manejar(new Request('http://local/mcp', { method: 'GET', headers: { authorization: `Bearer ${claveNico}` } }));
  assert.equal(get.status, 405);
});

test('crm_quien_soy dice quién es, su rol y la fecha del negocio', async () => {
  const { datos } = await tool(claveNico, 'crm_quien_soy');
  assert.equal(datos.nombre, 'Dani Directora');
  assert.equal(datos.zona_horaria, ZONA);
  assert.equal(datos.ve_la_plata, true);
  assert.equal(datos.rol, 'director');
  assert.equal(datos.puede_cobrar, true);
  assert.match(datos.hoy_local, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(datos.clave.nombre, 'Pruebas');
  const entrega = await tool(claveEntrega, 'crm_quien_soy');
  assert.equal(entrega.datos.rol, 'entrega');
  assert.equal(entrega.datos.puede_cobrar, false);
});

test('crm_esquema lista tablas, columnas editables y funciones con su clase', async () => {
  const { datos } = await tool(claveNico, 'crm_esquema');
  assert.ok(datos.tablas.v_ventas);
  assert.ok(datos.tablas.cobros.columnas.find((c) => c.columna === 'nota').editable_directo.includes('actualizar'));
  assert.equal(datos.tablas.cobros.columnas.find((c) => c.columna === 'estado').editable_directo, undefined);
  const pago = datos.funciones.find((f) => f.nombre === 'fn_registrar_pago');
  assert.equal(pago.clase, 'cambio');
  assert.equal(pago.argumentos[0].nombre, 'p_cobro_id');
  assert.equal(pago.argumentos[0].opcional, false);
  assert.equal(datos.funciones.find((f) => f.nombre === 'fn_plata').clase, 'consulta');
  assert.deepEqual(datos.valores_posibles.estado_llamada, ['agendada', 'asistio', 'no_show', 'cancelada', 'reagendada']);
  const filtrado = await tool(claveNico, 'crm_esquema', { buscar: 'reembolso' });
  assert.ok(filtrado.datos.funciones.every((f) => /reembolso/i.test(f.nombre + f.descripcion)));
});

test('flujo completo por el conector: contacto → llamada → venta → pago, con la plata al día', async () => {
  const c = await tool(claveNico, 'crm_ejecutar', { funcion: 'fn_crear_contacto', argumentos: { p_nombre: 'Rosa', p_instagram: '@rosa.viaja', p_etapa: 'conversacion' } });
  assert.equal(c.error, null);
  const contacto = c.datos;
  const l = await tool(claveNico, 'crm_ejecutar', {
    funcion: 'fn_agendar_llamada',
    argumentos: { p_contacto_id: contacto, p_inicio: new Date(Date.now() - 3600e3).toISOString(), p_agendada_el: new Date(Date.now() - 86400e3).toISOString() },
  });
  assert.equal(l.error, null);
  const r = await tool(claveNico, 'crm_ejecutar', {
    funcion: 'fn_resultado_llamada',
    argumentos: { p_llamada_id: l.datos, p_estado: 'asistio', p_resultado: 'venta', p_grabacion_url: 'https://fathom.video/share/x' },
  });
  assert.deepEqual(r.datos, { ok: true });
  const venta = await tool(claveNico, 'crm_ejecutar', {
    funcion: 'fn_crear_venta',
    argumentos: { p_contacto_id: contacto, p_servicio: 'Programa 1 a 1', p_precio_pactado: 1200, p_llamada_id: l.datos,
      p_cuotas: [{ monto: 600, vence_el: new Date().toISOString().slice(0, 10), pagado: true }, { monto: 600, vence_el: '2099-01-01' }] },
  });
  assert.equal(venta.error?.includes('3 años') ?? false, true, 'valida el vencimiento');
  const venta2 = await tool(claveNico, 'crm_ejecutar', {
    funcion: 'fn_crear_venta',
    argumentos: { p_contacto_id: contacto, p_servicio: 'Programa 1 a 1', p_precio_pactado: 1200, p_llamada_id: l.datos },
  });
  assert.equal(venta2.error, null);
  const cuotas = await tool(claveNico, 'crm_leer', { tabla: 'v_cobros', filtros: { venta_id: venta2.datos }, columnas: ['id', 'monto', 'estado', 'vence_el'] });
  assert.equal(cuotas.datos.cantidad, 1);
  const pago = await tool(claveNico, 'crm_ejecutar', { funcion: 'fn_registrar_pago', argumentos: { p_cobro_id: cuotas.datos.filas[0].id, p_referencia: 'op 55' } });
  assert.equal(pago.error, null);
  const plata = await tool(claveEntrega, 'crm_consultar', { funcion: 'fn_plata' });
  assert.equal(Number(plata.datos.cash_cobrado), 1200);
  assert.equal(Number(plata.datos.comisiones[0].comision), 240);
  const [ev] = await admin(db, `select via, autor_id from auditoria where tabla = 'cobros' and accion = 'update' order by id desc limit 1`);
  assert.deepEqual(ev, { via: 'conector', autor_id: ID.director });
});

test('crm_leer: filtros, orden, columnas y paginación; fechas en la hora del negocio', async () => {
  for (const n of ['Uno', 'Dos', 'Tres']) await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => $1, p_interes => 'Canadá')`, [n]);
  const r = await tool(claveNico, 'crm_leer', { tabla: 'contactos', columnas: ['nombre', 'creado_el'], filtros: { interes: 'Canadá', nombre: { in: ['Uno', 'Tres'] } }, orden: '-nombre' });
  assert.deepEqual(r.datos.filas.map((f) => f.nombre), ['Uno', 'Tres']);
  const horaLocal = new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const cerca = [0, 60e3, 120e3].map((ms) => horaLocal.format(new Date(Date.now() - ms)));
  assert.ok(cerca.includes(r.datos.filas[0].creado_el.slice(11, 16)), 'la hora viene en la zona del negocio');
  const p = await tool(claveNico, 'crm_leer', { tabla: 'contactos', filtros: { interes: { ilike: 'can%' } }, limite: 2 });
  assert.equal(p.datos.hay_mas, true);
  assert.equal(p.datos.siguiente_desde, 2);
  const nulos = await tool(claveNico, 'crm_leer', { tabla: 'contactos', filtros: { email: { is: null } }, limite: 1 });
  assert.equal(nulos.error, null);
  const mala = await tool(claveNico, 'crm_leer', { tabla: 'contactos', filtros: { no_existe: 1 } });
  assert.match(mala.error, /no tiene la columna/);
  const otra = await tool(claveNico, 'crm_leer', { tabla: 'pg_shadow' });
  assert.match(otra.error, /No existe la tabla/);
  const inyeccion = await tool(claveNico, 'crm_leer', { tabla: 'contactos', filtros: { nombre: "x' or '1'='1" } });
  assert.equal(inyeccion.datos.cantidad, 0);
});

test('candados: plata y estados no se tocan directo; consultar no cambia nada', async () => {
  const [cobro] = await admin(db, `select id from cobros limit 1`);
  const directo = await tool(claveNico, 'crm_actualizar', { tabla: 'cobros', id: cobro.id, cambios: { estado: 'anulado' } });
  assert.match(directo.error, /no se cambia directo.*crm_ejecutar/);
  const insertar = await tool(claveNico, 'crm_insertar', { tabla: 'ventas', fila: { servicio: 'x' } });
  assert.match(insertar.error, /no se carga directo/);
  const ejecutarLectura = await tool(claveNico, 'crm_ejecutar', { funcion: 'fn_plata' });
  assert.match(ejecutarLectura.error, /solo lectura/);
  const consultarCambio = await tool(claveNico, 'crm_consultar', { funcion: 'fn_registrar_pago', argumentos: { p_cobro_id: cobro.id } });
  assert.match(consultarCambio.error, /cambia datos/);
  const argMalo = await tool(claveNico, 'crm_ejecutar', { funcion: 'fn_registrar_pago', argumentos: { p_inventado: 1 } });
  assert.match(argMalo.error, /no tiene el argumento/);
  const falta = await tool(claveNico, 'crm_ejecutar', { funcion: 'fn_registrar_pago', argumentos: {} });
  assert.match(falta.error, /le falta: p_cobro_id/);
});

test('el conector respeta el rol: entrega lee todo pero no cobra', async () => {
  const [cobro] = await admin(db, `select id from cobros where estado = 'pendiente' limit 1`);
  const ventas = await tool(claveEntrega, 'crm_leer', { tabla: 'v_ventas' });
  assert.ok(ventas.datos.cantidad >= 1);
  if (cobro) {
    const pagar = await tool(claveEntrega, 'crm_ejecutar', { funcion: 'fn_registrar_pago', argumentos: { p_cobro_id: cobro.id } });
    assert.match(pagar.error, /No tienes permiso/);
  }
  const contacto = (await admin(db, 'select id from contactos limit 1'))[0].id;
  const nota = await tool(claveEntrega, 'crm_insertar', { tabla: 'seguimientos', fila: { contacto_id: contacto, nota: 'Le mandé los requisitos', para_el: '2026-12-01' } });
  assert.equal(nota.error, null);
  assert.equal(nota.datos.creada.autor_id, ID.entrega);
  const editar = await tool(claveEntrega, 'crm_actualizar', { tabla: 'seguimientos', id: nota.datos.creada.id, cambios: { hecho: true } });
  assert.equal(editar.datos.actualizada.hecho, true);
  const borrar = await tool(claveEntrega, 'crm_borrar', { tabla: 'seguimientos', id: nota.datos.creada.id });
  assert.equal(borrar.error, null);
  const borrarVenta = await tool(claveNico, 'crm_borrar', { tabla: 'ventas', id: (await admin(db, 'select id from ventas limit 1'))[0].id });
  assert.match(borrarVenta.error, /permission denied|tu rol/);
});

test('una clave revocada deja de funcionar al instante', async () => {
  const k = await v(db, ID.director, `select fn_crear_clave('Temporal', 1)`);
  assert.equal((await tool(k.clave, 'crm_quien_soy')).error, null);
  await v(db, ID.director, `select fn_revocar_clave($1)`, [k.id]);
  const res = await rpc(k.clave, 'tools/list', {}, { crudoHttp: true });
  assert.equal(res.status, 401);
});
