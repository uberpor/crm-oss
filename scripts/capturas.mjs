// Saca capturas de la demo (dueño, un rol que no ve la plata y celular) para revisar el diseño.
// Falla si la página tiene errores, si un número sale cortado o si algo se sale de la pantalla.
// Uso: npm run capturas   → quedan en test-results/capturas/
import { herramienta } from './herramientas.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from '@playwright/test';
import { CLIENTE } from '../tests/db/ayuda.js';
import { CLAVE_DEMO, correoDemo, iniciar } from './local/servidor.mjs';
import { sembrar } from './local/datos-demo.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(raiz, 'dist-capturas');
const salida = join(raiz, 'test-results', 'capturas');
mkdirSync(salida, { recursive: true });
herramienta('vite', ['build', '--config', 'web/vite.config.ts', '--mode', 'demo', '--outDir', web, '--logLevel', 'error'], {
  cwd: raiz, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: 'local', VITE_SUPABASE_KEY: 'local', VITE_ENTORNO: 'demo' },
});
const { origen, cerrar } = await iniciar({ puerto: Number(process.env.PUERTO_CAPTURAS ?? 54402), web, sembrar });
const navegador = await chromium.launch({ channel: 'chrome' });
const errores = [];

async function recorrer(rol, nombre, rutas, opciones) {
  const contexto = await navegador.newContext(opciones);
  const page = await contexto.newPage();
  page.on('pageerror', (e) => errores.push(`${nombre}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errores.push(`${nombre}: ${m.text()}`); });
  await page.goto(origen);
  await page.waitForSelector('text=Entrar como');
  if (nombre === 'dueno') await page.screenshot({ path: join(salida, 'entrar.png') });
  await page.getByLabel('Correo').fill(correoDemo(rol));
  await page.getByLabel('Contraseña').fill(CLAVE_DEMO);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('heading', { name: /^Hola, / }).waitFor();
  for (const ruta of rutas) {
    if (ruta === 'contacto') { // la ficha del primer contacto con aplicación (nivel, triage y atribución)
      await page.goto(`${origen}/#/llamadas/contactos`);
      await page.getByRole('table').waitFor();
      await page.getByLabel('Filtrar por nivel').selectOption('A'); // sin scoring no hay nivel A: entonces cualquiera
      if (!(await page.getByRole('table').count())) await page.getByLabel('Filtrar por nivel').selectOption('');
      await page.getByRole('table').getByRole('link').first().click();
      await page.getByRole('heading', { name: /^Aplicación/ }).waitFor();
    } else {
      await page.goto(`${origen}/#/${ruta}`);
    }
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(250);
    // Contra el ancho del equipo y no contra innerWidth: en celular, Chrome lo agranda cuando la página se desborda
    const cortados = await page.evaluate((ancho) => [
      ...[...document.querySelectorAll('.kpi-valor, .comision strong')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `sale cortado «${e.textContent}»`),
      ...(document.documentElement.scrollWidth > ancho + 1 ? ['la página se sale de la pantalla'] : []),
    ], page.viewportSize().width);
    errores.push(...cortados.map((t) => `${nombre} · ${ruta}: ${t}`));
    await page.screenshot({ path: join(salida, `${nombre}-${ruta.replace(/\W+/g, '-')}.png`), fullPage: ['contacto', 'panel', 'marketing'].includes(ruta) });
  }
  await contexto.close();
}
const marketing = CLIENTE.marketing?.activo ? ['marketing'] : [];
const pantalla = { viewport: { width: 1440, height: 900 }, locale: CLIENTE.idioma };
await recorrer('dueno', 'dueno', ['panel', 'llamadas', 'llamadas/contactos', 'cierre', 'ventas', 'ventas/nueva', 'caja', 'ajustes/usuarios', 'ajustes/comision', 'ajustes/scoring', 'contacto', ...marketing], pantalla);
const sinPlata = Object.entries(CLIENTE.roles).find(([, p]) => !p.ve_plata)?.[0];
if (sinPlata) await recorrer(sinPlata, sinPlata, ['panel', 'llamadas', 'ajustes/usuarios', ...marketing], pantalla);
await recorrer('dueno', 'celular', ['panel', 'llamadas', 'llamadas/contactos', 'cierre', 'ventas', 'caja', 'ajustes/usuarios', 'ajustes/comision', 'ajustes/scoring', 'contacto', ...marketing], { ...devices['Pixel 7'], locale: CLIENTE.idioma });
await navegador.close();
await cerrar();
console.log(`Capturas en ${salida}`);
if (errores.length) { console.error('Errores en la página:\n' + [...new Set(errores)].join('\n')); process.exit(1); }
process.exit(0);
