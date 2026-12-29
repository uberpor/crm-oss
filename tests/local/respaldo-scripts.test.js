// Los scripts respaldo.mjs y restaurar.mjs COMPLETOS, contra un Supabase simulado:
// la herramienta y la red son de mentira, pero la base que exporta y restaura es la real (en memoria).
// Corre en una carpeta temporal con su propia herramienta simulada: nunca toca la sesión ni un proyecto de verdad.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { admin, baseNueva, hoyLocal, ID, q, v } from '../db/ayuda.js';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIFICIL = "Ana O'Brien $$ «ñ» $r1$ \\ \"comillas\""; // texto que podría romper el archivo de restauración
let caja;
let temporal; // propio: así otra prueba a la vez no se confunde con esta
let respaldo;

before(async () => {
  caja = mkdtempSync(join(tmpdir(), 'crm-respaldo-'));
  temporal = join(caja, 'temporal');
  mkdirSync(temporal);
  for (const f of ['scripts', 'supabase', 'tests', 'cliente.json', 'package.json']) cpSync(join(raiz, f), join(caja, f), { recursive: true });
  writeFileSync(join(caja, 'entornos.json'), JSON.stringify({
    pruebas: { ref: 'a'.repeat(20), sitio: 'https://pruebas.ejemplo', rama: 'pruebas' },
    produccion: { ref: 'b'.repeat(20), sitio: 'https://ejemplo', rama: 'main' },
  }));
  mkdirSync(join(caja, 'node_modules', 'supabase'), { recursive: true });
  symlinkSync(join(raiz, 'node_modules', '@electric-sql'), join(caja, 'node_modules', '@electric-sql'), 'junction');

  const db = await baseNueva();
  const c = await v(db, ID.dueno, 'select fn_crear_contacto(p_nombre => $1)', [DIFICIL]);
  const venta = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb)`,
    [c, JSON.stringify([{ monto: 1000, vence_el: hoyLocal(), pagado: true }])]);
  const [{ id }] = await admin(db, 'select id from cobros where venta_id = $1', [venta]);
  const ruta = `${id}/1700000000-foto.png`;
  await q(db, ID.dueno, `insert into storage.objects (bucket_id, name) values ('comprobantes', $1)`, [ruta]);
  await v(db, ID.dueno, `select fn_registrar_comprobante($1, $2, 'foto.png', 'image/png')`, [id, ruta]);
  writeFileSync(join(caja, 'exportado.json'), JSON.stringify((await admin(db, 'select interno.exportar() as r'))[0].r));

  // Herramienta de Supabase simulada
  writeFileSync(join(caja, 'node_modules', 'supabase', 'package.json'), JSON.stringify({ name: 'supabase', type: 'module', bin: { supabase: 'cli.js' } }));
  writeFileSync(join(caja, 'node_modules', 'supabase', 'cli.js'), "import '../../cli.mjs';\n");
  writeFileSync(join(caja, 'cli.mjs'), `
import { readFileSync, writeFileSync } from 'node:fs';
const aqui = (f) => new URL(f, import.meta.url);
const a = process.argv.slice(2).join(' ');
const responder = (o) => { console.log(JSON.stringify(o)); process.exit(0); };
// Así responde la CLI real a una consulta con error: el motivo va en la respuesta (comprobado el 29-nov-2026)
if (process.env.FALLA === 'consulta') { console.error('Target: project de prueba'); process.stdout.write(JSON.stringify({ datos: 'DATO-SECRETO', _tag: 'Error', error: { code: 'X', message: 'la columna no existe' } }), () => process.exit(1)); await new Promise(() => {}); }
if (process.env.FALLA === 'error') { process.stdout.write('DATO-SECRETO', () => { console.error('se cortó la conexión'); process.exit(1); }); await new Promise(() => {}); }
if (process.env.FALLA === 'texto') { process.stdout.write('{"clave": DATO-SECRETO', () => process.exit(0)); await new Promise(() => {}); }
if (a.startsWith('projects api-keys')) responder({ keys: [{ type: 'publishable', api_key: 'publica' }, { name: 'service_role', api_key: 'servicio' }] });
if (a.includes('interno.exportar()')) {
  if (!a.includes('--read-only')) { console.error('el respaldo debe ser de solo lectura'); process.exit(1); }
  const r = JSON.parse(readFileSync(aqui('exportado.json'), 'utf8'));
  if (process.env.CORTAR) r.tablas.contactos = [];
  responder({ rows: [{ r }] });
}
if (a.includes('count(*) from public.perfiles')) responder({ rows: [{ n: process.env.CON_DATOS ? 3 : 0 }] });
if (a.includes(' -f ')) {
  const { admin, baseNueva } = await import('./tests/db/ayuda.js');
  const db = await baseNueva({ usuarios: false });
  for (const u of JSON.parse(readFileSync(aqui('usuarios.json'), 'utf8'))) await db.query('insert into auth.users (id, email) values ($1, $2)', [u.id, u.email]);
  await db.exec(readFileSync(process.argv[process.argv.indexOf('-f') + 1], 'utf8'));
  writeFileSync(aqui('restaurado.json'), JSON.stringify((await admin(db, \`select (select nombre from contactos) as nombre,
    (select count(*)::int from comprobantes) as comprobantes, (select sum(monto)::float8 from cobros where estado = 'pagado') as cobrado\`))[0]));
  writeFileSync(aqui('hay.json'), JSON.stringify((await admin(db, 'select (select count(*)::int from contactos) as contactos, (select count(*)::int from ventas) as ventas, (select count(*)::int from comprobantes) as comprobantes'))[0]));
  responder({ rows: [{}] });
}
if (a.includes('count(*) from public.comprobantes')) responder({ rows: [JSON.parse(readFileSync(aqui('hay.json'), 'utf8'))] });
console.error('comando no simulado: ' + a); process.exit(1);
`);
  // Red simulada
  writeFileSync(join(caja, 'red.mjs'), `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const aqui = (f) => new URL(f, import.meta.url);
const anotar = (f, x) => writeFileSync(aqui(f), JSON.stringify([...(existsSync(aqui(f)) ? JSON.parse(readFileSync(aqui(f), 'utf8')) : []), x]));
globalThis.fetch = async (url, init = {}) => {
  if (init.headers?.authorization !== 'Bearer servicio') return new Response('{}', { status: 401 });
  if (url.endsWith('/auth/v1/admin/users')) {
    const u = JSON.parse(init.body);
    if (process.env.OTRO_ID) return Response.json({ id: 'otro' });
    anotar('usuarios.json', u);
    return Response.json({ id: u.id });
  }
  if (url.includes('/storage/v1/object/comprobantes/')) {
    if (init.method !== 'POST') return process.env.SIN_FOTO ? new Response('', { status: 404 }) : new Response(Buffer.from('FOTO'));
    anotar('subidos.json', { ruta: url.split('/comprobantes/')[1], bytes: Buffer.from(init.body).toString(), tipo: init.headers['content-type'] });
    return Response.json({});
  }
  return new Response('{}', { status: 404 });
};
`);
});
after(() => rmSync(caja, { recursive: true, force: true }));

function correr(script, args, env = {}) {
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(caja, 'red.mjs')).href, join(caja, 'scripts', script), ...args], {
    cwd: caja, encoding: 'utf8', env: { ...process.env, npm_config_offline: 'true', TMPDIR: temporal, TMP: temporal, TEMP: temporal, ...env },
  });
  return { estado: r.status, salida: r.stdout + r.stderr };
}
const carpetas = () => (existsSync(join(caja, 'respaldos')) ? readdirSync(join(caja, 'respaldos')) : []);

test('respaldo: si llega incompleto no guarda nada', () => {
  const r = correr('respaldo.mjs', ['produccion'], { CORTAR: '1' });
  assert.notEqual(r.estado, 0);
  assert.match(r.salida, /llegó incompleto en contactos/);
  assert.deepEqual(carpetas(), []);
});

test('si la herramienta de Supabase falla, se entiende por qué y no se muestra lo que alcanzó a responder', () => {
  const consulta = correr('respaldo.mjs', ['produccion'], { FALLA: 'consulta' });
  const error = correr('respaldo.mjs', ['produccion'], { FALLA: 'error' });
  const texto = correr('respaldo.mjs', ['produccion'], { FALLA: 'texto' });
  assert.match(error.salida, /supabase db query falló: .*se cortó la conexión/s);
  assert.match(consulta.salida, /supabase db query falló: la columna no existe/);
  assert.match(texto.salida, /no respondió con datos válidos/);
  for (const r of [consulta, error, texto]) {
    assert.notEqual(r.estado, 0);
    assert.ok(!r.salida.includes('DATO-SECRETO'), r.salida);
  }
  assert.deepEqual(carpetas(), []);
});

test('respaldo: guarda los datos y las fotos, solo para la persona dueña de la computadora', () => {
  const r = correr('respaldo.mjs', ['produccion']);
  assert.equal(r.estado, 0, r.salida);
  assert.match(r.salida, /1 contactos · 1 ventas · 1 cuotas · 1 comprobantes/);
  respaldo = join(caja, 'respaldos', carpetas()[0]);
  const datos = JSON.parse(readFileSync(join(respaldo, 'datos.json'), 'utf8'));
  assert.equal(datos.tablas.contactos[0].nombre, DIFICIL);
  if (process.platform !== 'win32') assert.equal(statSync(join(respaldo, 'datos.json')).mode & 0o077, 0, 'nadie más lo puede leer');
  assert.equal(readFileSync(join(respaldo, 'comprobantes', datos.tablas.comprobantes[0].ruta), 'utf8'), 'FOTO');
  assert.ok(!r.salida.includes('servicio'), 'no muestra la clave');
});

test('respaldo: si falta una foto, avisa que quedó incompleto', () => {
  const r = correr('respaldo.mjs', ['pruebas'], { SIN_FOTO: '1' });
  assert.notEqual(r.estado, 0);
  assert.match(r.salida, /No pude bajar el comprobante .* El respaldo quedó incompleto/);
});

test('restaurar: pide el sí, no pisa datos y frena si Supabase cambia un id', () => {
  assert.match(correr('restaurar.mjs', [respaldo, 'pruebas']).salida, /--confirmado/);
  assert.match(correr('restaurar.mjs', [respaldo, 'pruebas', '--confirmado'], { CON_DATOS: '1' }).salida, /ya tiene datos/);
  assert.match(correr('restaurar.mjs', [respaldo, 'pruebas', '--confirmado'], { OTRO_ID: '1' }).salida, /no respetó el id/);
  assert.ok(!existsSync(join(caja, 'restaurado.json')), 'no llegó a restaurar nada');
});

test('restaurar: con el archivo recortado o sin una foto no crea usuarios ni toca nada', () => {
  const malo = join(caja, 'recortado');
  cpSync(respaldo, malo, { recursive: true });
  const datos = JSON.parse(readFileSync(join(malo, 'datos.json'), 'utf8'));
  rmSync(join(malo, 'comprobantes'), { recursive: true });
  assert.match(correr('restaurar.mjs', [malo, 'pruebas', '--confirmado']).salida, /faltan 1 de 1 comprobantes/);
  datos.tablas.cobros = [];
  writeFileSync(join(malo, 'datos.json'), JSON.stringify(datos));
  assert.match(correr('restaurar.mjs', [malo, 'pruebas', '--confirmado']).salida, /incompleto: la tabla cobros tenía 1 filas y el archivo trae 0/);
  assert.ok(!existsSync(join(caja, 'usuarios.json')) && !existsSync(join(caja, 'restaurado.json')));
});

test('restaurar: recupera todo, incluso textos difíciles y las fotos, y no deja datos temporales', () => {
  const r = correr('restaurar.mjs', [respaldo, 'pruebas', '--confirmado']);
  assert.equal(r.estado, 0, r.salida);
  assert.match(r.salida, /Restaurado: 1 contactos, 1 ventas, 1 comprobantes/);
  assert.deepEqual(JSON.parse(readFileSync(join(caja, 'restaurado.json'), 'utf8')), { nombre: DIFICIL, comprobantes: 1, cobrado: 1000 });
  const [foto] = JSON.parse(readFileSync(join(caja, 'subidos.json'), 'utf8'));
  assert.deepEqual([foto.bytes, foto.tipo], ['FOTO', 'image/png']);
  assert.deepEqual(readdirSync(temporal).filter((f) => /^crm-[A-Za-z0-9]{6}$/.test(f)), []);
});
