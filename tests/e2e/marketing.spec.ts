// Marketing de punta a punta: cargar un CSV, repetirlo, y que sea opcional por cliente.
import { test, expect } from '@playwright/test';
import { aviso, CLIENTE, entrar, ENTORNO, ROLES } from './ayuda.ts';
import { hoyLocal, sumarDias } from '../../web/src/formato.ts';

const ayer = sumarDias(hoyLocal(), -1);
const archivo = (texto: string) => ({ name: 'metricas.csv', mimeType: 'text/csv', buffer: Buffer.from(texto) });

test('sin marketing en cliente.json, el CRM queda igual que antes', async ({ page }) => {
  test.skip(CLIENTE.marketing, 'este cliente usa Marketing');
  await entrar(page, 'dueno');
  await expect(page.getByRole('link', { name: 'Marketing' })).toHaveCount(0);
  await page.goto('/#/marketing');
  await expect(page.getByRole('heading', { name: /^Hola, / })).toBeVisible();
});

test('cargar un CSV: muestra lo leído, frena lo que no entiende y repetirlo no duplica', async ({ page }) => {
  test.skip(!CLIENTE.marketing || ENTORNO === 'pruebas', 'este cliente no usa Marketing');
  await entrar(page, 'dueno');
  await page.getByRole('link', { name: 'Marketing' }).click();
  await expect(page.getByRole('heading', { name: 'Marketing' })).toBeVisible();
  await expect(page.locator('.kpi', { hasText: 'Vistas de la cuenta' })).toContainText('SIN DATO');
  const abrir = async (texto: string) => {
    await page.getByRole('button', { name: 'Cargar CSV' }).click();
    await page.getByLabel('Archivo CSV').setInputFiles(archivo(texto));
  };
  await abrir(`Link;Publicado;Vistas\nhttps://www.instagram.com/reel/PRUEBA1111/;${ayer};mil`);
  await expect(page.getByText('no entiendo «mil»')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Importar/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Volver' }).click();

  const bueno = `Link;Publicado;Título;Palabra clave;Vistas\nhttps://www.instagram.com/reel/PRUEBA1111/;${ayer};Reel de prueba;guía;1.234`;
  for (let i = 0; i < 2; i++) {
    await abrir(bueno);
    await page.getByRole('button', { name: 'Importar 1 filas' }).click();
    await aviso(page, 'Métricas importadas');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  // Ayer pudo ser la semana pasada: por fechas se ve siempre
  await page.getByRole('tab', { name: 'Fechas' }).click();
  const fila = page.getByRole('row', { name: /Reel de prueba/ });
  await expect(fila).toHaveCount(1);
  await expect(fila).toContainText('GUIA');
  await expect(fila).toContainText('SIN DATO'); // sin rastro no se inventan ceros

  await page.getByRole('button', { name: 'Palabra clave de Reel de prueba' }).click();
  await page.getByLabel('Qué palabra pide comentar').fill('método');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(fila).toContainText('METODO');

  await page.getByRole('button', { name: 'Actualizar Instagram' }).click();
  await expect(page.locator('.aviso-error').filter({ hasText: 'carga las métricas con un CSV' })).toBeVisible();
});

test('quien no administra ve Marketing sin poder importar, y sin plata si no la ve', async ({ page }) => {
  const rol = ROLES.find((r) => !CLIENTE.roles[r].administra && !CLIENTE.roles[r].ve_plata);
  test.skip(!CLIENTE.marketing || !rol, 'no aplica a este cliente');
  await entrar(page, rol!);
  await page.getByRole('link', { name: 'Marketing' }).click();
  await expect(page.locator('.kpi', { hasText: 'Agendas' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cargar CSV' })).toHaveCount(0);
  await expect(page.getByText('Cobrado')).toHaveCount(0);
});

test('avisa si la actualización falló o si el permiso de Instagram está por vencer, también en el celular', async ({ page }) => {
  test.skip(!CLIENTE.marketing || ENTORNO === 'pruebas', 'este cliente no usa Marketing');
  const en = (d: number) => new Date(Date.now() + d * 86400e3).toISOString();
  let estado: unknown = { ultima_ok: en(-0.1), fallo: null, diaria: { programada_el: en(-9), ultimo_el: en(-0.1), sin_respuesta: false },
    permiso: { conectada_el: en(-9), vence_el: en(50), renovada_el: en(-9), error: null, error_el: null } };
  await page.route('**/rest/v1/rpc/fn_metricas_estado', (r) => r.fulfill({ json: estado }));
  await entrar(page, 'dueno');
  await page.getByRole('link', { name: 'Marketing' }).click();
  await expect(page.getByText('Se actualiza solo cada día')).toBeVisible();
  await expect(page.getByText(/permiso de Instagram|falló/)).toHaveCount(0);

  estado = { ultima_ok: en(-2), fallo: { fuente: 'meta', hecha_el: en(-0.1), detalle: 'Instagram pidió esperar: demasiadas consultas (código 4).' },
    diaria: { programada_el: en(-50), ultimo_el: en(-0.1), sin_respuesta: false },
    permiso: { conectada_el: en(-55), vence_el: en(5), renovada_el: null, error: 'Instagram no respondió.', error_el: en(-0.1) } };
  await page.setViewportSize({ width: 375, height: 800 });
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: /Instagram \(Meta\) falló \(.*demasiadas consultas/ })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: /no se pudo renovar y vence el .*Motivo: Instagram no respondió/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('al cambiar de semana no se ven los números de la anterior con el título de la nueva', async ({ page }) => {
  test.skip(!CLIENTE.marketing, 'este cliente no usa Marketing');
  await entrar(page, 'dueno');
  await page.getByRole('link', { name: 'Marketing' }).click();
  const agendas = page.locator('.kpi', { hasText: 'Agendas' });
  await expect(agendas).toBeVisible();
  let soltar = () => {};
  const espera = new Promise<void>((r) => { soltar = r; });
  await page.route('**/rpc/fn_marketing', async (r) => { await espera; await r.continue(); });
  await page.getByRole('button', { name: 'Anterior' }).click();
  await expect(agendas).toHaveCount(0);
  soltar();
  await expect(agendas).toBeVisible();
});

test('con la pestaña abierta de un día para el otro, «Hoy» vuelve a pedir las llamadas', async ({ page }) => {
  test.skip(ENTORNO === 'pruebas', 'mueve el reloj del navegador: la sesión real vencería');
  await page.clock.install({ time: new Date() });
  let pedidos = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('fn_vence_hoy')) pedidos++; });
  await entrar(page, CLIENTE.roles.setter ? 'setter' : 'dueno');
  await expect.poll(() => pedidos).toBeGreaterThan(0);
  const antes = pedidos;
  await page.clock.fastForward('24:00:00');
  await expect.poll(() => pedidos).toBeGreaterThan(antes);
});
