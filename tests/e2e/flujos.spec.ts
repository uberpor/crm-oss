// Flujos principales del CRM, de punta a punta (en el servidor local o en el entorno de pruebas).
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { aviso, CLIENTE, dinero, ENTORNO, entrar, localEn, marca, ROLES, sinErrores, urlConector, usuario } from './ayuda.ts';
import { horaLead } from '../../web/src/zona.ts';
import { fecha, hoyLocal } from '../../web/src/formato.ts';
import type { Pregunta } from '../../web/src/cierre.ts';
import { esFase } from '../../web/src/setting.ts';

test.describe.configure({ mode: 'serial' });

/** Qué pregunta el cierre del día de este CRM: lo que la propia web recibe de la base al abrir la página. */
async function preguntasDelCierre(page: Page, abrir: () => Promise<unknown>): Promise<Pregunta[]> {
  const [r] = await Promise.all([page.waitForResponse(/\/rpc\/fn_preguntas_cierre/), abrir()]);
  return r.json();
}
/** Los pasos de «Conseguir la llamada» que salen del cierre del día, como tienen que verse en el Panel. Las 8 fases de la OSS van aparte, en «Embudo de setting». */
const pasosDeAgendar = (qs: Pregunta[]) => ['Conversaciones nuevas', ...qs.filter((q) => q.en_embudo && !esFase(q.campo)).map((q) => q.etiqueta), ...qs.filter((q) => q.campo === 'calendarios_enviados').map((q) => q.etiqueta)];

const id = marca();
const cliente = `Rosa ${id}`;
let ventaUrl = '';
let contactoUrl = '';
let aplicacionUrl = '';
const HORA = `(hora de ${CLIENTE.hora_de})`;
const fijo = (n: number) => n.toFixed(CLIENTE.decimales);

async function agendar(page: Page, nombre: string, { minutos, reservoMinutos }: { minutos: number; reservoMinutos?: number }) {
  await page.goto('/#/llamadas');
  await page.getByRole('button', { name: '+ Agendar llamada' }).click();
  const modal = page.getByRole('dialog', { name: 'Agendar llamada' });
  await modal.getByLabel('Contacto').fill(nombre);
  await modal.getByRole('button', { name: `+ Crear contacto «${nombre}»` }).click();
  const nuevo = page.getByRole('dialog', { name: 'Nuevo contacto' });
  await nuevo.getByLabel('Instagram').fill(`@e2e.${Date.now().toString(36)}`);
  await nuevo.getByLabel('WhatsApp').fill(CLIENTE.telefono_ejemplo);
  await nuevo.getByLabel(CLIENTE.interes.etiqueta).fill(CLIENTE.interes.opciones[0]);
  await nuevo.getByRole('button', { name: 'Crear contacto' }).click();
  await aviso(page, 'Contacto creado');
  await expect(modal.getByText(nombre)).toBeVisible();
  await modal.getByLabel(`Fecha y hora ${HORA}`).fill(localEn(minutos));
  if (reservoMinutos !== undefined) await modal.getByLabel('Cuándo reservó (opcional)').fill(localEn(reservoMinutos));
  await modal.getByLabel('Nota para la llamada').fill('Viene de una historia');
  await modal.getByRole('button', { name: 'Agendar', exact: true }).click();
  await aviso(page, 'Llamada agendada');
}

test('se configura la comisión: 20 % de todo lo cobrado', async ({ page }) => {
  await entrar(page, 'dueno');
  await page.goto('/#/ajustes/comision');
  await page.getByLabel('Persona').selectOption({ index: 0 });
  await page.getByLabel('Sobre qué').selectOption('todo');
  await page.getByLabel('Porcentaje (%)').fill('20');
  await page.getByRole('button', { name: 'Guardar regla' }).click();
  await aviso(page, 'Comisión guardada');
  await expect(page.locator('.comision').first()).toContainText('20 %');
});

test('el dueño agenda, carga el resultado y registra la venta con seña y cuotas', async ({ page }) => {
  await entrar(page, 'dueno');
  await agendar(page, cliente, { minutos: -60, reservoMinutos: -24 * 60 });
  await page.getByRole('tab', { name: 'Sin resultado' }).click();
  const fila = page.locator('.fila-llamada', { hasText: cliente });
  await expect(fila.getByText('Falta el resultado')).toBeVisible();
  await fila.getByRole('button', { name: 'Resultado' }).click();
  const modal = page.getByRole('dialog', { name: `¿Cómo fue con ${cliente}?` });
  // Nada viene marcado: un resultado no se guarda sin querer
  await expect(modal.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(modal.getByRole('button', { name: 'Elige qué pasó' })).toBeDisabled();
  await modal.getByRole('radio', { name: 'Compró', exact: true }).check();
  await modal.getByLabel(`Seña (${CLIENTE.simbolo}), si dejó`).fill('200');
  await modal.getByLabel('Link de la grabación (Fathom)').fill('https://fathom.video/share/e2e-prueba');
  await modal.getByRole('button', { name: 'Guardar y registrar la venta' }).click();
  await aviso(page, 'Resultado guardado');

  // Nueva venta, con el contacto y la seña ya puestos
  await expect(page.getByRole('heading', { name: 'Nueva venta' })).toBeVisible();
  await expect(page.locator('.elegido')).toContainText(cliente);
  await page.getByLabel('Servicio').fill(CLIENTE.servicios[0]);
  await page.getByLabel(`Precio pactado (${CLIENTE.simbolo})`).fill('1200');
  await page.getByLabel('Cantidad de cuotas').fill('3');
  await expect(page.getByLabel(`Seña (${CLIENTE.simbolo})`)).toHaveValue('200');
  await expect(page.getByLabel('Monto cuota 1')).toHaveValue(fijo(200));
  await expect(page.getByLabel('Monto cuota 2')).toHaveValue(fijo(500));
  await expect(page.getByLabel('Monto cuota 3')).toHaveValue(fijo(500));
  await expect(page.locator('.suma.ok')).toBeVisible();
  // Si las cuotas no cuadran, no deja registrar
  await page.getByLabel('Monto cuota 3').fill('400');
  await expect(page.locator('.suma.mal')).toContainText('faltan');
  await expect(page.getByRole('button', { name: /Registrar venta de/ })).toBeDisabled();
  await page.getByLabel('Monto cuota 3').fill('500');
  // El setter cobra por lo que genera: sin elegirlo no deja registrar
  if (CLIENTE.roles.setter) {
    await expect(page.getByRole('button', { name: /Registrar venta de/ })).toBeDisabled();
    await page.getByLabel('¿Qué setter la generó?').selectOption({ index: 1 });
  }
  await page.getByRole('button', { name: /Registrar venta de/ }).click();
  await aviso(page, 'Venta registrada');

  // Detalle de la venta
  await expect(page.getByRole('heading', { name: new RegExp(cliente) })).toBeVisible();
  ventaUrl = page.url();
  if (CLIENTE.roles.setter) await expect(page.locator('.encabezado').getByText(/^Setter: /)).toBeVisible();
  await expect(page.locator('.kpi', { hasText: 'Cobrado' })).toContainText(dinero(200));
  await expect(page.locator('.kpi', { hasText: 'Pendiente' })).toContainText(dinero(1000));
  await expect(page.locator('.aviso-fijo')).toContainText('comprobante');

  // Foto del comprobante de la seña
  await page.getByRole('button', { name: 'Subir comprobante' }).first().click();
  const sub = page.getByRole('dialog', { name: /Subir comprobante/ });
  await sub.getByLabel('Archivo').setInputFiles('tests/e2e/archivos/comprobante.png');
  await sub.getByRole('button', { name: 'Subir', exact: true }).click();
  await aviso(page, 'Comprobante subido');
  await expect(page.getByRole('button', { name: 'Ver 1' })).toBeVisible();

  // Pago de la cuota 2 (por transferencia, con su número de operación)
  await page.getByRole('button', { name: 'Registrar pago' }).first().click();
  const pago = page.getByRole('dialog', { name: /Registrar pago/ });
  await pago.getByLabel('N.º de operación').fill('BCP-E2E-1');
  await pago.getByLabel('Foto del comprobante').setInputFiles('tests/e2e/archivos/comprobante.png');
  await pago.getByRole('button', { name: `Registrar ${dinero(500)}` }).click();
  await aviso(page, 'Pago registrado');
  await expect(page.locator('.kpi', { hasText: 'Cobrado' })).toContainText(dinero(700));
  await expect(page.locator('.kpi', { hasText: 'Pendiente' })).toContainText(dinero(500));
  await sinErrores(page);

  // El contacto quedó como cliente, con sus fechas de cada etapa
  await page.getByRole('link', { name: 'Ver contacto' }).click();
  await expect(page.locator('.encabezado .etiqueta')).toHaveText(CLIENTE.etapas.cliente);
  contactoUrl = page.url();
  for (const hito of ['Llegó', 'Agendó', 'Tuvo llamada', 'Cliente']) {
    await expect(page.locator('.hitos > div.hecho', { hasText: hito })).toBeVisible();
  }
  await expect(page.getByRole('link', { name: '▶ Fathom' })).toBeVisible();
});

test('la caja muestra lo cobrado y la comisión del 20 %; el reembolso la descuenta', async ({ page }) => {
  await entrar(page, 'dueno');
  await page.goto('/#/caja');
  const cobradas = page.locator('tr', { hasText: cliente });
  await expect(cobradas).toHaveCount(2);
  const comision = page.locator('.comision').first();
  await expect(comision).toContainText('20 % de lo cobrado');
  const antes = await comision.locator('strong').innerText();

  await page.goto(ventaUrl);
  await page.getByRole('button', { name: 'Reembolso' }).click();
  const modal = page.getByRole('dialog', { name: 'Registrar reembolso' });
  await expect(modal).toContainText(`hasta ${dinero(700)}`);
  await modal.getByLabel(`Monto devuelto (${CLIENTE.simbolo})`).fill('100');
  await modal.getByLabel('Motivo').fill(`Descuento por demora ${id}`);
  await modal.getByRole('button', { name: /Registrar reembolso de/ }).click();
  await aviso(page, 'Reembolso registrado');
  await expect(page.locator('.kpi', { hasText: 'Cobrado' })).toContainText(`${dinero(100)} devuelto`);

  await page.goto('/#/caja');
  const despues = await page.locator('.comision').first().locator('strong').innerText();
  // «1.234,50» o «1,234.50» → número, según el formato del cliente
  const decimal = new Intl.NumberFormat(CLIENTE.idioma).format(1.1).replace(/\d/g, '');
  const n = (t: string) => Number(t.replace(CLIENTE.simbolo, '').split(decimal).map((x) => x.replace(/\D/g, '')).join('.'));
  // 20 % de 100 (sin el IVA, si este CRM lo descuenta); hasta un centavo de más o de menos por el redondeo de cada total
  expect(Math.abs(n(antes) - n(despues) - 20 / (1 + (CLIENTE.iva_pct ?? 0) / 100))).toBeLessThan(0.011);
  await expect(page.locator('.comision').first()).toContainText('reembolsado');
  await page.getByRole('tab', { name: 'Reembolsos' }).click();
  await expect(page.locator('tr', { hasText: `Descuento por demora ${id}` })).toBeVisible();
  await sinErrores(page);
});

test('no-show, reagendar y cancelar una venta', async ({ page }) => {
  await entrar(page, 'dueno');
  const nombre = `Luis ${id}`;
  // Hace media hora, pero siempre hoy: apenas pasada la medianoche del negocio sería de ayer, y abajo se la busca en «Hoy y próximas»
  const [h, m] = localEn(0).slice(11).split(':').map(Number);
  await agendar(page, nombre, { minutos: -Math.min(30, h * 60 + m), reservoMinutos: -120 });
  await page.getByRole('tab', { name: 'Sin resultado' }).click();
  const fila = page.locator('.fila-llamada', { hasText: nombre });
  await fila.getByRole('button', { name: 'Resultado' }).click();
  const modal = page.getByRole('dialog', { name: `¿Cómo fue con ${nombre}?` });
  await modal.getByRole('radio', { name: 'No se presentó', exact: true }).check();
  await modal.getByRole('button', { name: 'Guardar' }).click();
  await aviso(page, 'Resultado guardado');

  await page.getByRole('tab', { name: 'Pasadas' }).click();
  const pasada = page.locator('.fila-llamada', { hasText: nombre });
  await expect(pasada.getByText('No-show')).toBeVisible();
  await pasada.getByRole('button', { name: 'Reagendar' }).click();
  const re = page.getByRole('dialog', { name: `Reagendar a ${nombre}` });
  const nuevaHora = localEn(2 * 24 * 60);
  await re.getByLabel(`Nueva fecha y hora ${HORA}`).fill(nuevaHora);
  await re.getByRole('button', { name: 'Reagendar' }).click();
  await aviso(page, 'Llamada reagendada');
  // Al entrar a Llamadas desde otra sección se ve sin buscarla, aunque sea para dentro de dos días (para confirmarla apenas agendan)
  await page.getByRole('link', { name: 'Hoy', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Hola, / })).toBeVisible();
  await page.getByRole('link', { name: 'Llamadas', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Hoy y próximas' })).toHaveAttribute('aria-selected', 'true');
  const agendada = page.locator('.fila-llamada', { hasText: nombre }).filter({ hasNotText: 'No-show' });
  await expect(agendada).toHaveCount(1);
  // La de hoy (no-show) también sigue a la vista
  await expect(page.locator('.fila-llamada', { hasText: nombre }).filter({ has: page.getByText('No-show', { exact: true }) })).toHaveCount(1);

  // El navegador está en Tokio: igual se ve la hora que se escribió
  await expect(agendada.locator('.cuando')).toContainText(nuevaHora.slice(11));

  // Venta en pago único que se cancela
  await agendada.getByRole('link', { name: nombre }).click();
  await page.getByRole('button', { name: 'Registrar venta' }).click();
  await page.getByLabel('Servicio').fill(CLIENTE.servicios[CLIENTE.servicios.length - 1]);
  await page.getByLabel(`Precio pactado (${CLIENTE.simbolo})`).fill('900');
  if (CLIENTE.roles.setter) await page.getByLabel('¿Qué setter la generó?').selectOption('ninguno');
  await page.getByRole('button', { name: /Registrar venta de/ }).click();
  await aviso(page, 'Venta registrada');
  await page.getByRole('button', { name: 'Cancelar venta' }).click();
  const can = page.getByRole('dialog', { name: 'Cancelar venta' });
  await can.getByLabel('Motivo').fill(`Se arrepintió ${id}`);
  await can.getByRole('button', { name: 'Cancelar venta' }).click();
  await aviso(page, 'Venta cancelada');
  await expect(page.locator('.fallo')).toContainText(`Se arrepintió ${id}`);
  await expect(page.getByRole('button', { name: 'Registrar pago' })).toHaveCount(0);
});

test('cierre del día (EOD): se guarda y se corrige sin duplicar', async ({ page }) => {
  await entrar(page, 'dueno');
  const preguntas = await preguntasDelCierre(page, () => page.goto('/#/cierre'));
  // Un número distinto en cada una (y nunca más agendas que calendarios), para ver que cada dato cae en su columna
  const valor = (q: Pregunta, i: number) => (q.tipo === 'texto' ? `${q.corta} ${id}` : q.campo === 'agendas_logradas' ? '2' : String(18 - i));
  const [primera] = preguntas;
  for (const [i, q] of preguntas.entries()) if (q !== primera) await page.getByLabel(q.etiqueta).fill(valor(q, i));
  await page.getByLabel(primera.etiqueta).fill('');
  await page.getByRole('button', { name: /Guardar EOD|Actualizar EOD/ }).click();
  await expect(page.getByText(`Falta «${primera.etiqueta}»`)).toBeVisible(); // vacío no pasa por cero
  await page.getByLabel(primera.etiqueta).fill(valor(primera, 0));
  await page.getByRole('button', { name: /Guardar EOD|Actualizar EOD/ }).click();
  await aviso(page, 'EOD guardado');
  const numeros = preguntas.filter((q) => q.tipo === 'numero');
  const ultima = numeros.at(-1)!;
  await page.getByLabel(ultima.etiqueta).fill('3');
  await page.getByRole('button', { name: 'Actualizar EOD' }).click();
  await aviso(page, 'EOD guardado');
  const yo = await page.locator('.yo strong').innerText();
  const filas = page.locator('tbody tr', { hasText: yo }).filter({ hasText: fecha(hoyLocal(), true) });
  await expect(filas).toHaveCount(1);
  for (const [i, q] of numeros.entries()) await expect(filas.locator('td').nth(2 + i)).toHaveText(q === ultima ? '3' : valor(q, preguntas.indexOf(q)));
  for (const q of preguntas.filter((x) => x.tipo === 'texto')) await expect(filas).toContainText(valor(q, 0));
  await page.goto('/#/panel');
  for (const paso of pasosDeAgendar(preguntas)) await expect(page.locator('.barra-embudo', { hasText: paso })).not.toContainText('SIN DATO');
  if (preguntas.some((q) => esFase(q.campo))) await expect(page.getByRole('list', { name: 'Embudo real' })).not.toContainText('SIN DATO');
});

for (const rol of ROLES) {
  const p = CLIENTE.roles[rol];
  test(`rol «${p.nombre}»: ve y puede exactamente lo que dice cliente.json`, async ({ page }) => {
    await entrar(page, rol);
    const menu = page.locator('.lateral nav');
    for (const seccion of ['Ventas', 'Caja']) await expect(menu.getByRole('link', { name: seccion })).toHaveCount(p.ve_plata ? 1 : 0);

    await page.goto('/#/llamadas');
    await expect(page.getByRole('heading', { name: 'Llamadas', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: '+ Agendar llamada' })).toHaveCount(p.opera ? 1 : 0);

    await page.goto(contactoUrl);
    await expect(page.getByRole('heading', { name: cliente })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Historial' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Registrar venta' })).toHaveCount(p.cobra ? 1 : 0);
    if (p.ve_plata) await expect(page.getByText(dinero(1200)).first()).toBeVisible();
    else await expect(page.locator('body')).not.toContainText(dinero(1200));

    await page.goto(ventaUrl);
    if (p.ve_plata) {
      await expect(page.locator('.kpi', { hasText: 'Cobrado' })).toContainText(dinero(700));
      await expect(page.getByRole('button', { name: 'Registrar pago' })).toHaveCount(p.cobra ? 1 : 0);
      await expect(page.getByRole('button', { name: 'Reembolso' })).toHaveCount(p.cobra ? 1 : 0);
    } else {
      await expect(page.getByText('Tu rol no ve esta sección.')).toBeVisible();
      await page.goto('/#/caja');
      await expect(page.getByText('Tu rol no ve esta sección.')).toBeVisible();
      await page.goto('/#/panel');
      await expect(page.locator('.barra-embudo', { hasText: 'Cierres' })).toBeVisible();
      await expect(page.locator('body')).not.toContainText('Por cobrar');
    }
    // Las métricas son de todo el equipo; el cierre del día lo carga quien agenda, y el closer solo lo consulta
    const preguntas = await preguntasDelCierre(page, async () => { await page.goto('/#/cierre'); });
    await page.goto('/#/panel');
    await expect(page.locator('.barra-embudo .barra-titulo')).toHaveText([...pasosDeAgendar(preguntas), 'Agendas', 'Asistieron', 'Cierres']);
    await expect(page.getByText('Tu parte')).toHaveCount(['closer', 'setter'].includes(rol) ? 1 : 0);
    await page.goto('/#/cierre');
    await expect(page.locator('.kpi', { hasText: 'Agendas nuevas' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Guardar EOD|Actualizar EOD/ })).toHaveCount(p.opera && rol !== 'closer' ? 1 : 0);

    await page.goto('/#/ajustes/usuarios');
    await expect(page.getByRole('heading', { name: 'Usuarios y roles' })).toBeVisible();
    await expect(page.getByRole('button', { name: '+ Invitar persona' })).toHaveCount(p.administra ? 1 : 0);
    await expect(page.getByRole('tab', { name: 'Historial' })).toHaveCount(p.ve_plata ? 1 : 0);
    await sinErrores(page);
  });
}

test('conector de Claude Code: la clave se ve una vez, funciona y se revoca', async ({ page, request, baseURL }) => {
  await entrar(page, 'dueno');
  await page.goto('/#/ajustes/claude');
  await page.getByLabel('Nombre de la clave').fill(`E2E ${id}`);
  await page.getByRole('button', { name: 'Crear clave' }).click();
  const clave = (await page.locator('.clave-grande').innerText()).trim();
  expect(clave).toMatch(/^crm[a-z0-9]+_[0-9a-f]{64}$/);
  await page.getByRole('button', { name: 'Ya la guardé' }).click();
  await expect(page.locator('.clave-grande')).toHaveCount(0);

  const url = urlConector(baseURL!);
  const llamar = (body: unknown) => request.post(url, { headers: { authorization: `Bearer ${clave}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, data: body });
  const ini = await llamar({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } } });
  expect(ini.status()).toBe(200);
  expect((await ini.json()).result.serverInfo.name).toBe(CLIENTE.servidor);
  const yo = await llamar({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'crm_quien_soy', arguments: {} } });
  const datos = JSON.parse((await yo.json()).result.content[0].text);
  expect(datos.rol).toBe('dueno');
  expect(datos.zona_horaria).toBe(CLIENTE.zona_horaria);
  const plata = await llamar({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'crm_consultar', arguments: { funcion: 'fn_plata' } } });
  expect(JSON.parse((await plata.json()).result.content[0].text).cash_cobrado).toBeDefined();
  const directo = await llamar({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'crm_actualizar', arguments: { tabla: 'ventas', id: '00000000-0000-4000-8000-000000000000', cambios: { estado: 'pagada' } } } });
  expect((await directo.json()).result.isError).toBe(true);

  await page.reload();
  const fila = page.locator('tr', { hasText: `E2E ${id}` });
  await expect(fila.getByText('Activa')).toBeVisible();
  await expect(fila).not.toContainText('Nunca');
  await fila.getByRole('button', { name: 'Revocar' }).click();
  await aviso(page, 'Clave revocada');
  const despues = await llamar({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} });
  expect(despues.status()).toBe(401);
});

test('invitar a una persona: el enlace sirve una vez, crea su contraseña y entra; luego se desactiva', async ({ page, browser }) => {
  await entrar(page, 'dueno');
  await page.goto('/#/ajustes/usuarios');
  const email = `invitada.${Date.now().toString(36)}@crm-prueba.test`;
  await page.getByRole('button', { name: '+ Invitar persona' }).click();
  const modal = page.getByRole('dialog', { name: 'Invitar persona' });
  await modal.getByLabel('Nombre').fill(`Invitada ${id}`);
  await modal.getByLabel('Correo (con el que va a entrar)').fill(email);
  await modal.getByLabel('Rol').selectOption(ROLES[ROLES.length - 1]);
  await modal.getByRole('button', { name: 'Crear invitación' }).click();
  await aviso(page, 'Invitación creada');
  const enlace = (await page.locator('.clave-grande').innerText()).trim();
  expect(enlace).toMatch(/^http:\/\/localhost:\d+\/#\/acceso\?token_hash=.+&tipo=invite$/);
  await page.getByRole('button', { name: 'Listo' }).click();

  const filaInvitada = page.locator('tr', { hasText: email });
  await expect(filaInvitada).toContainText('Todavía no abre el enlace');

  const otra = await browser.newContext();
  const p2 = await otra.newPage();
  await p2.goto(enlace);
  await expect(p2.getByRole('heading', { name: 'Bienvenido al CRM' })).toBeVisible();
  // Abrir el enlace no es haber entrado: Ajustes lo dice así hasta que crea su contraseña
  await page.reload();
  await expect(filaInvitada).toContainText('Abrió el enlace, falta su contraseña');
  // Como pasó en un iPhone: el navegador pierde la sesión guardada antes de crear la contraseña.
  await p2.evaluate(() => localStorage.clear());
  const clave = `Prueba-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  await p2.getByLabel('Contraseña nueva').fill(clave);
  await p2.getByLabel('Repítela').fill(clave);
  await p2.getByRole('button', { name: 'Guardar y entrar' }).click();
  await expect(p2.getByRole('heading', { name: /^Hola, Invitada/ })).toBeVisible();
  // El mismo enlace no sirve dos veces
  const p3 = await (await browser.newContext()).newPage();
  await p3.goto(enlace);
  await expect(p3.getByText(/venció o ya se usó|no es válido|expired/i)).toBeVisible();

  await page.reload();
  await expect(filaInvitada).toContainText('Entró');
  const fila = filaInvitada;
  await fila.getByRole('button', { name: 'Desactivar' }).click();
  await aviso(page, 'Usuario desactivado');
  await p2.reload();
  await expect(p2.getByText(/no tiene acceso a este CRM o está desactivado/)).toBeVisible();
  await otra.close();
});

test('validaciones que se ven en pantalla: fecha futura, duplicado y contraseña equivocada', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Correo').fill(usuario('dueno').email);
  await page.getByLabel('Contraseña').fill('una-clave-incorrecta');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByText('Correo o contraseña incorrectos.')).toBeVisible();

  await entrar(page, 'dueno');
  await page.goto('/#/llamadas/contactos');
  await page.getByRole('button', { name: '+ Contacto' }).click();
  const modal = page.getByRole('dialog', { name: 'Nuevo contacto' });
  const correo = `dup.${Date.now()}@mail.com`;
  await modal.getByLabel('Nombre').fill(`Duplicado ${id}`);
  await modal.getByLabel('Correo').fill(correo);
  await modal.getByRole('button', { name: 'Crear contacto' }).click();
  await aviso(page, 'Contacto creado');
  await expect(page.getByLabel('Correo')).toHaveValue(correo); // la ficha guardó el correo en minúsculas
  await page.goto('/#/llamadas/contactos');
  await page.getByRole('button', { name: '+ Contacto' }).click();
  await modal.getByLabel('Nombre').fill('Otro');
  await modal.getByLabel('Correo').fill(correo.toUpperCase());
  await modal.getByRole('button', { name: 'Crear contacto' }).click();
  await expect(page.locator('.aviso-error')).toContainText(`Ya existe un contacto con ese Instagram o correo: Duplicado ${id}`);
});

test('volver a la pestaña renueva la sesión sin tapar la pantalla con «Cargando…»', async ({ page }) => {
  await entrar(page, 'dueno');
  await page.goto('/#/caja');
  await expect(page.getByRole('heading', { name: 'Caja' })).toBeVisible();
  // Vigía: anota si en algún momento aparece la pantalla de carga de acceso
  await page.evaluate(() => {
    (window as unknown as { vioCarga: boolean }).vioCarga = false;
    new MutationObserver(() => {
      if (document.querySelector('.acceso')) (window as unknown as { vioCarga: boolean }).vioCarga = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const cambiarVisibilidad = (estado: 'hidden' | 'visible') => page.evaluate((e) => {
    Object.defineProperty(document, 'visibilityState', { value: e, configurable: true });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  }, estado);
  // Se va a otra pestaña y vuelve: Supabase relee la sesión y vuelve a avisar SIGNED_IN
  await cambiarVisibilidad('hidden');
  await page.waitForTimeout(300);
  await cambiarVisibilidad('visible');
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => (window as unknown as { vioCarga: boolean }).vioCarga)).toBe(false);
  await expect(page.getByRole('heading', { name: 'Caja' })).toBeVisible();
});

test('el resultado pide solo lo que corresponde, y quien no califica no queda como que asistió', async ({ page }) => {
  await entrar(page, 'dueno');
  const nombre = `Vera ${id}`;
  await agendar(page, nombre, { minutos: -50, reservoMinutos: -150 });
  await page.getByRole('tab', { name: 'Sin resultado' }).click();
  await page.locator('.fila-llamada', { hasText: nombre }).getByRole('button', { name: 'Resultado' }).click();
  const modal = page.getByRole('dialog', { name: `¿Cómo fue con ${nombre}?` });
  const fathom = modal.getByLabel('Link de la grabación (Fathom)');
  const nota = modal.getByLabel('Nota (opcional)');
  for (const r of ['Compró', 'Seguimiento', 'No compró']) {
    await modal.getByRole('radio', { name: r, exact: true }).check();
    await expect(fathom).toBeVisible();
    await expect(nota).toBeVisible();
  }
  for (const r of ['No se presentó', 'Canceló']) {
    await modal.getByRole('radio', { name: r, exact: true }).check();
    await expect(fathom).toHaveCount(0);
    await expect(nota).toBeVisible();
  }
  await modal.getByRole('radio', { name: 'No califica', exact: true }).check();
  await expect(fathom).toHaveCount(0);
  await expect(modal.getByText('¿Calificaba?')).toHaveCount(0);
  await modal.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Escribe por qué no califica.')).toBeVisible();
  await modal.getByLabel('¿Por qué no califica?').fill('No tiene la edad mínima');
  await modal.getByRole('button', { name: 'Guardar' }).click();
  await aviso(page, 'Resultado guardado');
  await page.getByRole('tab', { name: 'Pasadas' }).click();
  const fila = page.locator('.fila-llamada', { hasText: nombre });
  await expect(fila.locator('.estado')).toContainText('No califica');
  await expect(fila.locator('.estado')).not.toContainText('Asistió');
  // Al corregirla se ve lo que se guardó
  await fila.getByRole('button', { name: 'Corregir' }).click();
  await expect(modal.getByRole('radio', { name: 'No califica', exact: true })).toBeChecked();
  await expect(modal.getByLabel('¿Por qué no califica?')).toHaveValue('No tiene la edad mínima');
});

test('seguimiento post-call: la llamada sin compra aparece y se empieza, con o sin objeción cargada', async ({ page }) => {
  await entrar(page, 'dueno');
  const conObjecion = `Tomás ${id}`;
  const sinObjecion = `Úrsula ${id}`;
  for (const [nombre, objecion] of [[conObjecion, 'Lo tiene que hablar con su pareja'], [sinObjecion, '']] as const) {
    await agendar(page, nombre, { minutos: -40, reservoMinutos: -150 });
    await page.getByRole('tab', { name: 'Sin resultado' }).click();
    await page.locator('.fila-llamada', { hasText: nombre }).getByRole('button', { name: 'Resultado' }).click();
    const modal = page.getByRole('dialog', { name: `¿Cómo fue con ${nombre}?` });
    await modal.getByRole('radio', { name: 'Seguimiento', exact: true }).check();
    if (objecion) {
      await modal.getByRole('button', { name: 'Otra', exact: true }).click();
      await modal.getByLabel('Con sus palabras').fill(objecion);
    }
    await modal.getByRole('button', { name: 'Guardar' }).click();
    await aviso(page, 'Resultado guardado');
  }

  await page.goto('/#/seguimientos');
  await expect(page.getByRole('heading', { name: 'Seguimientos post-call' })).toBeVisible();
  const fila = (nombre: string) => page.locator('.lista-hoy .item', { hasText: nombre });

  // Con la objeción cargada en la llamada, empieza directo
  await expect(fila(conObjecion)).toContainText('objeción: Lo tiene que hablar con su pareja');
  await fila(conObjecion).getByRole('button', { name: 'Empezar seguimiento' }).click();
  await aviso(page, 'Seguimiento iniciado');
  await expect(fila(conObjecion)).toHaveCount(0);

  // Sin objeción, la pide antes de empezar
  await expect(fila(sinObjecion)).toContainText('falta la objeción');
  await fila(sinObjecion).getByRole('button', { name: 'Empezar seguimiento' }).click();
  const pedir = page.getByRole('dialog', { name: `Seguimiento de ${sinObjecion}` });
  await pedir.getByLabel('Objeción real').fill('Quiere esperar a cobrar el sueldo');
  await pedir.getByRole('button', { name: 'Empezar seguimiento' }).click();
  await aviso(page, 'Seguimiento iniciado');
  await expect(fila(sinObjecion)).toHaveCount(0);
  await sinErrores(page);

  // Los dos empiezan mañana: hoy no queda nada y el panel no muestra el bloque
  await page.goto('/#/panel');
  await expect(page.getByRole('heading', { name: 'Seguimientos post-call' })).toHaveCount(0);
});

test('aplicación y atribución: se pegan las respuestas, sale el nivel y el mensaje de triage; el origen se ve en el panel', async ({ page }) => {
  const conScoring = Boolean(JSON.parse(readFileSync(new URL('../../cliente.json', import.meta.url), 'utf8')).scoring?.preguntas?.length);
  const nombre = `Lía ${id}`;
  await entrar(page, 'dueno');
  await page.goto('/#/llamadas/contactos');
  await page.getByRole('button', { name: '+ Contacto' }).click();
  const nuevo = page.getByRole('dialog', { name: 'Nuevo contacto' });
  await nuevo.getByLabel('Nombre').fill(nombre);
  await nuevo.getByLabel('WhatsApp').fill(CLIENTE.telefono_ejemplo);
  await nuevo.getByRole('button', { name: 'Crear contacto' }).click();
  await aviso(page, 'Contacto creado');
  await expect(page.getByRole('heading', { name: nombre })).toBeVisible();

  // Respuestas que puntúan alto con las reglas del demo y con las del ejemplo de Colombia
  await page.getByRole('button', { name: 'Pegar respuestas' }).click();
  await page.getByLabel('Respuestas (una por línea: «Pregunta: respuesta»)').fill([
    '¿A qué te dedicas? ¿Cuál es tu situación de trabajo?: Soy empresaria, tengo mi propio negocio',
    '¿Cuánto puedes invertir?: 5.000.000',
    '¿Cuándo quieres empezar?: Lo antes posible',
    'Del 1 al 10, ¿qué tan comprometida estás?: 10',
    `¿Qué pasa si no haces nada?: ${'Si sigo igual voy a perder clientes y el negocio se va a estancar todo el año que viene. '.repeat(3)}`,
    '¿Cuál es tu Instagram?: @lia.e2e',
  ].join('\n'));
  await page.getByRole('button', { name: 'Guardar y calcular el nivel' }).click();
  await aviso(page, 'Aplicación guardada');
  const etiquetaNivel = page.getByText(/A · Fuego|B · Caliente|C · Tibio|Frío/).first();
  if (conScoring) await expect(etiquetaNivel).toBeVisible();
  else await expect(page.getByText('Nivel SIN DATO').first()).toBeVisible();
  const nivel = conScoring ? ((await etiquetaNivel.textContent())!.match(/([ABC]) ·/)?.[1] ?? 'frio') : '';
  const triage = page.locator('.mensaje-triage');
  await expect(triage).toContainText(CLIENTE.triage.mensaje.includes('{nombre}') ? 'Lía' : '•');
  await expect(triage).toContainText('5.000.000');
  await expect(triage).not.toContainText('@lia.e2e');
  await expect(page.getByRole('link', { name: 'Abrir en WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\d+\?text=/);
  aplicacionUrl = page.url();

  // Atribución a mano
  await page.getByLabel('Origen').selectOption({ label: 'Pagado (anuncio)' });
  await page.getByLabel('Anuncio (utm_content)').fill(`AD9 ${id}`);
  await page.getByRole('button', { name: 'Guardar atribución' }).click();
  await aviso(page, 'Atribución guardada');
  await expect(page.getByText(`Pagado (anuncio), AD9 ${id}`)).toBeVisible();

  // Lista filtrada por origen y nivel
  await page.goto('/#/llamadas/contactos');
  await page.getByLabel('Filtrar por origen').selectOption('pagado');
  if (conScoring) await page.getByLabel('Filtrar por nivel').selectOption(nivel);
  await expect(page.getByRole('link', { name: nombre })).toBeVisible();
  await page.getByLabel('Filtrar por origen').selectOption('organico');
  await expect(page.getByRole('link', { name: nombre })).toHaveCount(0);

  // Panel: de dónde vienen
  await page.goto('/#/panel');
  const seccion = page.locator('section', { has: page.getByRole('heading', { name: /^De dónde vienen/ }) });
  await expect(seccion.getByText('Pagado (anuncio)', { exact: true })).toBeVisible();
  await seccion.getByRole('button', { name: /Ver por campaña y anuncio/ }).click();
  await expect(seccion.getByText(`AD9 ${id}`)).toBeVisible();

  await page.goto('/#/ajustes/scoring');
  await expect(page.getByRole('heading', { name: 'Cómo se puntúa la aplicación' })).toBeVisible();
  await sinErrores(page);
});

test('el triage es del setter; la confirmación de la llamada, de quien diga cliente.json', async ({ page: dueno, browser }) => {
  test.skip(!CLIENTE.roles.closer, 'Este cliente no tiene closer.');
  const nombre = `Bruno ${id}`;
  await entrar(dueno, 'dueno');
  await agendar(dueno, nombre, { minutos: 60 * 24 * 2 });
  const haySetter = Boolean(CLIENTE.roles.setter);
  const confirma = CLIENTE.confirmacion.a_cargo === 'setter' && haySetter ? 'setter' : 'closer';

  // Cada rol en su propia ventana: la sesión del dueño sigue abierta en la primera
  for (const rol of haySetter ? ['closer', 'setter'] : ['closer']) {
    const page = await (await browser.newContext({ baseURL: test.info().project.use.baseURL })).newPage();
    await entrar(page, rol);
    await page.goto(aplicacionUrl);
    await expect(page.getByRole('heading', { name: 'Historial' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mensaje de triage' })).toHaveCount(rol === 'setter' || !haySetter ? 1 : 0);
    if (rol === 'closer' && haySetter) await expect(page.getByText('El triage por Instagram lo hace el setter.')).toBeVisible();
    await page.goto('/#/llamadas');
    await page.getByRole('tab', { name: 'Hoy y próximas' }).click();
    const fila = page.locator('.fila-llamada', { hasText: nombre });
    await expect(fila).toBeVisible();
    await expect(fila.getByRole('button', { name: 'Confirmar llamada' })).toHaveCount(rol === confirma ? 1 : 0);
    if (rol === confirma) {
      await fila.getByRole('button', { name: 'Confirmar llamada' }).click();
      const conf = fila.locator('.confirmacion-llamada');
      // Los pasos salen de cliente.json: están todos, en orden, y con las llaves cambiadas
      await expect(conf.locator('.pasos-confirmar > li')).toHaveCount(CLIENTE.confirmacion.pasos.length);
      for (const [i, p] of CLIENTE.confirmacion.pasos.entries()) {
        const paso = conf.locator('.pasos-confirmar > li').nth(i);
        for (const t of [p.titulo, p.mensaje, p.copiar]) if (t) await expect(paso).toContainText(t.split('{')[0].trim());
        if (p.whatsapp) await expect(paso.getByRole('link', { name: 'Abrir en WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\d+\?text=/);
      }
      await expect(conf).not.toContainText(/\{(nombre|closer|quien|marca|dia|hora|zona|fecha)\}/);
    }
    await sinErrores(page);
  }
});

test('el tema de la marca de cliente.json se aplica (colores y letra de los títulos)', async ({ page }) => {
  const tema = (CLIENTE as { tema?: Record<string, string> }).tema ?? {};
  test.skip(!Object.keys(tema).length, 'Este cliente usa el tema de la plantilla.');
  await entrar(page, 'dueno');
  const css = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    const a = document.createElement('a'); document.body.appendChild(a); const enlace = getComputedStyle(a).color; a.remove();
    return { fondo: s.getPropertyValue('--fondo').trim(), fuente: getComputedStyle(document.querySelector('h1')!).fontFamily, enlace };
  });
  if (tema.fondo) expect(css.fondo.toLowerCase()).toBe(tema.fondo.toLowerCase());
  if (tema.fuente_titulos) expect(css.fuente).toContain(tema.fuente_titulos);
  if (tema.enlace) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(tema.enlace.slice(i, i + 2), 16));
    expect(css.enlace).toBe(`rgb(${r}, ${g}, ${b})`);
  }
  await sinErrores(page);
});

test('Fathom: una grabación dudosa la asigna quien administra; el setter no la ve', async ({ page, browser }) => {
  test.skip(ENTORNO === 'pruebas', 'Necesita la clave de firma del servidor local; en pruebas lo ensaya conectar-fathom.mjs.');
  const nombre = `Flora ${id}`;
  await entrar(page, 'dueno');
  await agendar(page, nombre, { minutos: 60 * 5 });
  // El aviso de Fathom, firmado con la clave del servidor local y con un correo que el CRM no conoce
  const hora = new Date(Date.now() + 60 * 5 * 60e3).toISOString();
  const cuerpo = JSON.stringify({ recording_id: Date.now(), meeting_title: `Reunión ${id}`, share_url: 'https://fathom.video/share/e2e',
    scheduled_start_time: hora, calendar_invitees: [{ email: 'otra@crm-prueba.test' }] });
  const t = String(Math.floor(Date.now() / 1000));
  const firma = createHmac('sha256', Buffer.from('Y2xhdmUtbG9jYWwtZGUtZmF0aG9t', 'base64')).update(`m.${t}.${cuerpo}`).digest('base64');
  const r = await page.request.post('/functions/v1/fathom', { data: cuerpo, headers: { 'content-type': 'application/json', 'webhook-id': 'm', 'webhook-timestamp': t, 'webhook-signature': `v1,${firma}` } });
  expect(await r.json()).toMatchObject({ resultado: expect.stringMatching(/^sin asignar/) });

  if (CLIENTE.roles.setter) {
    const otra = await (await browser.newContext({ baseURL: test.info().project.use.baseURL })).newPage();
    await entrar(otra, 'setter');
    await otra.goto('/#/llamadas');
    await expect(otra.getByRole('tab', { name: 'Hoy y próximas' })).toBeVisible();
    await expect(otra.getByText('Grabaciones de Fathom sin asignar')).toHaveCount(0);
  }
  await page.goto('/#/llamadas/contactos');
  await page.goto('/#/llamadas');
  const g = page.locator('.grabacion-fathom', { hasText: `Reunión ${id}` });
  await g.getByLabel('Llamada').selectOption({ label: await g.locator('option', { hasText: nombre }).first().innerText() });
  if (process.env.CAPTURA_FATHOM) await page.screenshot({ path: process.env.CAPTURA_FATHOM });
  await g.getByRole('button', { name: 'Asignar' }).click();
  await aviso(page, 'Grabación asignada');
  await expect(g).toHaveCount(0);
  await page.getByRole('tab', { name: 'Hoy y próximas' }).click();
  await expect(page.locator('.fila-llamada', { hasText: nombre }).getByRole('link', { name: '▶ Fathom' })).toHaveAttribute('href', 'https://fathom.video/share/e2e');
  await sinErrores(page);
});

test('una reserva desde otro país muestra dónde agendó y qué hora es allá, también en el mensaje de confirmación', async ({ page }) => {
  test.skip(ENTORNO === 'pruebas', 'Necesita la clave de firma del servidor local.');
  const nombre = `Zaira ${id}`;
  const inicio = new Date(Math.ceil(Date.now() / 36e5) * 36e5 + 3 * 864e5).toISOString();
  const cuerpo = JSON.stringify({ event: 'invitee.created', payload: {
    uri: `https://api.calendly.com/e2e/${id}`, name: nombre, email: `zaira.${Date.now()}@crm-prueba.test`, timezone: 'Asia/Dubai',
    text_reminder_number: CLIENTE.telefono_ejemplo, questions_and_answers: [], scheduled_event: { uri: `https://api.calendly.com/e2e/ev-${id}`, name: 'Llamada', start_time: inicio } } });
  const t = String(Math.floor(Date.now() / 1000));
  const firma = createHmac('sha256', 'clave-local-de-calendly').update(`${t}.${cuerpo}`).digest('hex');
  const r = await page.request.post('/functions/v1/calendly', { data: cuerpo, headers: { 'content-type': 'application/json', 'calendly-webhook-signature': `t=${t},v1=${firma}` } });
  expect(await r.json()).toMatchObject({ resultado: expect.stringMatching(/^agendada/) });

  const suya = horaLead(inicio, 'Asia/Dubai', CLIENTE.zona_horaria)!;
  await entrar(page, 'dueno');
  await page.goto('/#/llamadas');
  const fila = page.locator('.fila-llamada', { hasText: nombre });
  await expect(fila).toContainText(`Agendó desde Emiratos Árabes Unidos: allá es el ${suya.fecha} a las ${suya.hora}`);
  await fila.getByRole('button', { name: 'Confirmar llamada' }).click();
  const conf = fila.locator('.confirmacion-llamada');
  await expect(conf).toContainText('El mensaje va en la hora de Emiratos Árabes Unidos');
  const textos = CLIENTE.confirmacion.pasos.map((p) => p.mensaje ?? '').join(' ');
  if (textos.includes('{hora}')) await expect(conf.locator('.mensaje-triage').filter({ hasText: suya.hora }).first()).toBeVisible();
  if (textos.includes('{zona}')) await expect(conf.locator('.mensaje-triage').filter({ hasText: 'Emiratos Árabes Unidos' }).first()).toBeVisible();
  // Agendada a mano: no se sabe la zona y se avisa
  await agendar(page, `Mara ${id}`, { minutos: 60 * 24 * 4 });
  const sinZona = page.locator('.fila-llamada', { hasText: `Mara ${id}` });
  await sinZona.getByRole('button', { name: 'Confirmar llamada' }).click();
  await expect(sinZona).toContainText('No se sabe desde qué zona horaria agendó');
  await sinErrores(page);
});
