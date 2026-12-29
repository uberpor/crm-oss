// La configuración del cliente: lo válido pasa, lo peligroso o incoherente se rechaza con un mensaje claro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { funcionesDelCrm, generar, revisarCliente, TASAS_SETTING } from '../../scripts/aplicar-cliente.mjs';
import { CLIENTE } from '../db/ayuda.js';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const con = (cambio) => { const c = structuredClone(CLIENTE); cambio(c); return c; };
const rechaza = (cambio, re) => assert.match(revisarCliente(con(cambio)).join('\n'), re);

test('la configuración de este cliente es válida', () => assert.deepEqual(revisarCliente(CLIENTE), []));

test('rechaza datos que no existen o no calzan', () => {
  rechaza((c) => { c.slug = 'Con Espacios'; }, /slug/);
  rechaza((c) => { c.zona_horaria = 'Peru/Lima'; }, /zona_horaria/);
  rechaza((c) => { c.moneda = 'dolares'; }, /moneda/);
  rechaza((c) => { c.decimales = 3; }, /decimales/);
  rechaza((c) => { c.color = 'verde'; }, /color/);
  rechaza((c) => { c.telefono.ejemplo = '+1 555'; }, /telefono.ejemplo/);
  rechaza((c) => { c.medios = { bitcoin: 'Bitcoin' }; }, /bitcoin/);
  rechaza((c) => { c.etapas.vip = 'VIP'; }, /etapa «vip»/);
  rechaza((c) => { delete c.etapas.cliente; }, /etapas.cliente/);
  rechaza((c) => { c.servicios = []; }, /servicios/);
  assert.ok(revisarCliente(null).length && revisarCliente([]).length && revisarCliente({}).length);
});

test('marketing es opcional: sin la opción queda apagado', () => {
  const web = (c) => generar(c, raiz)['web/src/cliente.ts'];
  assert.deepEqual(revisarCliente(con((c) => { delete c.marketing; })), []);
  assert.match(web(con((c) => { delete c.marketing; })), /"marketing": false/);
  assert.match(web(con((c) => { c.marketing = { activo: true }; })), /"marketing": true/);
  rechaza((c) => { c.marketing = true; }, /marketing/);
  rechaza((c) => { c.marketing = { activo: 'si' }; }, /marketing/);
});

test('rechaza permisos incoherentes', () => {
  rechaza((c) => { delete c.roles.dueno; }, /necesita un dueño/);
  rechaza((c) => { c.roles.dueno.cobra = false; }, /dueño siempre puede todo/);
  rechaza((c) => { c.roles.closer = { nombre: 'C', ve_plata: false, opera: true, cobra: true, administra: false }; }, /cobra pero no ve la plata/);
  rechaza((c) => { c.roles.closer = { nombre: 'C', ve_plata: true, opera: false, cobra: true, administra: false }; }, /cobra pero no opera/);
  rechaza((c) => { c.roles.closer = { nombre: 'C', ve_plata: false, opera: true, cobra: false, administra: true }; }, /administra pero no ve la plata/);
  rechaza((c) => { c.roles.closer = { nombre: 'C', ve_plata: 'si', opera: true, cobra: false, administra: false }; }, /le falta ve_plata/);
  rechaza((c) => { c.roles.gerente = c.roles.dueno; }, /rol «gerente» no existe/);
});

test('ningún texto puede colarse como comando en los scripts', () => {
  for (const malo of ['$(rm -rf ~)', '`id`', 'a"; echo hola; "', 'a\\nb', '{{MARCA}}', 'a\nb']) {
    rechaza((c) => { c.marca = malo; }, /marca.*caracteres/);
  }
});

test('una marca con apóstrofo, tildes y & llega intacta a la base y a los archivos', async () => {
  const c = con((x) => { x.marca = "D'Ana & Señor Ñandú"; });
  assert.deepEqual(revisarCliente(c), []);
  const archivos = generar(c, raiz);
  const db = new PGlite();
  await db.exec(archivos['supabase/migrations/20260101000000_cliente.sql']);
  assert.equal((await db.query('select interno.marca_inicial() as m')).rows[0].m, c.marca);
  assert.ok(archivos['web/src/cliente.ts'].includes(JSON.stringify(c.marca)));
  for (const [ruta, texto] of Object.entries(archivos)) assert.ok(!/\{\{\w+\}\}/.test(texto), `${ruta} quedó con un dato sin reemplazar`);
});

test('triage (aviso de Discord): opcional, solo presupuesto_minimo, entero positivo o null', () => {
  assert.deepEqual(revisarCliente(con((c) => { delete c.triage; })), []);
  assert.deepEqual(revisarCliente(con((c) => { c.triage = { presupuesto_minimo: null }; })), []);
  rechaza((c) => { c.triage = { presupuesto_minimo: '650' }; }, /presupuesto_minimo/);
  rechaza((c) => { c.triage = { presupuesto_minimo: 0 }; }, /presupuesto_minimo/);
  rechaza((c) => { c.triage = { urgencia: true }; }, /solo lleva/);
});

// Reglas de ejemplo propias de la prueba: no todos los clientes tienen scoring ni triage en su cliente.json
const CON_SCORING = (c) => {
  c.triage = { presupuesto_minimo: null, mensaje: 'Hola {nombre}', cierre: '¿Ok?' };
  c.atribucion = { pagado: '(^|[^a-z])paid([^a-z]|$)' };
  c.scoring = { niveles: { A: 7, B: 5, C: 3 },
    preguntas: [{ nombre: 'Ocupación', pregunta: 'dedica', capa: 'calificacion', reglas: [{ si: 'empresari', puntos: 4 }] }],
    puertas: [{ pregunta: 'cuando', si: 'en un mes', maximo: 'B', motivo: 'Un mes' }] };
};
test('scoring, atribución y mensaje de triage: opcionales y revisados antes de llegar a la base', () => {
  const rechaza = (cambio, re) => assert.match(revisarCliente(con((c) => { CON_SCORING(c); cambio(c); })).join('\n'), re);
  assert.deepEqual(revisarCliente(con(CON_SCORING)), []);
  assert.deepEqual(revisarCliente(con((c) => { delete c.scoring; delete c.atribucion; })), []);
  assert.deepEqual(revisarCliente(con((c) => { c.scoring = {}; })), [], '{} apaga el scoring');
  rechaza((c) => { c.scoring.preguntas[0].pregunta = 'ocupación'; }, /sin tildes/);
  rechaza((c) => { c.scoring.preguntas[0].reglas[0].si = '(abierto'; }, /no es válido/);
  rechaza((c) => { c.scoring.preguntas[0].reglas[0].si = '\\bsi\\b'; }, /Postgres/);
  rechaza((c) => { c.scoring.preguntas[0].reglas[0].si = "o'neil"; }, /comillas/);
  rechaza((c) => { c.scoring.niveles = { A: 5, B: 6, C: 1 }; }, /A > B > C/);
  rechaza((c) => { c.scoring.preguntas[0].capa = 'otra'; }, /capa/);
  // Gana la primera regla que calza: una regla contraria más específica tiene que ir antes
  const reglas = (...r) => (c) => { CON_SCORING(c); c.scoring.preguntas[0].reglas = r.map(([si, puntos]) => ({ si, puntos })); };
  rechaza(reglas(['este mes|urgente', 3], ['no es (urgente|prioridad)', -5]), /«no es urgente» \(-5\) nunca cuenta/);
  rechaza(reglas(['.', 1], ['sin trabajo', -5]), /«sin trabajo»/);
  assert.deepEqual(revisarCliente(con(reglas(['no es (urgente|prioridad)', -5], ['urgente', 3]))), []);
  assert.deepEqual(revisarCliente(con(reglas(['^no', 2], ['no puedo', -5]))), [], '«Ahora no puedo» sí llega a la segunda');
  assert.deepEqual(revisarCliente(con(reglas(['urgente', 3], ['muy urgente', 5]))), [], 'las dos suman: no da vuelta el resultado');
  rechaza((c) => { c.scoring.preguntas[0].reglas[0].puntos = 99; }, /-50 a 50/);
  rechaza((c) => { c.scoring.puertas[0].maximo = 'D'; }, /máximo/);
  rechaza((c) => { delete c.scoring.puertas[0].si; }, /si» o «largo_menor/);
  rechaza((c) => { c.scoring.extra = 1; }, /extra/);
  rechaza((c) => { c.atribucion.pagado = '(roto'; }, /atribucion.pagado/);
  rechaza((c) => { c.triage.mensaje = ''; }, /triage.mensaje/);
  rechaza((c) => { c.triage.otro = 1; }, /«triage» solo lleva/);
});

test('el scoring de cliente.json pasa también la revisión de la base', async () => {
  const db = new PGlite();
  await db.exec(generar(CLIENTE, raiz)['supabase/migrations/20260101000000_cliente.sql']);
  assert.ok((await db.query('select interno.scoring_inicial() as s')).rows[0].s);
});

test('confirmacion y mensaje de las alertas: opcionales y con su largo', () => {
  assert.deepEqual(revisarCliente(con((c) => { c.confirmacion = { saludo: 'Hola {nombre}', horario: 'El {dia} a las {hora}' }; })), []);
  rechaza((c) => { c.confirmacion = { saludo: '' }; }, /confirmacion.saludo/);
  rechaza((c) => { c.confirmacion = { otra: 'x' }; }, /confirmacion/);
  const pasos = (...p) => (c) => { c.confirmacion = { a_cargo: 'setter', pasos: p }; };
  assert.deepEqual(revisarCliente(con(pasos({ titulo: 'Crea el grupo', copiar: 'Llamada {nombre} {fecha}' }, { titulo: 'Escríbele', mensaje: 'Hola, soy {quien}', whatsapp: true }))), []);
  rechaza(pasos({ titulo: 'x', mensaje: 'Hola {nombe}' }), /\{nombe\}, que no existe/);
  rechaza(pasos({ titulo: 'x', whatsapp: true }), /whatsapp/);
  rechaza(pasos(), /1 a 8 pasos/);
  rechaza((c) => { c.confirmacion = { saludo: 'x', pasos: [{ titulo: 'x' }] }; }, /no todo junto/);
  rechaza((c) => { c.confirmacion = { a_cargo: 'entrega' }; }, /closer o setter/);
  // Con una bandera propia: no todos los clientes tienen banderas, ni scoring
  const bandera = (mensaje) => (c) => { if (!c.scoring) CON_SCORING(c); c.scoring.banderas = [{ pregunta: 'decidir', si: '^si', texto: 'Decide con alguien más', mensaje }]; };
  rechaza(bandera('x'.repeat(501)), /mensaje/);
  assert.deepEqual(revisarCliente(con(bandera('{nombre}, ¿puede entrar a la llamada?'))), []);
});

test('tema de la marca: opcional, solo colores conocidos en #hex y una letra con nombre simple', () => {
  assert.deepEqual(revisarCliente(con((c) => { c.tema = { fondo: '#0d0a0b', panel_2: '#221a1e', enlace: '#f06aa6', fuente_titulos: 'Playfair Display' }; })), []);
  assert.deepEqual(revisarCliente(con((c) => { delete c.tema; })), []);
  rechaza((c) => { c.tema = { fondo: 'negro' }; }, /tema\.fondo/);
  rechaza((c) => { c.tema = { boton: '#ffffff' }; }, /tema\.boton» no existe/);
  rechaza((c) => { c.tema = { fuente_titulos: 'Playfair"><script>' }; }, /fuente_titulos/);
  rechaza((c) => { c.tema = []; }, /«tema» es un objeto/);
  const web = generar(con((c) => { c.tema = { fondo: '#0d0a0b' }; }), raiz)['web/src/cliente.ts'];
  assert.match(web, /"tema": \{\s*"fondo": "#0d0a0b"/);
});

test('módulos, metas, IVA y lo demás opcional: solo valores conocidos', () => {
  const limpio = (f) => con((c) => { for (const k of ['modulos', 'iva', 'metas', 'cierre', 'logo', 'funciones_omitidas']) delete c[k]; f?.(c); });
  const mal = (f, re) => assert.match(revisarCliente(limpio(f)).join('\n'), re);
  assert.deepEqual(revisarCliente(limpio()), []);
  assert.deepEqual(revisarCliente(limpio((c) => Object.assign(c, { modulos: ['cierre_etapas', 'iva', 'calcom'], iva: { pct: 21 }, logo: 'logo.png', funciones_omitidas: ['manychat'],
    cierre: { tutorial: 'https://ejemplo.com/video' }, metas: { conversaciones_dia: 40, show_up: 0.8, tasa_cierre: null } }))), []);
  mal((c) => { c.modulos = ['otro']; }, /modulos/);
  mal((c) => { c.modulos = ['calcom', 'calcom']; }, /sin repetir/);
  mal((c) => { c.modulos = ['iva']; }, /van juntos/);
  mal((c) => { c.iva = { pct: 21 }; }, /van juntos/);
  mal((c) => { c.modulos = ['iva']; c.iva = { pct: '21; drop table ventas' }; }, /iva/);
  mal((c) => { c.metas = { show_up: 80 }; }, /80 % es 0\.8/);
  mal((c) => { c.metas = { otra: 1 }; }, /no existe/);
  for (const t of [[0.5], [50, 84, 75, 67, 80, 30, 90], [0.5, 0.84, 0.75, 0, 0.8, 0.3, 0.9], '0.5', null]) mal((c) => { c.metas = { tasas_setting: t }; }, /tasas_setting/);
  mal((c) => { c.cierre = { tutorial: 'javascript:alert(1)' }; }, /tutorial/);
  mal((c) => { c.logo = '../logo.png'; }, /logo/);
  mal((c) => { c.funciones_omitidas = ['mcp']; }, /funciones_omitidas/);
  assert.deepEqual(funcionesDelCrm({ funciones_omitidas: ['manychat'] }, ['_shared', 'mcp', 'manychat', '.DS_Store', 'admin-usuarios']), ['admin-usuarios', 'mcp']);
});

test('el estándar del embudo de setting: el de la OSS, o el del cliente si lo tiene', () => {
  const tasas = (metas) => JSON.parse(generar(con((c) => { delete c.metas; if (metas) c.metas = metas; }), raiz)['web/src/cliente.ts'].match(/"tasas_setting": (\[[^\]]+\])/)[1]);
  assert.deepEqual(tasas(), TASAS_SETTING);
  assert.deepEqual(tasas({ show_up: 0.8 }), TASAS_SETTING);
  const suyas = [0.4, 0.8, 0.7, 0.6, 0.7, 0.25, 0.85];
  assert.deepEqual(revisarCliente(con((c) => { c.metas = { tasas_setting: suyas }; })), []);
  assert.deepEqual(tasas({ tasas_setting: suyas }), suyas);
});
