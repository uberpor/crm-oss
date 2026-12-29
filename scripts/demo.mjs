// Demo del CRM en esta computadora, con la marca del cliente y datos de mentira. Sin cuentas y sin internet.
// Uso: npm run demo                 (abre http://localhost:54400)
//      node scripts/demo.mjs --vacia --puerto 54401 --carpeta dist-local   (así la usan las pruebas de punta a punta)
import { herramienta } from './herramientas.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iniciar, CLAVE_DEMO, correoDemo } from './local/servidor.mjs';
import { sembrar } from './local/datos-demo.mjs';

const arg = (nombre, defecto) => { const i = process.argv.indexOf(nombre); return i > 0 ? process.argv[i + 1] : defecto; };
const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const vacia = process.argv.includes('--vacia');
const puerto = Number(arg('--puerto', 54400));
const web = join(raiz, arg('--carpeta', 'dist-demo'));

herramienta('vite', ['build', '--config', 'web/vite.config.ts', '--mode', 'demo', '--outDir', web, '--logLevel', 'warn'], {
  cwd: raiz, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: 'local', VITE_SUPABASE_KEY: 'local', VITE_ENTORNO: 'demo' },
});
const { origen } = await iniciar({ puerto, web, sembrar: vacia ? null : sembrar, claveCalendly: 'clave-local-de-calendly', claveCalcom: 'clave-local-de-calcom', claveFathom: 'whsec_Y2xhdmUtbG9jYWwtZGUtZmF0aG9t',
  secretoManychat: 'secreto-local-de-manychat-para-la-demo' });
console.log(`\nDemo lista: ${origen}`);
console.log(`Entra con los botones «Entrar como…» (o con ${correoDemo('dueno')} / ${CLAVE_DEMO}). Para cerrarla: Ctrl+C.\n`);
