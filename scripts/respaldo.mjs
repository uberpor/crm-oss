// Copia de seguridad completa: todos los datos y las fotos de los comprobantes.
// El plan gratis de Supabase NO hace respaldos: córrelo cada semana y antes de cambios grandes.
// Uso: node scripts/respaldo.mjs produccion
// Queda en respaldos/ (no va a git). Tiene datos personales: guárdalo en un lugar privado.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { claves, conReintentos, entorno, leerJson, RAIZ, sql } from './supabase.mjs';

const nombre = process.argv[2];
const { ref } = entorno(nombre);
const [{ r }] = await conReintentos('Respaldo', () => sql(ref, 'select interno.exportar() as r', { soloLectura: true }));
const respaldo = typeof r === 'string' ? JSON.parse(r) : r;
for (const [tabla, cantidad] of Object.entries(respaldo.conteo)) {
  if (respaldo.tablas[tabla]?.length !== cantidad) throw new Error(`El respaldo llegó incompleto en ${tabla}. No lo guardo: vuelve a intentar.`);
}
const sello = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const carpeta = join(RAIZ, 'respaldos', `${leerJson('cliente.json').slug}-${nombre}-${sello}`);
mkdirSync(carpeta, { recursive: true, mode: 0o700 });
writeFileSync(join(carpeta, 'datos.json'), JSON.stringify(respaldo), { mode: 0o600 });

const comprobantes = respaldo.tablas.comprobantes;
const c = comprobantes.length ? claves(ref) : null;
for (const { ruta } of comprobantes) {
  if (!/^[0-9a-f-]{36}\/[\w.-]+$/.test(ruta) || ruta.includes('..')) throw new Error(`Ruta de comprobante rara: ${ruta}`);
  const resp = await fetch(`${c.url}/storage/v1/object/comprobantes/${ruta}`, { headers: { apikey: c.servicio, authorization: `Bearer ${c.servicio}` } });
  if (!resp.ok) throw new Error(`No pude bajar el comprobante ${ruta} (${resp.status}). El respaldo quedó incompleto.`);
  const destino = join(carpeta, 'comprobantes', ruta);
  mkdirSync(dirname(destino), { recursive: true, mode: 0o700 });
  writeFileSync(destino, Buffer.from(await resp.arrayBuffer()), { mode: 0o600 });
}
console.log(`Respaldo completo en ${carpeta}`);
console.log(`  ${respaldo.conteo.contactos} contactos · ${respaldo.conteo.ventas} ventas · ${respaldo.conteo.cobros} cuotas · ${comprobantes.length} comprobantes`);
