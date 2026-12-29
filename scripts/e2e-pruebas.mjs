// Pruebas de punta a punta contra el ENTORNO DE PRUEBAS (nunca producción). Uso: npm run test:e2e:pruebas
import { herramienta } from './herramientas.mjs';

try {
  herramienta('@playwright/test', ['test', '-c', 'tests/e2e/playwright.config.ts', ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, ENTORNO: 'pruebas' } }, 'playwright');
} catch (e) { process.exit(e.status || 1); }
