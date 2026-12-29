// Publica TODO (base, funciones, configuración y web) y comprueba que quedó bien.
// Uso: node scripts/publicar.mjs pruebas
//      node scripts/publicar.mjs produccion --confirmado   (solo con el sí de la persona)
//
// Frenos: si una prueba falla, no se publica nada. Producción exige que ESTE MISMO código ya
// haya pasado las pruebas de punta a punta en el entorno de pruebas, y antes hace un respaldo.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { funcionesDelCrm } from './aplicar-cliente.mjs';
import { guion, herramienta } from './herramientas.mjs';
import { cambiarConfiguracion, claves, cli, conReintentos, entorno, leerJson, RAIZ, sql } from './supabase.mjs';

const nombre = process.argv[2];
const MARCA_OK = join(RAIZ, 'test-results-ok.json');
const SIN_CLAVE_503 = ['calendly', 'calcom', 'fathom', 'manychat'];
const paso = (t) => console.log(`\n▸ ${t}`);
const correr = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: RAIZ, stdio: 'inherit', env: { ...process.env, ...env } });

/** Huella del código que se publica (para saber si lo de producción es lo mismo que se probó). */
function huella() {
  const h = createHash('sha256');
  const sumar = (ruta) => {
    const completa = join(RAIZ, ruta);
    if (statSync(completa).isDirectory()) return readdirSync(completa).sort().filter((f) => !f.startsWith('.')).forEach((f) => sumar(join(ruta, f)));
    h.update(ruta).update('\0').update(readFileSync(completa)).update('\0');
  };
  ['cliente.json', 'package-lock.json', 'web', 'supabase/migrations', 'supabase/functions', 'scripts/plantillas/config.toml'].forEach(sumar);
  return h.digest('hex');
}

async function principal() {
  const e = entorno(nombre);
  const esProduccion = nombre === 'produccion';
  const proyecto = `crm-${leerJson('cliente.json').slug}`;
  if (esProduccion && !process.argv.includes('--confirmado')) throw new Error('Para producción hace falta el sí de la persona: agrega --confirmado.');
  // README y CONECTAR-CRM llevan la dirección del proyecto: se ponen al día ANTES de comparar con lo que se probó.
  correr(process.execPath, ['scripts/aplicar-cliente.mjs']);
  if (esProduccion) {
    const ok = existsSync(MARCA_OK) ? JSON.parse(readFileSync(MARCA_OK, 'utf8')) : null;
    if (ok?.huella !== huella()) throw new Error('Este código todavía no pasó las pruebas en el entorno de pruebas. Primero: node scripts/publicar.mjs pruebas');
  }

  paso('Pruebas locales');
  guion('test');
  guion('test:e2e');

  const [{ existe }] = await conReintentos('Revisar la base', () => sql(e.ref, `select to_regprocedure('interno.exportar()') is not null as existe`, { soloLectura: true }));
  if (esProduccion && existe) {
    paso('Respaldo antes de tocar producción');
    correr(process.execPath, ['scripts/respaldo.mjs', 'produccion']);
  }

  paso('Base de datos');
  await conReintentos('Base de datos', () => cli(['db', 'push', `--remote=${e.ref}`]));
  const locales = readdirSync(join(RAIZ, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).map((f) => f.split('_')[0]).sort();
  const remotas = (await conReintentos('Revisar migraciones', () => sql(e.ref, 'select version from supabase_migrations.schema_migrations order by version', { soloLectura: true }))).map((f) => f.version);
  if (JSON.stringify(locales) !== JSON.stringify(remotas)) throw new Error(`Las migraciones no coinciden. Aquí: ${locales.join(', ')}. Publicadas: ${remotas.join(', ')}.`);

  // Desde aquí la migración del cliente (0/5) queda congelada: los cambios van en migraciones nuevas.
  const entornos = leerJson('entornos.json');
  if (!entornos[nombre].publicado) {
    entornos[nombre].publicado = true;
    writeFileSync(join(RAIZ, 'entornos.json'), JSON.stringify(entornos, null, 2) + '\n');
  }

  paso('Funciones web (conector, usuarios, Calendly y Fathom)');
  // Se nombran una por una: así una función que este CRM omite (funciones_omitidas) nunca pisa a la que ya está publicada con ese nombre
  const funciones = funcionesDelCrm(leerJson('cliente.json'), readdirSync(join(RAIZ, 'supabase', 'functions')));
  await conReintentos('Funciones', () => cli(['functions', 'deploy', ...funciones, '--use-api', `--remote=${e.ref}`]));

  paso('Configuración de acceso y secretos');
  // Se escribe solo si cambió: con rol «Developer» se puede publicar, pero no cambiar la configuración.
  const env = { SITIO_URL: e.sitio };
  const dif = await conReintentos('Configuración', () => cli(['config', 'diff', `--remote=${e.ref}`], { json: true, env }));
  if (!Array.isArray(dif.changes)) throw new Error('No entendí la respuesta de «supabase config diff»: no sigo sin saber si el registro está cerrado.');
  if (dif.changes.some((x) => x.class === 'update')) {
    await conReintentos('Configuración', () => cambiarConfiguracion(['config', 'push', `--remote=${e.ref}`, '--yes'], { env }));
  } else console.log('  La configuración ya estaba al día.');
  const sitios = (esProduccion ? [e.sitio] : [e.sitio, 'http://localhost:4173', 'http://localhost:5173']).join(',');
  const secretos = await conReintentos('Secretos', () => cli(['secrets', 'list', `--remote=${e.ref}`], { json: true }));
  const huellaSitios = createHash('sha256').update(sitios).digest('hex');
  if (!JSON.stringify(secretos).includes(huellaSitios)) {
    await conReintentos('Secretos', () => cambiarConfiguracion(['secrets', 'set', `--remote=${e.ref}`, `SITIOS_PERMITIDOS=${sitios}`]));
  } else console.log('  Los secretos ya estaban al día.');

  paso('Página web');
  const c = await conReintentos('Claves', () => claves(e.ref));
  writeFileSync(join(RAIZ, `.env.${nombre}`), `VITE_SUPABASE_URL=${c.url}\nVITE_SUPABASE_KEY=${c.publica}\nVITE_ENTORNO=${nombre}\n`);
  herramienta('vite', ['build', '--config', 'web/vite.config.ts', '--mode', nombre, '--logLevel', 'warn'], { stdio: 'inherit' });
  herramienta('wrangler', ['pages', 'deploy', 'dist', '--project-name', proyecto, '--branch', e.rama, '--commit-dirty=true'], { stdio: 'inherit' });

  paso('Comprobar lo publicado');
  const problemas = [];
  const estado = async (f) => (await fetch(`${c.url}/functions/v1/${f}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status;
  for (const f of funciones) {
    // Sin firma ni sesión tiene que decir que no: 401, o 503 si todavía no tiene su clave
    const esperados = SIN_CLAVE_503.includes(f) ? [401, 503] : [401];
    const s = await estado(f);
    if (!esperados.includes(s)) problemas.push(`La función ${f} respondió ${s} (esperaba ${esperados.join(' o ')}).`);
  }
  const registro = await fetch(`${c.url}/auth/v1/signup`, {
    method: 'POST', headers: { apikey: c.publica, 'content-type': 'application/json' },
    body: JSON.stringify({ email: `intruso.${Date.now()}@crm-prueba.test`, password: 'una-clave-larga-123' }),
  }).then((r) => r.json());
  if (registro.error_code !== 'signup_disabled') problemas.push('¡Cualquiera puede registrarse! Revisa la configuración de acceso antes de usarlo.');
  const anon = await fetch(`${c.url}/rest/v1/contactos?select=id&limit=1`, { headers: { apikey: c.publica } });
  if (anon.ok) problemas.push('¡Se pueden leer contactos sin iniciar sesión!');
  const local = readFileSync(join(RAIZ, 'dist', 'index.html'), 'utf8').match(/assets\/index-[\w-]+\.js/)?.[0];
  let vivo;
  for (let i = 0; i < 10 && vivo !== local; i++) {
    if (i) await new Promise((r) => setTimeout(r, 3000));
    vivo = await fetch(`${e.sitio}/?v=${Date.now()}`).then((r) => r.text()).then((t) => t.match(/assets\/index-[\w-]+\.js/)?.[0]).catch(() => null);
  }
  if (vivo !== local) problemas.push(`La web publicada (${vivo ?? 'no responde'}) no es la que se construyó (${local}).`);
  if (problemas.length) throw new Error('Se publicó, pero la comprobación encontró problemas:\n' + problemas.map((p) => `  · ${p}`).join('\n'));
  console.log('  Funciones, registro cerrado, datos protegidos y web: todo bien.');

  if (!esProduccion) {
    paso('Pruebas de punta a punta en el entorno de pruebas');
    correr(process.execPath, ['scripts/sembrar-pruebas.mjs']);
    guion('test:e2e:pruebas');
    writeFileSync(MARCA_OK, JSON.stringify({ huella: huella(), fecha: new Date().toISOString() }) + '\n');
  }
  console.log(`\n✔ Publicado y comprobado: ${e.sitio}`);
}

principal().catch((err) => {
  console.error(`\n✘ ${err.status !== undefined ? 'Un paso falló (el detalle está arriba).' : err.message}`);
  process.exit(1);
});
