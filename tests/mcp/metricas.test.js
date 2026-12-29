// Proveedores de métricas con respuestas INVENTADAS según su documentación (nunca se llama a Meta ni a Windsor).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearManejador, medianoche } from '../../supabase/functions/metricas/core.ts';

const AHORA = new Date('2026-12-20T15:00:00Z');
const CLAVE = 'clave-super-secreta';
const TAREA = 'secreto-de-la-tarea-con-mas-de-32-letras';
const resp = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status });

function armar({ proveedor = 'meta', clave = CLAVE, buscar, administra = true, importar, permiso = {} }) {
  const r = { importado: [], fallos: [], pedidos: [], renovado: [], noRenovado: [] };
  const manejar = crearManejador({
    zona: 'America/Lima', proveedor: () => proveedor, clave: () => clave, secretoTarea: async () => TAREA, ahora: () => AHORA,
    quienLlama: async (t) => (t === 'bueno' ? { id: 'yo', administra } : null),
    permiso: {
      leer: async (huella) => { r.huella = huella; return { clave: null, renovar: false, ...permiso }; },
      renovado: async (huella, nueva, segundos) => { if (permiso.noGuarda) throw new Error(`base ${nueva}`); r.renovado.push({ huella, nueva, segundos }); },
      fallo: async (huella, detalle) => { r.noRenovado.push(detalle); },
    },
    importar: importar ?? (async (fuente, datos, quien) => { r.importado.push({ fuente, datos, quien }); return { piezas: datos.piezas.length, nuevas: 1, dias: datos.cuenta.length }; }),
    fallo: async (fuente, detalle) => { r.fallos.push({ fuente, detalle }); },
    buscar: async (url, o) => { r.pedidos.push({ url, cabeceras: o?.headers ?? {} }); return buscar(new URL(url)); },
  });
  r.pedir = (h = { authorization: 'Bearer bueno' }) => manejar(new Request('http://x/metricas', { method: 'POST', headers: h }));
  return r;
}
const insight = (name, value) => ({ name, period: 'lifetime', values: [{ value }] });
const META_BIEN = (u) => {
  if (u.pathname.endsWith('/me')) return resp({ user_id: '1', followers_count: 1200 });
  if (u.pathname.endsWith('/me/media')) {
    return resp({ data: [
      { id: '11', caption: 'Gancho del reel\nsegunda línea', media_type: 'VIDEO', media_product_type: 'REELS', permalink: 'https://www.instagram.com/reel/AAAAA11111/', timestamp: '2026-12-18T12:00:00+0000' },
      { id: '12', caption: null, media_type: 'CAROUSEL_ALBUM', media_product_type: 'FEED', permalink: 'https://www.instagram.com/p/BBBBB11111/', timestamp: '2026-12-10T12:00:00+0000' },
      { id: '13', media_type: 'IMAGE', permalink: 'https://www.instagram.com/p/VIEJA11111/', timestamp: '2026-10-01T12:00:00+0000' }], paging: { cursors: { after: 'X' } } });
  }
  if (u.pathname.endsWith('/me/insights')) {
    if (u.searchParams.get('since') !== String(Date.parse('2026-12-19T05:00:00Z') / 1000)) return resp({ error: { code: 100 } }, 400);
    return resp({ data: [{ name: 'views', total_value: { value: 1500 } }, { name: 'reach', total_value: { value: 0 } }] });
  }
  if (u.pathname.endsWith('/11/insights')) return resp({ data: [insight('views', 5000), insight('reach', 4000), insight('likes', 0), insight('ig_reels_avg_watch_time', 7345), insight('reels_skip_rate', 42.5)] });
  return resp({ error: { code: 100, message: `secreto ${CLAVE}` } }, 400);
};

test('Meta: normaliza unidades, deja vacío lo que no vino y no manda el token en la dirección', async () => {
  const r = armar({ buscar: META_BIEN });
  assert.equal((await r.pedir()).status, 200);
  const { fuente, datos, quien } = r.importado[0];
  assert.deepEqual([fuente, quien, datos.piezas.length], ['meta', 'yo', 2]);
  const [reel, carrusel] = datos.piezas;
  assert.deepEqual(reel, { externo_id: '11', permalink: 'https://www.instagram.com/reel/AAAAA11111/', publicado_el: '2026-12-18T12:00:00.000Z', titulo: 'Gancho del reel', tipo: 'reel',
    vistas: 5000, alcance: 4000, me_gusta: 0, comentarios: null, guardados: null, compartidos: null, segundos_promedio: 7.35, tasa_salto: 0.425 });
  assert.deepEqual([carrusel.tipo, carrusel.vistas], ['carrusel', null], 'una pieza sin métricas no frena a las demás');
  assert.match(datos.detalle, /1 publicaciones sin métricas/);
  assert.deepEqual(datos.cuenta, [{ fecha: '2026-12-20', seguidores: 1200, seguidores_nuevos: null, vistas: null, alcance: null },
    { fecha: '2026-12-19', seguidores: null, seguidores_nuevos: null, vistas: 1500, alcance: 0 }], 'un día que falla queda sin fila, no en cero');
  assert.ok(r.pedidos.every((p) => !p.url.includes(CLAVE) && p.cabeceras.authorization === `Bearer ${CLAVE}`));
});

test('el día empieza a la medianoche del negocio, también con cambio de hora', () => {
  assert.equal(medianoche('2026-12-19', 'America/Lima').toISOString(), '2026-12-19T05:00:00.000Z');
  assert.equal(medianoche('2026-07-01', 'Europe/Madrid').toISOString(), '2026-06-30T22:00:00.000Z');
  assert.equal(medianoche('2026-10-26', 'Europe/Madrid').toISOString(), '2026-10-25T23:00:00.000Z');
});

test('Windsor: mismo formato final; los seguidores totales solo valen para hoy', async () => {
  const r = armar({ proveedor: 'windsor', buscar: (u) => resp({ data: u.searchParams.get('fields').startsWith('media_id')
    ? [{ media_id: 'z', media_permalink: 'https://www.instagram.com/reel/AAAAA11111/', timestamp: '2026-12-18T12:00:00+0000', media_type: 'VIDEO', media_views: '5000', media_saved: null, media_reel_avg_watch_time: 7345, media_reel_skip_rate: 42.5 },
      { media_id: 'sin link' }]
    : [{ date: '2026-12-19', followers_count: 1200, follower_count_1d: 8, reach_1d: 900, views: 1500 }, { date: '2026-12-20', followers_count: 1200 }] }) });
  assert.equal((await r.pedir()).status, 200);
  const { datos } = r.importado[0];
  assert.equal(datos.piezas.length, 1);
  assert.deepEqual([datos.piezas[0].tipo, datos.piezas[0].vistas, datos.piezas[0].guardados, datos.piezas[0].segundos_promedio, datos.piezas[0].tasa_salto], ['reel', 5000, null, 7.35, 0.425]);
  assert.deepEqual(datos.cuenta, [{ fecha: '2026-12-19', seguidores: null, seguidores_nuevos: 8, vistas: 1500, alcance: 900 },
    { fecha: '2026-12-20', seguidores: 1200, seguidores_nuevos: null, vistas: null, alcance: null }]);
});

test('quién puede: sesión que administra o la tarea con su secreto', async () => {
  const buscar = META_BIEN;
  assert.equal((await armar({ buscar }).pedir({})).status, 401);
  assert.equal((await armar({ buscar, administra: false }).pedir()).status, 403);
  assert.equal((await armar({ buscar }).pedir({ 'x-crm-secreto': 'mal', authorization: 'Bearer bueno' })).status, 401);
  const r = armar({ buscar });
  assert.equal((await r.pedir({ 'x-crm-secreto': TAREA })).status, 200);
  assert.equal(r.importado[0].quien, null);
  assert.equal((await armar({ buscar, clave: '' }).pedir()).status, 503);
  assert.equal((await armar({ buscar, proveedor: 'constructor' }).pedir()).status, 503);
});

test('si el proveedor falla, no se importa nada, queda anotado y la clave no se ve en ningún lado', async () => {
  const casos = [
    ['meta', () => resp({ error: { code: 190, message: CLAVE } }, 400), /venció/],
    ['windsor', () => resp({ error: CLAVE }, 500), /error 500/],
    ['windsor', () => resp({ data: 'x' }), /inesperado/],
    ['windsor', () => { throw new Error(`fetch https://x?api_key=${CLAVE}`); }, /no respondió/],
    ['meta', () => resp({}, 429), /esperar/],
    ['meta', () => resp({ error: { code: 4, message: CLAVE } }, 403), /esperar/], // el límite de Meta no es un permiso vencido
    ['meta', () => resp({ error: { code: 80002 } }, 400), /esperar/],
    ['meta', () => new Response('{"data": [{"id": "1', { status: 200 }), /incompleta/],
    ['meta', () => resp({}), /incompleta/],
    ['meta', (u) => (u.pathname.endsWith('/me/media') ? resp({ paging: {} }) : META_BIEN(u)), /incompleta/],
  ];
  const original = console.error; const logs = []; console.error = (...x) => logs.push(x.join(' '));
  try {
    for (const [proveedor, buscar, re] of casos) {
      const r = armar({ proveedor, buscar });
      const res = await r.pedir();
      const texto = await res.text();
      assert.equal(res.status, 502);
      assert.match(texto, re);
      assert.equal(r.importado.length, 0);
      assert.equal(r.fallos.length, 1);
      assert.ok(!`${texto}${JSON.stringify(r.fallos)}${logs}`.includes(CLAVE), 'la clave no sale');
    }
    const r = armar({ buscar: META_BIEN, importar: async () => { throw new Error(`base ${CLAVE}`); } });
    assert.match(await (await r.pedir()).text(), /leer o guardar/);
    assert.ok(!logs.join('').includes(CLAVE));
  } finally { console.error = original; }
});

const NUEVA = 'clave-renovada-super-secreta';
const conRenovacion = (respuesta) => (u) => (u.pathname === '/refresh_access_token' ? respuesta(u) : META_BIEN(u));

test('el permiso de Meta se renueva cuando toca y desde ahí se usa el nuevo', async () => {
  const r = armar({ permiso: { renovar: true }, buscar: conRenovacion((u) => {
    assert.deepEqual([u.host, u.searchParams.get('grant_type'), u.searchParams.get('access_token')], ['graph.instagram.com', 'ig_refresh_token', CLAVE]);
    return resp({ access_token: NUEVA, token_type: 'bearer', expires_in: 5183944 });
  }) });
  assert.equal((await r.pedir({ 'x-crm-secreto': TAREA })).status, 200);
  assert.deepEqual(r.renovado, [{ huella: r.huella, nueva: NUEVA, segundos: 5183944 }]);
  assert.match(r.huella, /^[0-9a-f]{64}$/);
  assert.ok(r.pedidos.slice(1).every((p) => p.cabeceras.authorization === `Bearer ${NUEVA}` && !p.url.includes(NUEVA)));

  const guardada = armar({ permiso: { clave: NUEVA }, buscar: META_BIEN });
  await guardada.pedir();
  assert.ok(guardada.pedidos.every((p) => p.cabeceras.authorization === `Bearer ${NUEVA}`), 'usa la renovada, no la que se pegó');
  const w = armar({ proveedor: 'windsor', permiso: { renovar: true }, buscar: () => resp({ data: [] }) });
  await w.pedir();
  assert.equal(w.huella, undefined, 'Windsor no usa el permiso de Meta');
});

test('si no se puede renovar, igual trae las métricas con el actual, queda anotado y ninguna clave se ve', async () => {
  const casos = [[() => resp({ error: { code: 190, message: CLAVE } }, 400), /venció/], [() => resp({ error: { code: 4 } }, 400), /esperar/], [() => resp({ access_token: NUEVA }), /incompleta/],
    [() => resp({ access_token: '', expires_in: 5183944 }), /incompleta/], [(u) => { throw new Error(`fetch ${u}`); }, /no respondió/],
    [() => resp({ access_token: NUEVA, expires_in: 5183944 }), /guardar/, true]];
  const original = console.error; const logs = []; console.error = (...x) => logs.push(x.join(' '));
  try {
    for (const [respuesta, re, noGuarda] of casos) {
      const r = armar({ permiso: { renovar: true, noGuarda }, buscar: conRenovacion(respuesta) });
      const res = await r.pedir();
      const texto = await res.text();
      assert.equal(res.status, 200, texto);
      assert.equal(r.importado.length, 1);
      assert.ok(r.pedidos.slice(1).every((p) => p.cabeceras.authorization === `Bearer ${CLAVE}`));
      assert.match(r.noRenovado[0], re);
      for (const c of [CLAVE, NUEVA]) assert.ok(!`${texto}${r.noRenovado}${logs}`.includes(c), 'la clave no sale');
    }
  } finally { console.error = original; }
});
