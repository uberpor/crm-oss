// conectar-discord.mjs COMPLETO, con el portapapeles, Discord y Supabase simulados (nunca toca los de verdad).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLAVE = 'clave_inventada-1234567890';
const URL_WEBHOOK = `https://discord.com/api/webhooks/111/${CLAVE}`;
let caja;
const en = (...p) => join(caja, ...p);

before(() => {
  caja = mkdtempSync(join(tmpdir(), 'prueba-discord-'));
  for (const f of ['scripts', 'package.json', 'cliente.json']) cpSync(join(raiz, f), en(f), { recursive: true });
  writeFileSync(en('entornos.json'), JSON.stringify({ pruebas: { ref: 'a'.repeat(20) }, produccion: { ref: 'b'.repeat(20) } }));
  mkdirSync(en('node_modules', 'supabase'), { recursive: true });
  writeFileSync(en('node_modules', 'supabase', 'package.json'), JSON.stringify({ name: 'supabase', bin: { supabase: 'cli.js' } }));
  mkdirSync(en('bin'));
  mkdirSync(en('tmp'));
  const programa = (ruta, codigo) => { writeFileSync(ruta, codigo); chmodSync(ruta, 0o755); };
  programa(en('bin', 'pbpaste'), `#!/bin/sh\ncat "${en('portapapeles')}"\n`);
  programa(en('bin', 'pbcopy'), `#!/bin/sh\ncat > "${en('portapapeles')}"\n`);
  programa(en('node_modules', 'supabase', 'cli.js'), `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('node:fs');
if (process.env.SIN_PERMISO) { console.error('Your account does not have the necessary privileges to access this endpoint.'); process.exit(1); }
const a = process.argv.slice(2);
writeFileSync(${JSON.stringify(en('secreto.txt'))}, a.find((x) => x.startsWith('--remote=')) + ' ' + readFileSync(a[a.indexOf('--env-file') + 1], 'utf8').trim());
`);
  writeFileSync(en('red.mjs'), `globalThis.fetch = async (url) => url === '${URL_WEBHOOK}'
  ? Response.json({ name: 'Agendas CRM', channel_id: '222' }) : new Response('{}', { status: 404 });\n`);
});
after(() => rmSync(caja, { recursive: true, force: true }));
beforeEach(() => { rmSync(en('secreto.txt'), { force: true }); writeFileSync(en('portapapeles'), URL_WEBHOOK); });

function correr(args, env = {}) {
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(en('red.mjs')).href, en('scripts', 'conectar-discord.mjs'), ...args], {
    cwd: caja, encoding: 'utf8',
    env: { ...process.env, PATH: en('bin') + delimiter + process.env.PATH, TMPDIR: en('tmp'), npm_config_offline: 'true', DISCORD_ESPERA_MS: '10', ...env },
  });
  const salida = r.stdout + r.stderr;
  assert.ok(!salida.includes(CLAVE), 'nunca muestra la clave');
  assert.deepEqual(readdirSync(en('tmp')).filter((f) => f.startsWith('crm-discord-')), [], 'borra el archivo temporal');
  return { estado: r.status, salida, secreto: existsSync(en('secreto.txt')) ? readFileSync(en('secreto.txt'), 'utf8') : null, portapapeles: readFileSync(en('portapapeles'), 'utf8') };
}
const opciones = { skip: process.platform === 'win32' && 'el script es solo para Mac' };

test('guarda cada webhook en su secreto y vacía el portapapeles', opciones, () => {
  const agendas = correr(['produccion', '--canal=222']);
  assert.equal(agendas.estado, 0, agendas.salida);
  assert.equal(agendas.secreto, `--remote=${'b'.repeat(20)} DISCORD_WEBHOOK_URL=${URL_WEBHOOK}`);
  assert.equal(agendas.portapapeles, '');
  writeFileSync(en('portapapeles'), URL_WEBHOOK);
  const reportes = correr(['pruebas', 'reportes']);
  assert.equal(reportes.secreto, `--remote=${'a'.repeat(20)} DISCORD_REPORTES_URL=${URL_WEBHOOK}`);
});

test('un webhook de otro canal no se guarda', opciones, () => {
  const r = correr(['produccion', 'agendas', '--canal=999']);
  assert.equal(r.estado, 1);
  assert.match(r.salida, /es de otro canal/);
  assert.equal(r.secreto, null);
  assert.equal(r.portapapeles, '');
});

test('sin permiso en Supabase: dice qué rol pedir y no deja la clave copiada', opciones, () => {
  const r = correr(['produccion'], { SIN_PERMISO: '1' });
  assert.equal(r.estado, 1);
  assert.match(r.salida, /Administrator/);
  assert.equal(r.portapapeles, '');
});

test('lo que no es un webhook no se guarda, no se muestra ni se borra', opciones, () => {
  writeFileSync(en('portapapeles'), 'algo personal');
  const r = correr(['produccion']);
  assert.equal(r.estado, 1);
  assert.ok(!r.salida.includes('algo personal'));
  assert.equal(r.secreto, null);
  assert.equal(r.portapapeles, 'algo personal');
});
