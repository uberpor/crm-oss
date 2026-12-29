import { defineConfig, devices } from '@playwright/test';
import { CLIENTE } from '../../web/src/cliente.ts';

// Por defecto corre contra el servidor local (base vacía, sin cuentas ni internet).
// ENTORNO=pruebas corre contra el proyecto de pruebas de Supabase. Nunca contra producción.
// Usa el Google Chrome de la computadora (no descarga navegadores).
const enPruebas = process.env.ENTORNO === 'pruebas';
const puerto = enPruebas ? 4173 : Number(process.env.PUERTO_E2E ?? 54401); // otro puerto: para probar dos CRM a la vez

export default defineConfig({
  testDir: '..',
  testMatch: /(e2e|propio)\/[^/]+\.spec\.ts$/, // las del núcleo y las propias de este CRM (tests/propio)
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../test-results',
  use: {
    baseURL: `http://localhost:${puerto}`,
    channel: 'chrome',
    locale: CLIENTE.idioma,
    timezoneId: 'Asia/Tokyo', // a propósito distinta: las horas son las del negocio, no las del navegador
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'], channel: 'chrome' }, testIgnore: /celular/ },
    { name: 'celular', use: { ...devices['Pixel 7'], channel: 'chrome' }, testMatch: /celular/ },
  ],
  webServer: {
    command: enPruebas
      ? `node node_modules/vite/bin/vite.js build --config web/vite.config.ts --mode pruebas && node node_modules/vite/bin/vite.js preview --config web/vite.config.ts --port ${puerto}`
      : `node scripts/demo.mjs --vacia --puerto ${puerto} --carpeta dist-local`,
    cwd: '../..',
    url: `http://localhost:${puerto}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
