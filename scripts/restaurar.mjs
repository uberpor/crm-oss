// Restaura un respaldo en un proyecto de Supabase VACÍO (recién publicado, sin usuarios ni datos).
// Uso: node scripts/restaurar.mjs respaldos/<carpeta> pruebas|produccion --confirmado
// Primero ensáyalo en pruebas. Después, cada persona necesita un «Enlace de acceso» nuevo.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { authAdmin, claves, cli, conReintentos, entorno, sql } from './supabase.mjs';

const [carpeta, nombre] = process.argv.slice(2);
if (!carpeta || !process.argv.includes('--confirmado')) throw new Error('Uso: node scripts/restaurar.mjs respaldos/<carpeta> pruebas|produccion --confirmado');
const e = entorno(nombre);
const crudo = readFileSync(resolve(carpeta, 'datos.json'), 'utf8');
const respaldo = JSON.parse(crudo);
// Antes de crear a nadie: que el archivo esté entero y que estén todas las fotos que nombra
for (const [t, n] of Object.entries(respaldo.conteo ?? {})) {
  const hay = respaldo.tablas?.[t]?.length ?? 0;
  if (hay !== n) throw new Error(`El respaldo está incompleto: la tabla ${t} tenía ${n} filas y el archivo trae ${hay}. No se tocó nada.`);
}
const sinFoto = respaldo.tablas.comprobantes.filter((f) => !existsSync(resolve(carpeta, 'comprobantes', f.ruta)));
if (sinFoto.length) throw new Error(`Al respaldo le faltan ${sinFoto.length} de ${respaldo.tablas.comprobantes.length} comprobantes. No se tocó nada.`);
const [{ n }] = sql(e.ref, 'select (select count(*) from public.perfiles) + (select count(*) from public.contactos) + (select count(*) from public.ventas) as n', { soloLectura: true });
if (Number(n) > 0) throw new Error('Ese proyecto ya tiene datos. Solo se restaura en uno vacío.');

const c = await conReintentos('Claves', () => claves(e.ref));
for (const p of respaldo.tablas.perfiles) {
  const u = await authAdmin(c, '/admin/users', { id: p.id, email: p.email, email_confirm: true });
  if (u.id !== p.id) throw new Error(`Supabase no respetó el id de ${p.email}. No sigo: hay que revisar antes de restaurar.`);
}
const temporal = mkdtempSync(join(tmpdir(), 'crm-'));
try {
  const marca = `r${randomBytes(8).toString('hex')}`;
  writeFileSync(join(temporal, 'restaurar.sql'), `select interno.restaurar($${marca}$${crudo}$${marca}$::jsonb) as r;\n`, { mode: 0o600 });
  cli(['db', 'query', `--remote=${e.ref}`, '-f', join(temporal, 'restaurar.sql')], { json: true });
} finally {
  rmSync(temporal, { recursive: true, force: true });
}
for (const f of respaldo.tablas.comprobantes) {
  const r = await fetch(`${c.url}/storage/v1/object/comprobantes/${f.ruta}`, {
    method: 'POST', body: readFileSync(resolve(carpeta, 'comprobantes', f.ruta)),
    headers: { apikey: c.servicio, authorization: `Bearer ${c.servicio}`, 'content-type': f.tipo_mime || 'application/octet-stream' },
  });
  if (!r.ok) throw new Error(`Los datos quedaron restaurados, pero no pude subir el comprobante ${f.ruta} (${r.status}).`);
}
// Lo que quedó en la base, no lo que decía el archivo
const [hay] = sql(e.ref, 'select (select count(*) from public.contactos) as contactos, (select count(*) from public.ventas) as ventas, (select count(*) from public.comprobantes) as comprobantes', { soloLectura: true });
console.log(`Restaurado: ${hay.contactos} contactos, ${hay.ventas} ventas, ${hay.comprobantes} comprobantes.`);
console.log('Ahora cada persona necesita un enlace de acceso nuevo (y crear otra clave del conector si lo usaba).');
