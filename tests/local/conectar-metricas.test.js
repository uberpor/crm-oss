// conectar-metricas.mjs COMPLETO con Instagram y Supabase simulados (nunca toca una cuenta de verdad).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLAVE = 'IGAA_permiso_inventado_para_las_pruebas_1234567890';
let caja;
before(() => {
  caja = mkdtempSync(join(tmpdir(), 'prueba-metricas-'));
  for (const f of ['scripts', 'package.json']) cpSync(join(raiz, f), join(caja, f), { recursive: true });
  mkdirSync(join(caja, 'node_modules', 'supabase'), { recursive: true });
  mkdirSync(join(caja, 'tmp'));
  writeFileSync(join(caja, 'entornos.json'), JSON.stringify({ pruebas: { ref: 'a'.repeat(20) }, produccion: { ref: 'b'.repeat(20) } }));
  writeFileSync(join(caja, 'node_modules', 'supabase', 'package.json'), JSON.stringify({ name: 'supabase', type: 'module', bin: { supabase: 'cli.js' } }));
  writeFileSync(join(caja, 'node_modules', 'supabase', 'cli.js'), "import '../../cli.mjs';\n");
  writeFileSync(join(caja, 'cli.mjs'), `
import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2); const a = args.join(' ');
const anotar = (t) => appendFileSync(new URL('registro.txt', import.meta.url), t + '\\n');
if (a.startsWith('projects list')) console.log(JSON.stringify(['a', 'b'].map((x) => ({ ref: x.repeat(20), status: 'ACTIVE_HEALTHY' }))));
else if (a.startsWith('secrets set')) anotar(readFileSync(args[args.indexOf('--env-file') + 1], 'utf8').trim());
else if (a.startsWith('db query')) { anotar(a); console.log(JSON.stringify({ rows: [] })); }
else process.exit(1);
`);
  writeFileSync(join(caja, 'red.mjs'), `globalThis.fetch = async (url, o) => (o.headers.authorization === 'Bearer ${CLAVE}' && !url.includes('IGAA')
    ? Response.json({ user_id: '1', username: 'cuenta.demo' }) : Response.json({ error: { message: o.headers.authorization } }, { status: 400 }));`);
});
after(() => rmSync(caja, { recursive: true, force: true }));
beforeEach(() => rmSync(join(caja, 'registro.txt'), { force: true }));
function correr(args, entrada = '', { activo = true } = {}) {
  writeFileSync(join(caja, 'cliente.json'), JSON.stringify({ marca: 'Demo', marketing: { activo } }));
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(caja, 'red.mjs')).href, join(caja, 'scripts', 'conectar-metricas.mjs'), ...args], {
    cwd: caja, encoding: 'utf8', input: entrada, env: { ...process.env, TMPDIR: join(caja, 'tmp'), TEMP: join(caja, 'tmp'), TMP: join(caja, 'tmp'), npm_config_offline: 'true', ENTRADA_SIN_TERMINAL: '1' } });
  const salida = r.stdout + r.stderr;
  assert.ok(!salida.includes(CLAVE), 'nunca muestra el permiso');
  assert.deepEqual(readdirSync(join(caja, 'tmp')).filter((f) => f.startsWith('crm-secreto-')), []);
  const f = join(caja, 'registro.txt');
  return { estado: r.status, salida, registro: existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n') : [] };
}

test('conecta: confirma la cuenta, guarda el permiso como secreto y enciende la diaria', () => {
  const r = correr(['pruebas'], `${CLAVE}\nSI\n`);
  assert.equal(r.estado, 0, r.salida);
  assert.deepEqual(r.registro.slice(0, 2), [`METRICAS_CLAVE=${CLAVE}`, 'METRICAS_PROVEEDOR=meta']);
  assert.match(r.registro[2], new RegExp(`remote=${'a'.repeat(20)}.*metricas_programar\\('https://${'a'.repeat(20)}\\.supabase\\.co/functions/v1/metricas'\\)`));
  assert.equal(r.registro.length, 3);
  assert.ok(!r.registro[2].includes(CLAVE), 'el permiso no viaja en una consulta');
});

test('permiso malo, otra cuenta o cliente sin Marketing: no cambia nada; y se puede apagar', () => {
  for (const [args, entrada, opciones, re] of [
    [['produccion'], 'corto\nSI\n', {}, /no parece/], [['produccion'], `${'x'.repeat(50)}\nSI\n`, {}, /no aceptó/],
    [['produccion'], `${CLAVE}\nno\n`, {}, /@cuenta\.demo.*No cambié nada/s], [['pruebas'], `${CLAVE}\nSI\n`, { activo: false }, /no usa Marketing/], [['otro'], '', {}, /Uso:/]]) {
    const r = correr(args, entrada, opciones);
    assert.notEqual(r.estado, 0);
    assert.match(r.salida, re);
    assert.deepEqual(r.registro, []);
  }
  const r = correr(['pruebas', 'apagar']);
  assert.equal(r.estado, 0, r.salida);
  assert.match(r.registro.join(), /metricas_apagar/);
});
