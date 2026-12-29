// El sello del núcleo y las reglas de las migraciones propias. En un CRM ya entregado, también revisa su propia carpeta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { faltaElSello, huella, pisaElNucleo, PROPIO, REGISTRO, revisarNucleo, tapanAlNucleo } from '../../scripts/nucleo.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const migraciones = join(raiz, 'supabase/migrations');

test('el núcleo de esta carpeta está como se entregó', { skip: !existsSync(join(raiz, REGISTRO)) && 'es la plantilla' }, () => {
  assert.deepEqual(revisarNucleo(raiz), []);
});

test('qué es del cliente: sus datos, su carpeta propia y su logo; nada más', () => {
  for (const r of ['cliente.json', 'entornos.json', 'web/src/propio/index.tsx', 'tests/propio/a.test.js', 'web/public/logo.svg']) assert.match(r, PROPIO);
  for (const r of ['web/src/App.tsx', 'scripts/nucleo.mjs', 'tests/db/01_contactos.test.js', 'web/public/icono.svg', 'otra/cliente.json']) assert.doesNotMatch(r, PROPIO);
});

test('la huella ve cualquier cambio, menos los saltos de línea de Windows y el nombre del CRM', () => {
  const de = (t, r) => huella(Buffer.from(t), r);
  assert.equal(de('a\r\nb'), de('a\nb'));
  assert.notEqual(de('a\nb'), de('a\nb '));
  assert.equal(de('{"name":"uno","type":"module"}', 'package.json'), de('{"name":"dos","type":"module"}', 'package.json'));
  assert.notEqual(de('{"name":"uno","type":"module"}', 'package.json'), de('{"name":"uno"}', 'package.json'));
});

test('una migración propia agrega o usa los ganchos, pero no reescribe el núcleo', () => {
  const comunes = new Set(['function public.fn_caja', 'column public.ventas.monto', 'policy ver on public.ventas']);
  const pisa = (sql) => pisaElNucleo(sql, comunes);
  assert.deepEqual(pisa('create table public.mia (id int); create or replace function propio.embudo() returns jsonb;'), []);
  assert.deepEqual(pisa('-- create or replace function public.fn_caja()\nselect 1;'), []);
  assert.deepEqual(pisa('create or replace function fn_caja() returns jsonb;'), ['function public.fn_caja']);
  assert.deepEqual(pisa('DROP FUNCTION IF EXISTS "public"."fn_caja"();'), ['function public.fn_caja']);
  assert.deepEqual(pisa('alter table ventas drop column monto;'), ['column public.ventas.monto']);
  assert.deepEqual(pisa('drop policy ver on public.ventas;'), ['policy ver on public.ventas']);
  assert.equal(pisa('truncate table interno.tablas_propias;').length, 1);
});

test('el sello ve un archivo que tapa a otro del núcleo, y que falte nucleo.json', () => {
  const crm = mkdtempSync(join(tmpdir(), 'crm-sello-'));
  try {
    const poner = (r, t = '') => { mkdirSync(dirname(join(crm, r)), { recursive: true }); writeFileSync(join(crm, r), t); };
    const nucleo = { 'web/src/lib.ts': 'x', 'web/vite.config.ts': 'x', 'web/src/paginas/Caja.tsx': 'x' };
    for (const r of [...Object.keys(nucleo), 'web/src/lib.js', 'web/vite.config.mjs', 'web/src/propio/lib.ts', 'web/src/paginas/Nueva.tsx', 'web/dist/src/lib.js']) poner(r);
    assert.deepEqual(tapanAlNucleo(crm, nucleo).map(([r]) => r).sort(), ['web/src/lib.js', 'web/vite.config.mjs']);
    poner('supabase/migrations/20260101000100_esquema.sql');
    assert.equal(faltaElSello(crm), false, 'un CRM que todavía no pasó al núcleo');
    poner('supabase/migrations/20261224001100_nucleo_usa_ganchos.sql');
    assert.equal(faltaElSello(crm), true, 'pasó al núcleo y no tiene el registro');
    mkdirSync(join(crm, 'modulos'));
    assert.equal(faltaElSello(crm), false, 'la plantilla');
  } finally {
    rmSync(crm, { recursive: true, force: true });
  }
});

test('las migraciones del núcleo no vuelven a escribir los ganchos que cada CRM puede reemplazar', () => {
  const propias = existsSync(join(raiz, REGISTRO)) ? JSON.parse(readFileSync(join(raiz, REGISTRO), 'utf8')).migraciones.filter((m) => m.de === 'propia').map((m) => m.archivo) : [];
  for (const f of readdirSync(migraciones).filter((x) => /_(nucleo|modulo)_/.test(x) && !propias.includes(x))) {
    if (/_modulo_/.test(f)) continue; // un módulo sí llena su gancho, una sola vez
    assert.doesNotMatch(readFileSync(join(migraciones, f), 'utf8').replace(/--.*$/gm, ''), /(create or replace|drop) function (if exists )?propio\./i, f);
  }
});
