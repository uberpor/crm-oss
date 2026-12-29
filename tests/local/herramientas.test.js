// Los scripts tienen que funcionar también en Windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { herramienta, rutaHerramienta } from '../../scripts/herramientas.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('ningún script llama a npx o npm directo: en Windows son .cmd y Node no los abre', () => {
  const scripts = readdirSync(join(raiz, 'scripts')).filter((f) => f.endsWith('.mjs') && f !== 'herramientas.mjs');
  assert.ok(scripts.length > 5);
  for (const f of scripts) assert.doesNotMatch(readFileSync(join(raiz, 'scripts', f), 'utf8'), /\(\s*'(npx|npm)'\s*,/, f);
});

test('los comandos de package.json no usan sintaxis que solo entiende Mac o Linux', () => {
  for (const [nombre, comando] of Object.entries(JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')).scripts)) {
    assert.doesNotMatch(comando, /'|^[A-Z_]+=/, nombre);
  }
});

test('las herramientas arrancan sin npx y si faltan lo dicen', () => {
  for (const [p, c] of [['vite'], ['wrangler'], ['supabase'], ['@playwright/test', 'playwright']]) assert.ok(existsSync(rutaHerramienta(p, c)), p);
  assert.match(herramienta('vite', ['--version'], { encoding: 'utf8', env: { ...process.env, PATH: '', Path: '' } }), /vite/);
  assert.throws(() => rutaHerramienta('no-existe'), /npm ci/);
});

test('las pruebas no cargan un módulo con una ruta suelta: en Windows «C:\\…» no es una dirección válida para Node', () => {
  for (const carpeta of ['db', 'local', 'mcp', 'web', 'modulos'].filter((c) => existsSync(join(raiz, 'tests', c)))) {
    for (const f of readdirSync(join(raiz, 'tests', carpeta)).filter((x) => x.endsWith('.test.js') && x !== 'herramientas.test.js')) {
      const codigo = readFileSync(join(raiz, 'tests', carpeta, f), 'utf8');
      for (const [, valor] of codigo.matchAll(/'--import',\s*([^\s,]+)/g)) assert.match(valor, /^pathToFileURL\(/, `${carpeta}/${f}: --import`);
      for (const [, valor] of codigo.matchAll(/\bfrom \$\{JSON\.stringify\(([^\s,]+)/g)) assert.match(valor, /^pathToFileURL\(/, `${carpeta}/${f}: import`);
    }
  }
});
