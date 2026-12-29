// En el celular: la barra de abajo, la llamada que toca, las ventanas y las tablas se ven y se usan con el pulgar.
import { test, expect, type Page } from '@playwright/test';
import { aviso, CLIENTE, entrar, localEn, marca, ROLES } from './ayuda.ts';

/** Cuánto se sale la página del ancho del equipo. No sirve innerWidth: Chrome lo agranda cuando la página se desborda. */
const desborde = (page: Page) => page.evaluate((ancho) => document.documentElement.scrollWidth - ancho, page.viewportSize()!.width);
/** Lo que se toca o se escribe y mide menos de lo que un dedo acierta (44 px), o hace zoom en iPhone (letra de menos de 16 px). */
const chicos = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, input, select, textarea, .boton, .barra-abajo a, .lateral nav a')]
  .filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !['checkbox', 'radio', 'file'].includes((e as HTMLInputElement).type) && !e.matches('.saltar'))
  .filter((e) => e.getBoundingClientRect().height < 43.5 || (e.matches('input, select, textarea') && parseFloat(getComputedStyle(e).fontSize) < 16))
  .map((e) => `${e.tagName} «${(e.getAttribute('aria-label') || e.textContent || (e as HTMLInputElement).placeholder || '').slice(0, 30)}» ${Math.round(e.getBoundingClientRect().height)} px`));

for (const rol of ROLES) {
  test(`barra de abajo de «${CLIENTE.roles[rol].nombre}»: sus cuatro secciones y el resto en «Más»`, async ({ page }) => {
    await entrar(page, rol);
    const barra = page.getByRole('navigation', { name: 'Accesos rápidos' });
    await expect(barra.getByRole('link')).toHaveText(CLIENTE.roles[rol].ve_plata ? ['Hoy', 'Llamadas', 'Ventas', 'Caja'] : ['Hoy', 'Llamadas', 'Seguimientos', rol === 'closer' ? 'Auditor' : 'Cierre']);
    await expect(page.locator('.lateral')).not.toBeInViewport();
    await barra.getByRole('button', { name: 'Más' }).click();
    await expect(page.locator('.lateral')).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(page.locator('.lateral')).not.toBeInViewport();
    await barra.getByRole('button', { name: 'Más' }).click();
    await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Ajustes' }).click();
    await expect(page.getByRole('heading', { name: 'Ajustes', exact: true })).toBeVisible();
    await expect(page.locator('.lateral')).not.toBeInViewport();
  });
}

test('la llamada que toca se ve al entrar, sin bajar, y su resultado se carga con el botón siempre a la vista', async ({ page }) => {
  test.skip(localEn(20).slice(0, 10) !== localEn(0).slice(0, 10), 'Cerca de la medianoche del negocio la llamada caería mañana.');
  const nombre = `Celia ${marca()}`;
  await entrar(page, 'dueno');
  await page.goto('/#/llamadas');
  await page.getByRole('button', { name: '+ Agendar llamada' }).click();
  const modal = page.getByRole('dialog', { name: 'Agendar llamada' });
  await modal.getByLabel('Contacto').fill(nombre);
  await modal.getByRole('button', { name: `+ Crear contacto «${nombre}»` }).click();
  const nuevo = page.getByRole('dialog', { name: 'Nuevo contacto' });
  await nuevo.getByLabel('WhatsApp').fill(CLIENTE.telefono_ejemplo);
  await nuevo.getByRole('button', { name: 'Crear contacto' }).click();
  await modal.getByLabel(`Fecha y hora (hora de ${CLIENTE.hora_de})`).fill(localEn(20));
  await modal.getByRole('button', { name: 'Agendar', exact: true }).click();
  await aviso(page, 'Llamada agendada');

  await page.goto('/#/panel');
  const toca = page.locator('.dia .siguiente');
  await expect(toca).toContainText(/En \d+ min|En curso/);
  for (const b of await toca.getByRole('button').all()) { // ningún botón se sale de la tarjeta
    const [x, t] = [(await b.boundingBox())!, (await toca.locator('.llamada').boundingBox())!];
    expect(x.x + x.width).toBeLessThanOrEqual(t.x + t.width + 1);
  }
  const barra = (await page.locator('.barra-abajo').boundingBox())!;
  const caja = (await toca.locator('.nombre').boundingBox())!;
  expect(caja.y + caja.height).toBeLessThan(barra.y);

  await page.goto('/#/llamadas');
  const fila = page.locator('.fila-llamada', { hasText: nombre });
  await expect(fila.getByRole('button', { name: 'Reagendar' })).toBeHidden();
  await fila.getByRole('button', { name: `Más acciones para ${nombre}` }).click();
  await expect(fila.getByRole('button', { name: 'Reagendar' })).toBeVisible();
  await fila.getByRole('button', { name: 'Resultado' }).click();
  const resultado = page.getByRole('dialog', { name: `¿Cómo fue con ${nombre}?` });
  await resultado.getByRole('radio', { name: 'No califica' }).check();
  await expect(resultado.getByLabel('¿Por qué no califica?')).toBeVisible();
  expect(await chicos(page)).toEqual([]);
  await resultado.getByRole('radio', { name: 'Seguimiento' }).check();
  await expect(resultado.getByLabel('Link de la grabación (Fathom)')).toBeVisible();
  await expect(resultado.getByRole('button', { name: 'Guardar' })).toBeInViewport({ ratio: 1 });
  expect(await chicos(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(resultado).toHaveCount(0);
});

test('con varias llamadas ya pasadas, la próxima sigue a la vista y las anteriores se abren con un toque', async ({ page }) => {
  // Se cambia solo la respuesta que llega a la pantalla: cinco llamadas pasadas, dos sin resultado, y una por venir
  await page.route('**/rpc/fn_vence_hoy', async (ruta) => {
    const r = await ruta.fetch();
    const datos = await r.json();
    const llamada = (i: number, minutos: number, extra: object) => ({
      id: `00000000-0000-4000-8000-00000000000${i}`, contacto_id: '00000000-0000-4000-8000-000000000000', contacto_nombre: `Persona ${i}`, instagram: `persona.${i}`, telefono: null,
      inicio: new Date(Date.now() + minutos * 60e3).toISOString(), duracion_min: 20, estado: 'agendada', resultado: null, sena: null, tiene_venta: false,
      closer_id: null, closer_nombre: null, fuente: 'manual', grabacion_url: null, zona_lead: null, nota_agenda: null, reagendada_a: null, ...extra,
    });
    datos.llamadas_hoy = [1, 2, 3, 4, 5].map((i) => llamada(i, -300 + i * 40, i > 2 ? { estado: 'asistio', resultado: 'lo_piensa' } : {})).concat(llamada(6, 20, {}));
    await ruta.fulfill({ response: r, json: datos });
  });
  await entrar(page, 'dueno');
  await page.goto('/#/panel');
  const toca = page.locator('.dia .siguiente');
  await expect(toca).toContainText('Persona 6');
  const barra = (await page.locator('.barra-abajo').boundingBox())!;
  const caja = (await toca.locator('.nombre').boundingBox())!;
  expect(caja.y + caja.height).toBeLessThan(barra.y);
  await page.getByRole('button', { name: 'Ver 5 anteriores, faltan 2 resultados' }).click();
  await expect(page.locator('.dia .fila-llamada')).toHaveCount(6);
  const abierta = (await toca.locator('.nombre').boundingBox())!; // sin plegar, la barra la taparía: por eso se pliegan
  expect(abierta.y + abierta.height).toBeGreaterThan(barra.y);
  expect(await chicos(page)).toEqual([]);
  await page.getByRole('button', { name: 'Ocultar anteriores' }).click();
  await expect(page.locator('.dia .fila-llamada')).toHaveCount(1);
});

test('ninguna sección se sale de la pantalla y todo se acierta con el dedo', async ({ page }) => {
  await entrar(page, 'dueno');
  for (const [ruta, titulo] of [['panel', /^Hola/], ['llamadas', 'Llamadas'], ['llamadas/contactos', 'Llamadas'], ['seguimientos', 'Seguimientos post-call'], ['auditor', 'Auditor de llamadas'],
    ['cierre', 'Cierre del día'], ['ventas', 'Ventas'], ['ventas/nueva', 'Nueva venta'], ['caja', 'Caja'], ['ajustes/usuarios', 'Ajustes'], ['ajustes/comision', 'Ajustes'],
    ['ajustes/claude', 'Ajustes'], ['ajustes/scoring', 'Ajustes'], ['ajustes/historial', 'Ajustes'], ...(CLIENTE.marketing ? [['marketing', 'Marketing'] as const] : [])] as const) {
    await page.goto(`/#/${ruta}`);
    await page.reload({ waitUntil: 'networkidle' }); // dos pestañas de una sección comparten título: así no se mide la anterior
    await expect(page.getByRole('heading', { name: titulo, level: 1 })).toBeVisible();
    await expect(page.locator('.cargando')).toHaveCount(0);
    expect.soft(await desborde(page), ruta).toBeLessThanOrEqual(1);
    expect.soft(await chicos(page), ruta).toEqual([]);
  }
  await page.goto('/#/caja');
  await expect(page.locator('.kpi', { hasText: 'Cash cobrado' })).toBeVisible();
  await page.screenshot({ path: 'test-results/celular-caja.png', fullPage: true });
});

test('si los datos de «Hoy» no llegan, se dice y se puede reintentar: no se queda cargando', async ({ page }) => {
  await entrar(page, 'dueno');
  await page.goto('/#/ajustes');
  await expect(page.getByRole('heading', { name: 'Ajustes', exact: true })).toBeVisible();
  await page.route('**/rpc/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"sin conexión"}' }));
  await page.getByRole('navigation', { name: 'Accesos rápidos' }).getByRole('link', { name: 'Hoy' }).click();
  await expect(page.locator('.fallo').first()).toBeVisible();
  await expect(page.locator('.cargando')).toHaveCount(0);
  await page.unroute('**/rpc/**');
  await page.locator('.fallo').first().getByRole('button').click();
  await expect(page.locator('.resumen-dia')).toBeVisible();
});

test('Marketing entra en 375 px: sus tres períodos y sus ventanas', async ({ page }) => {
  test.skip(!CLIENTE.marketing, 'este cliente no usa Marketing');
  await page.setViewportSize({ width: 375, height: 760 });
  await entrar(page, 'dueno');
  await page.getByRole('navigation', { name: 'Accesos rápidos' }).getByRole('button', { name: 'Más' }).click();
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Marketing' }).click();
  const revisar = async (donde: string) => {
    await expect(page.getByRole('heading', { name: 'El recorrido completo' })).toBeVisible();
    await expect(page.locator('.cargando')).toHaveCount(0);
    expect.soft(await desborde(page), donde).toBeLessThanOrEqual(1);
    expect.soft(await chicos(page), donde).toEqual([]);
  };
  for (const periodo of ['Semana', 'Mes', 'Fechas']) {
    await page.getByRole('tab', { name: periodo }).click();
    await revisar(periodo);
  }
  await page.getByRole('button', { name: 'Cargar CSV' }).click();
  await expect(page.getByRole('dialog', { name: 'Cargar métricas (CSV)' })).toBeVisible();
  await revisar('ventana del CSV');
});

test('en un celular angosto, «Falta el resultado» no queda debajo del botón', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route('**/rpc/fn_vence_hoy', async (ruta) => {
    const r = await ruta.fetch();
    const datos = await r.json();
    datos.llamadas_hoy = [{
      id: '00000000-0000-4000-8000-000000000001', contacto_id: '00000000-0000-4000-8000-000000000000', contacto_nombre: 'Persona 1', instagram: 'persona.1', telefono: null,
      inicio: new Date(Date.now() - 60 * 60e3).toISOString(), duracion_min: 20, estado: 'agendada', resultado: null, sena: null, tiene_venta: false,
      closer_id: null, closer_nombre: null, fuente: 'manual', grabacion_url: null, zona_lead: null, nota_agenda: null, reagendada_a: null,
    }];
    await ruta.fulfill({ response: r, json: datos });
  });
  await entrar(page, 'dueno');
  const fila = page.locator('.dia .fila-llamada', { hasText: 'Persona 1' });
  const etiqueta = (await fila.getByText('Falta el resultado').boundingBox())!;
  const boton = (await fila.getByRole('button', { name: 'Resultado', exact: true }).boundingBox())!;
  expect(etiqueta.x + etiqueta.width).toBeLessThanOrEqual(boton.x);
});

test('el embudo de setting se abre con un toque y entra en 360 px, con cifras de seis dígitos', async ({ page }) => {
  test.skip(!CLIENTE.modulos.includes('cierre_etapas'), 'Este CRM no usa el módulo «cierre_etapas».');
  await page.setViewportSize({ width: 360, height: 740 });
  await entrar(page, 'dueno');
  await page.getByRole('button', { name: /^Embudo de setting/ }).click();
  const meta = page.locator('.setting-meta');
  for (const [campo, valor] of [[/^Cash collected/, '1.000.000'], [/^Ticket/, '1000'], [/^Show-up/, '80'], [/^Cierre/, '25']] as const) await meta.getByLabel(campo).fill(valor);
  await expect(page.locator('.setting-ideal .setting-final')).toContainText('Cierres1');
  expect(await desborde(page)).toBeLessThanOrEqual(1);
  expect(await chicos(page)).toEqual([]);
  const cortados = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.fase > span:not(.fase-barra), .setting-final > div')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  expect(cortados).toEqual([]);
});
