// conectar-fathom.mjs COMPLETO con Fathom y Supabase simulados (nunca toca una cuenta de verdad).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLAVE = 'clave_de_api_inventada_1234567890';
const FIRMA = 'whsec_x6EV6NIAAz3ldclszNJTwrow';
const REAL = `https://${'b'.repeat(20)}.supabase.co/functions/v1/fathom`;
let caja;
const ENTORNOS = { pruebas: { ref: 'a'.repeat(20) }, produccion: { ref: 'b'.repeat(20) } };
before(() => {
  caja = mkdtempSync(join(tmpdir(), 'prueba-fathom-'));
  for (const f of ['scripts', 'package.json', 'cliente.json']) cpSync(join(raiz, f), join(caja, f), { recursive: true });
  mkdirSync(join(caja, 'node_modules', 'supabase'), { recursive: true });
  mkdirSync(join(caja, 'tmp'));
  writeFileSync(join(caja, 'node_modules', 'supabase', 'package.json'), JSON.stringify({ name: 'supabase', type: 'module', bin: { supabase: 'cli.js' } }));
  writeFileSync(join(caja, 'node_modules', 'supabase', 'cli.js'), "import '../../cli.mjs';\n");
  writeFileSync(join(caja, 'cli.mjs'), `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const aqui = (f) => new URL(f, import.meta.url);
const args = process.argv.slice(2); const a = args.join(' ');
if (a.startsWith('projects list')) console.log(JSON.stringify(['a', 'b'].map((x) => ({ ref: x.repeat(20), status: 'ACTIVE_HEALTHY' }))));
else if (a.startsWith('secrets set')) {
  if (process.env.SIN_SECRETO) { console.error('sin permiso'); process.exit(1); }
  writeFileSync(aqui('secreto.txt'), readFileSync(args[args.indexOf('--env-file') + 1], 'utf8').trim());
  appendFileSync(aqui('registro.txt'), 'secreto ' + args.find((x) => x.startsWith('--remote=')) + '\\n');
} else if (a.startsWith('db query') && args.includes('--read-only')) console.log(JSON.stringify({ rows: [{ grabacion_url: existsSync(aqui('url.txt')) ? readFileSync(aqui('url.txt'), 'utf8') : null }] }));
else if (a.startsWith('db query')) console.log(JSON.stringify({ rows: [{ id: 'L1' }] }));
else { console.error('no simulado: ' + a); process.exit(1); }
`);
  writeFileSync(join(caja, 'red.mjs'), `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { revisarFirma } from ${JSON.stringify(pathToFileURL(join(raiz, 'supabase', 'functions', 'fathom', 'firma.ts')).href)};
const aqui = (f) => new URL(f, import.meta.url); const env = process.env;
globalThis.fetch = async (url, init = {}) => {
  const m = init.method ?? 'GET';
  if (url.startsWith('https://api.fathom.ai/external/v1')) {
    appendFileSync(aqui('registro.txt'), m + ' ' + url.slice(33) + '\\n');
    if (init.headers['x-api-key'] !== '${CLAVE}') return new Response('{}', { status: 401 });
    if (m === 'GET') return Response.json({ items: [{ recorded_by: { email: 'dany@mail.com' } }] });
    if (m === 'DELETE') return new Response(null, { status: 204 });
    const b = JSON.parse(init.body);
    if (env.SIN_TEAM && b.triggered_for.length > 1) return new Response('{}', { status: 400 });
    writeFileSync(aqui('webhook.json'), init.body);
    return Response.json({ id: 'W9', url: b.destination_url, secret: '${FIRMA}' }, { status: 201 });
  }
  const p = JSON.parse(init.body); const h = init.headers;
  const mal = await revisarFirma({ id: h['webhook-id'], t: h['webhook-timestamp'], firma: h['webhook-signature'] }, init.body, readFileSync(aqui('secreto.txt'), 'utf8').split('=').slice(1).join('='));
  if (mal) return Response.json({ error: mal }, { status: 401 });
  if (p.calendar_invitees[0].email.startsWith('personal')) return Response.json({ resultado: 'ignorada: x' });
  if (!env.NO_GUARDA) writeFileSync(aqui('url.txt'), p.share_url);
  return Response.json({ ok: true, resultado: 'asignada: L1' });
};
`);
});
after(() => rmSync(caja, { recursive: true, force: true }));
beforeEach(() => {
  for (const f of ['registro.txt', 'secreto.txt', 'webhook.json', 'url.txt']) rmSync(join(caja, f), { force: true });
  writeFileSync(join(caja, 'entornos.json'), JSON.stringify(ENTORNOS));
});
const leer = (f) => (existsSync(join(caja, f)) ? readFileSync(join(caja, f), 'utf8') : '');
function correr(entorno, entrada = '', env = {}) {
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(caja, 'red.mjs')).href, join(caja, 'scripts', 'conectar-fathom.mjs'), entorno], {
    cwd: caja, encoding: 'utf8', input: entrada, env: { ...process.env, TMPDIR: join(caja, 'tmp'), TEMP: join(caja, 'tmp'), TMP: join(caja, 'tmp'), npm_config_offline: 'true', ENTRADA_SIN_TERMINAL: '1', FATHOM_ESPERA_MS: '10', ...env } });
  const salida = r.stdout + r.stderr;
  assert.ok(!salida.includes(CLAVE) && !salida.includes(FIRMA), 'nunca muestra una clave');
  assert.deepEqual(readdirSync(join(caja, 'tmp')).filter((f) => f.startsWith('crm-secreto-')), [], 'borra el archivo temporal del secreto');
  return { estado: r.status, salida, registro: leer('registro.txt').trim().split('\n').filter(Boolean) };
}

test('pruebas: ensaya con avisos inventados y firmados, sin pedir la clave ni usar Fathom', () => {
  const r = correr('pruebas');
  assert.equal(r.estado, 0, r.salida);
  assert.match(r.salida, /quedó en su llamada.*fue ignorada.*firma falsa fue rechazado/s);
  assert.ok(!r.registro.some((l) => /^(GET|POST)/.test(l)));
  rmSync(join(caja, 'url.txt'), { force: true });
  assert.notEqual(correr('pruebas', '', { NO_GUARDA: '1' }).estado, 0, 'falla si la base no la guardó');
});

test('producción: confirma la cuenta, crea el aviso sin pedir transcripción y guarda la clave de firma', () => {
  const r = correr('produccion', `${CLAVE}\nSI\n`);
  assert.equal(r.estado, 0, r.salida);
  assert.match(r.salida, /las grabó: dany@mail\.com/);
  assert.deepEqual(JSON.parse(leer('webhook.json')), { destination_url: REAL, include_action_items: true, triggered_for: ['my_recordings', 'my_shared_with_team_recordings'] });
  assert.equal(leer('secreto.txt'), `FATHOM_WEBHOOK_SECRET=${FIRMA}`);
  assert.equal(JSON.parse(leer('entornos.json')).produccion.fathom_webhook, 'W9');
  assert.ok(!leer('entornos.json').includes(CLAVE));
});

test('producción: sin plan Team usa solo sus grabaciones, y al repetir quita la conexión anterior', () => {
  writeFileSync(join(caja, 'entornos.json'), JSON.stringify({ ...ENTORNOS, produccion: { ...ENTORNOS.produccion, fathom_webhook: 'W0' } }));
  const r = correr('produccion', `${CLAVE}\nsi\n`, { SIN_TEAM: '1' });
  assert.equal(r.estado, 0, r.salida);
  assert.deepEqual(JSON.parse(leer('webhook.json')).triggered_for, ['my_recordings']);
  assert.equal(r.registro.at(-1), 'DELETE /webhooks/W0');
});

test('producción: clave mala, cuenta equivocada o sin Terminal → no cambia nada', () => {
  assert.match(correr('produccion', 'otra_clave_inventada_123456\nSI\n').salida, /no aceptó la clave/);
  assert.match(correr('produccion', `${CLAVE}\nno\n`).salida, /No cambié nada/);
  assert.match(correr('produccion', `${CLAVE}\nSI\n`, { ENTRADA_SIN_TERMINAL: '' }).salida, /Corre este comando en una Terminal/);
  assert.equal(leer('webhook.json') + leer('secreto.txt'), '');
});

test('producción: si la clave de firma no se puede guardar, quita el aviso recién creado', () => {
  const r = correr('produccion', `${CLAVE}\nSI\n`, { SIN_SECRETO: '1' });
  assert.notEqual(r.estado, 0);
  assert.equal(r.registro.at(-1), 'DELETE /webhooks/W9');
});
