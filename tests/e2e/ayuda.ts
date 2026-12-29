import { existsSync, readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { CLIENTE } from '../../web/src/cliente.ts';
import { aInputLocal } from '../../web/src/formato.ts';

export { CLIENTE };
export { dinero } from '../../web/src/formato.ts';
export type Rol = keyof typeof CLIENTE.roles;
export const ROLES = Object.keys(CLIENTE.roles) as Rol[];
export const ENTORNO = process.env.ENTORNO === 'pruebas' ? 'pruebas' : 'local';

function env(archivo: string): Record<string, string> {
  const ruta = new URL(`../../${archivo}`, import.meta.url);
  if (!existsSync(ruta)) throw new Error(`Falta ${archivo}: corre primero node scripts/sembrar-pruebas.mjs`);
  return Object.fromEntries(readFileSync(ruta, 'utf8').split('\n').filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}
const publico = ENTORNO === 'pruebas' ? env('.env.pruebas') : null;
const privado = ENTORNO === 'pruebas' ? env('.env.pruebas.local') : null;
if (publico && (publico.VITE_ENTORNO !== 'pruebas' || !/^https:\/\/\w+\.supabase\.co$/.test(publico.VITE_SUPABASE_URL ?? ''))) {
  throw new Error('.env.pruebas no apunta al entorno de pruebas');
}
/** Dirección del conector de Claude Code en el entorno que se prueba. */
export const urlConector = (base: string) => `${publico ? publico.VITE_SUPABASE_URL : base}/functions/v1/mcp`;
export const usuario = (rol: Rol) => (privado
  ? { email: privado[`PRUEBA_${rol.toUpperCase()}_EMAIL`], clave: privado[`PRUEBA_${rol.toUpperCase()}_CLAVE`] }
  : { email: `${rol}@demo.local`, clave: 'demo-demo-demo' });

export async function entrar(page: Page, rol: Rol) {
  const u = usuario(rol);
  await page.goto('/');
  await page.getByLabel('Correo').fill(u.email);
  await page.getByLabel('Contraseña').fill(u.clave);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Hola, / })).toBeVisible();
  await expect(page.getByText(ENTORNO === 'pruebas' ? 'ENTORNO DE PRUEBAS' : 'DEMO', { exact: true }).filter({ visible: true }).first()).toBeVisible();
}

/** Valor para <input type="datetime-local"> en la hora del negocio, a N minutos de ahora. */
export const localEn = (minutos: number) => aInputLocal(new Date(Date.now() + minutos * 60e3).toISOString());
/** Texto único por corrida: los datos de otras corridas no se confunden con estos. */
export const marca = () => `E2E ${new Date().toISOString().slice(5, 19).replace(/[-:T]/g, '')}`;

export async function aviso(page: Page, texto: string | RegExp) {
  await expect(page.locator('.aviso-ok').filter({ hasText: texto }).first()).toBeVisible();
}
export async function sinErrores(page: Page) {
  await expect(page.locator('.aviso-error')).toHaveCount(0);
}
