// Lo que agregan los módulos opcionales, en la pantalla. Cada prueba corre solo si este CRM tiene ese módulo.
import { createHmac } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { aviso, CLIENTE, dinero, ENTORNO, entrar, marca, ROLES, sinErrores } from './ayuda.ts';
import { num, pct } from '../../web/src/formato.ts';
import { embudoIdeal, FASES } from '../../web/src/setting.ts';

const id = marca();

test('metas: el mes contra los objetivos de cliente.json, y sin objetivo dice SIN DATO', async ({ page }) => {
  test.skip(!CLIENTE.metas, 'Este CRM no tiene metas.');
  await entrar(page, 'dueno');
  for (const titulo of ['Conversaciones por día', 'Tasa de agenda', 'Show-up', 'Tasa de cierre']) await expect(page.locator('.kpi', { hasText: titulo }).first()).toContainText('Objetivo:');
  if (CLIENTE.metas!.show_up === null) await expect(page.locator('.kpi', { hasText: 'Show-up' })).toContainText('Objetivo: SIN DATO');
  await sinErrores(page);
});

test('IVA: una venta nueva lo lleva, y se puede marcar que no', async ({ page }) => {
  test.skip(!CLIENTE.modulos.includes('iva'), 'Este CRM no usa el módulo «iva».');
  await entrar(page, 'dueno');
  await page.goto('/#/ventas/nueva');
  await page.getByLabel('Contacto').fill(`Iva ${id}`);
  await page.getByRole('button', { name: `+ Crear contacto «Iva ${id}»` }).click();
  await page.getByRole('dialog', { name: 'Nuevo contacto' }).getByRole('button', { name: 'Crear contacto' }).click();
  await page.getByLabel('Servicio').fill(CLIENTE.servicios[0]);
  await page.getByLabel(/^Precio pactado/).fill('1210');
  await expect(page.getByLabel(/Esta venta no lleva IVA/)).not.toBeChecked();
  if (CLIENTE.roles.setter) await page.getByLabel('¿Qué setter la generó?').selectOption('ninguno');
  await page.getByRole('button', { name: /Registrar venta de/ }).click();
  await aviso(page, 'Venta registrada');
  const precio = page.locator('.kpi', { hasText: 'Precio pactado' });
  await expect(precio).toContainText(`IVA del ${CLIENTE.iva_pct} % incluido`);
  await page.getByRole('button', { name: 'No lleva IVA' }).click();
  await aviso(page, 'IVA cambiado');
  await expect(precio).toContainText('sin IVA');
  await sinErrores(page);
});

test('Cal.com: una reserva firmada entra sola y dice de qué agenda vino', async ({ page }) => {
  test.skip(!CLIENTE.modulos.includes('calcom') || ENTORNO === 'pruebas', 'Sin el módulo «calcom», o hace falta la clave del servidor local.');
  const inicio = new Date(Math.ceil(Date.now() / 36e5) * 36e5 + 2 * 864e5).toISOString();
  const cuerpo = JSON.stringify({ triggerEvent: 'BOOKING_CREATED', createdAt: new Date().toISOString(), payload: { uid: id.replace(/\W/g, ''), eventTitle: 'Llamada', startTime: inicio,
    endTime: new Date(Date.parse(inicio) + 45 * 60e3).toISOString(), attendees: [{ name: `Cala ${id}`, email: `cala.${Date.now()}@crm-prueba.test`, timeZone: CLIENTE.zona_horaria }] } });
  const avisar = (clave: string) => page.request.post('/functions/v1/calcom', { data: cuerpo, headers: { 'content-type': 'application/json', 'x-cal-signature-256': createHmac('sha256', clave).update(cuerpo).digest('hex') } });
  expect((await avisar('otra')).status()).toBe(401);
  expect(await (await avisar('clave-local-de-calcom')).json()).toMatchObject({ resultado: expect.stringMatching(/^agendada/) });
  await entrar(page, 'dueno');
  await page.goto('/#/llamadas');
  await expect(page.locator('.fila-llamada', { hasText: `Cala ${id}` })).toContainText('por Cal.com');
  await page.goto('/#/ajustes/calendly');
  await expect(page.getByRole('heading', { name: 'Cal.com' })).toBeVisible();
  await sinErrores(page);
});

test('embudo de setting: lo real contra el estándar, y lo ideal para la cifra de cash que se escriba', async ({ page }) => {
  test.skip(!CLIENTE.modulos.includes('cierre_etapas'), 'Este CRM no usa el módulo «cierre_etapas».');
  // Se cambian solo los números que llegan a la pantalla: así el resultado se puede sacar a mano
  let fases: (number | null)[] = [200, 90, 81, 60, 40, 34, 12, 11];
  await page.route('**/rpc/fn_embudo', async (ruta) => {
    const r = await ruta.fetch();
    await ruta.fulfill({ response: r, json: { ...await r.json(), ...Object.fromEntries(FASES.map(([campo], i) => [campo, fases[i]])) } });
  });
  await entrar(page, 'dueno');
  const [real, ideal] = ['Embudo real', 'Embudo ideal'].map((name) => page.getByRole('list', { name }).getByRole('listitem'));
  const meta = page.locator('.setting-meta');
  const tasas = CLIENTE.tasas_setting;
  const dif = (n: number) => `${n < 0 ? '−' : '+'}${num(Math.abs(Math.round(n * 10) / 10))} pts`;

  for (const lista of [real, ideal]) await expect(lista.locator('.fase-nombre > span')).toHaveText(FASES.map(([, t], i) => `${i + 1} ${t}`));
  await expect(real.locator('.fase-nombre strong')).toHaveText(fases.map((n) => num(n)));
  // 90 de 200 es 45 %, y 12 de 34 es 35,3 %
  await expect(real.nth(1).locator('.fase-tasa')).toHaveText(`${pct(0.45)}Objetivo ${pct(tasas[0])} · ${dif(45 - tasas[0] * 100)}`);
  await expect(real.nth(6).locator('.fase-tasa')).toHaveText(`${pct(12 / 34)}Objetivo ${pct(tasas[5])} · ${dif(1200 / 34 - tasas[5] * 100)}`);
  // Las fases ya no se repiten arriba, en «El mes»
  await expect(page.locator('.barra-embudo', { hasText: 'Discovery' })).toHaveCount(0);

  await expect(ideal.first()).toContainText('—');
  await meta.getByLabel(/^Cash collected/).fill('10k');
  await meta.getByLabel(/^Ticket/).fill('1000');
  await meta.getByLabel(/^Show-up/).fill('80');
  await meta.getByLabel(/^Cierre/).fill('25');
  const esperado = embudoIdeal({ cash: 10000, ticket: 1000, show_up: 0.8, tasa_cierre: 0.25 }, tasas)!;
  await expect(ideal.locator('.fase-nombre strong')).toHaveText(esperado.fases.map((n) => num(n)));
  await expect(ideal.first()).toContainText(`Faltan ${num(esperado.fases[0] - 200)}`);
  await expect(page.locator('.setting-ideal .setting-final')).toHaveText(`Asistencias${num(40)}Cierres${num(10)}Cash${dinero(10000, true)}`);
  // La cifra manda: con el doble de cash hace falta el doble de cierres
  await meta.getByLabel(/^Cash collected/).fill(num(20000));
  await expect(page.locator('.setting-ideal .setting-final')).toContainText(`Cierres${num(20)}`);
  await meta.getByLabel(/^Cash collected/).fill('mucho');
  await expect(meta.getByText(/No entendí esa cifra/)).toBeVisible();
  await expect(ideal.first()).toContainText('—');
  await meta.getByLabel(/^Cash collected/).fill('10k');

  // Se acuerda de lo escrito, y con datos vacíos o mal contados no inventa un porcentaje
  fases = [10, 14, 7, null, null, null, null, null];
  await page.reload();
  await expect(meta.getByLabel(/^Cash collected/)).toHaveValue('10k');
  await expect(real.nth(1)).toContainText('Más gente que en Apertura: revisa el conteo');
  await expect(real.nth(3).locator('.fase-nombre strong')).toHaveText('SIN DATO');
  await expect(real.nth(3).locator('.fase-tasa')).not.toContainText('pts');
  await sinErrores(page);
});

test('embudo de setting: quien no ve la plata lo usa igual, y no se le muestra ni el cash ni el ticket', async ({ page }) => {
  const rol = ROLES.find((r) => !CLIENTE.roles[r].ve_plata);
  test.skip(!CLIENTE.modulos.includes('cierre_etapas') || !rol, 'Sin el módulo «cierre_etapas», o todos los roles ven la plata.');
  await entrar(page, rol!);
  await expect(page.getByLabel(/^Ticket/)).toHaveValue('');
  await expect(page.locator('.setting-real .setting-final')).not.toContainText('Cash');
  await expect(page.locator('.setting-ideal')).toContainText('el ticket');
  await sinErrores(page);
});
