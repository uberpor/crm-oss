// La hora del lead en la zona en la que reservó.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { horaLead } from '../../web/src/zona.ts';

test('hora del lead: día, hora y lugar en su zona, también cuando allá ya es otro día', () => {
  const m = horaLead('2026-12-23T23:30:00Z', 'Europe/Madrid', 'America/Argentina/Buenos_Aires');
  assert.deepEqual(m, { lugar: 'España', dia: 'jueves 24 de diciembre', fecha: '24/12', hora: '00:30', distinta: true });
  const n = horaLead('2026-07-01T18:00:00Z', 'America/New_York', 'America/Lima');
  assert.equal(n.lugar, 'Nueva York');
  assert.equal(n.hora, '14:00', 'respeta el horario de verano');
});

test('hora del lead: misma hora que el negocio, y sin zona o con una rara no inventa nada', () => {
  assert.equal(horaLead('2026-12-23T18:00:00Z', 'America/Montevideo', 'America/Argentina/Buenos_Aires').distinta, false);
  for (const z of [null, undefined, '', 'Marte/Crater']) assert.equal(horaLead('2026-12-23T18:00:00Z', z, 'America/Lima'), null);
  assert.equal(horaLead('no es fecha', 'Europe/Madrid', 'America/Lima'), null);
});

test('hora del lead: la web y las funciones usan exactamente el mismo cálculo', () => {
  const leer = (r) => readFileSync(new URL(`../../${r}`, import.meta.url), 'utf8');
  assert.equal(leer('web/src/zona.ts'), leer('supabase/functions/_shared/zona.ts'));
});
