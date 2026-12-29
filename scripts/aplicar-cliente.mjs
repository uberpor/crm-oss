// Lee cliente.json, lo revisa y genera todo lo que depende de él:
//   web/src/cliente.ts · supabase/functions/_shared/cliente.ts · supabase/migrations/20260101000000_cliente.sql
//   supabase/config.toml · web/public/icono.svg · package.json · CONECTAR-CRM (Mac y Windows) · README.md · CLAUDE.md
//
// Uso: node scripts/aplicar-cliente.mjs            genera
//      node scripts/aplicar-cliente.mjs --revisar  solo revisa que todo esté al día (lo corre `npm test`)
//
// Después de publicar, la migración del cliente queda congelada: este script ya no la toca. Un cambio de base
// (permisos de un rol, moneda, teléfono…) va en cliente.json Y en una migración nueva; `npm test` revisa que coincidan.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROLES = ['dueno', 'director', 'sistemas', 'closer', 'setter', 'entrega'];
export const CAPACIDADES = ['ve_plata', 'opera', 'cobra', 'administra'];
export const ETAPAS = ['nuevo', 'conversacion', 'agendado', 'llamada', 'cliente', 'perdido', 'no_califica'];
export const FUENTES = ['instagram', 'whatsapp', 'tiktok', 'youtube', 'facebook', 'web', 'anuncio', 'referido', 'evento', 'calendly', 'otro'];
/** Los módulos opcionales del núcleo (plantilla/modulos/): se prenden en cliente.json → modulos. */
export const MODULOS = ['cierre_etapas', 'iva', 'calcom'];
export const METAS = ['conversaciones_dia', 'tasa_agenda', 'show_up', 'tasa_cierre'];
/** El estándar de la OSS para el setting: qué parte de cada fase debería pasar a la siguiente (de Apertura a Segmentación, 50 %, y así hasta Agenda). */
export const TASAS_SETTING = [0.5, 0.84, 0.75, 0.67, 0.8, 0.3, 0.9];
/** Qué funciones web publica este CRM: las de su carpeta, menos las que omite. */
export const funcionesDelCrm = (c, carpetas) => carpetas.filter((f) => /^[a-z][a-z-]*$/.test(f) && !(c.funciones_omitidas ?? []).includes(f)).sort();
/** Lo que se puede poner entre llaves en los textos de la confirmación. */
export const LLAVES_CONFIRMACION = ['nombre', 'closer', 'quien', 'marca', 'dia', 'hora', 'zona', 'fecha'];
export const MEDIOS = ['transferencia', 'tarjeta', 'billetera', 'whop', 'stripe', 'paypal', 'mercadopago', 'hotmart', 'efectivo', 'otro'];

/** Devuelve la lista de problemas de una configuración (vacía = está bien). */
export function revisarCliente(c) {
  const p = [];
  const texto = (campo, v, max = 80) => {
    if (typeof v !== 'string' || !v.trim()) p.push(`Falta «${campo}».`);
    else if (v.length > max) p.push(`«${campo}» es muy largo (máximo ${max}).`);
    else if (/["\u0000-\u001f\\`$]|\{\{|\}\}/.test(v) && campo !== 'simbolo') p.push(`«${campo}» tiene caracteres que no se pueden usar.`);
  };
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['La configuración tiene que ser un objeto JSON.'];
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(c.slug ?? '') || c.slug.length > 24) {
    p.push('«slug» va en minúsculas, con letras, números y guiones (máximo 24), por ejemplo «fitness-ana».');
  }
  texto('marca', c.marca, 60);
  texto('descripcion', c.descripcion, 140);
  texto('hora_de', c.hora_de, 40);
  texto('pais', c.pais, 40);
  try { new Intl.DateTimeFormat('es', { timeZone: c.zona_horaria }); if (!/^[A-Za-z]+\/[A-Za-z_+\-/0-9]+$/.test(c.zona_horaria)) throw 0; }
  catch { p.push(`«zona_horaria» no existe: ${c.zona_horaria}. Ejemplos: America/Bogota, America/Mexico_City, Europe/Madrid.`); }
  try { if (!/^[a-z]{2}-[A-Z]{2}$/.test(c.idioma)) throw 0; new Intl.NumberFormat(c.idioma); } catch { p.push('«idioma» va como es-PE, es-MX, es-ES…'); }
  if (!/^[A-Z]{3}$/.test(c.moneda ?? '')) p.push('«moneda» son 3 letras: USD, EUR, MXN, COP, CLP…');
  if (typeof c.simbolo !== 'string' || !/^[A-Za-z$€£S/.]{1,5}$/.test(c.simbolo)) p.push('«simbolo» tiene de 1 a 5 caracteres: US$, €, S/, $…');
  if (![0, 2].includes(c.decimales)) p.push('«decimales» es 2, o 0 para monedas sin centavos (CLP, COP, PYG…).');
  if (!Number.isSafeInteger(c.monto_maximo) || c.monto_maximo < 10000 || c.monto_maximo > 9_000_000_000) {
    p.push('«monto_maximo» es el tope por venta: un número entero entre 10.000 y 9.000.000.000.');
  }
  const t = c.telefono ?? {};
  if (!/^\+[1-9][0-9]{0,4}$/.test(t.prefijo ?? '')) p.push('«telefono.prefijo» va con +, por ejemplo +57.');
  if (typeof t.celular_local !== 'string' || !/^\^[0-9[\]{},()|\-?]+\$$/.test(t.celular_local)) {
    p.push('«telefono.celular_local» es el patrón de un celular sin código de país, por ejemplo ^3[0-9]{9}$.');
  } else {
    try {
      const re = new RegExp(t.celular_local);
      const digitos = String(t.ejemplo ?? '').replace(/\D/g, '');
      const pre = String(t.prefijo ?? '').replace('+', '');
      if (!digitos.startsWith(pre) || !re.test(digitos.slice(pre.length))) p.push('«telefono.ejemplo» no calza con el prefijo y el patrón del celular.');
    } catch { p.push('«telefono.celular_local» no es un patrón válido.'); }
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(c.color ?? '')) p.push('«color» va como #34d399.');
  // Opcional: los colores del tema oscuro y la letra de los títulos, para que el CRM use la marca del cliente.
  if (c.tema !== undefined) {
    if (!c.tema || typeof c.tema !== 'object' || Array.isArray(c.tema)) p.push('«tema» es un objeto con colores y «fuente_titulos».');
    else for (const [k, v] of Object.entries(c.tema)) {
      if (k === 'fuente_titulos') { if (typeof v !== 'string' || !/^[A-Za-z][A-Za-z ]{1,39}$/.test(v)) p.push('«tema.fuente_titulos» es el nombre de una letra de Google Fonts, como «Playfair Display».'); }
      else if (!TEMA.includes(k)) p.push(`«tema.${k}» no existe. Usa: ${TEMA.join(', ')} o fuente_titulos.`);
      else if (!/^#[0-9a-fA-F]{6}$/.test(v ?? '')) p.push(`«tema.${k}» va como #0b0f14.`);
    }
  }
  if (!FUENTES.includes(c.fuente_principal)) p.push(`«fuente_principal» es una de: ${FUENTES.join(', ')}.`);
  for (const e of ETAPAS) texto(`etapas.${e}`, c.etapas?.[e], 30);
  for (const e of Object.keys(c.etapas ?? {})) if (!ETAPAS.includes(e)) p.push(`La etapa «${e}» no existe en la plantilla (agregar una etapa es un cambio de base de datos).`);
  const roles = c.roles ?? {};
  if (!roles.dueno) p.push('Falta el rol «dueno»: todo CRM necesita un dueño.');
  for (const [r, v] of Object.entries(roles)) {
    if (!ROLES.includes(r)) { p.push(`El rol «${r}» no existe. Usa: ${ROLES.join(', ')}.`); continue; }
    texto(`roles.${r}.nombre`, v?.nombre, 40);
    for (const k of CAPACIDADES) if (typeof v?.[k] !== 'boolean') p.push(`A «roles.${r}» le falta ${k} (true o false).`);
    if (r === 'dueno' && CAPACIDADES.some((k) => v?.[k] !== true)) p.push('El dueño siempre puede todo.');
    if (v?.cobra && !v?.ve_plata) p.push(`«${r}» cobra pero no ve la plata: quien cobra tiene que verla.`);
    if (v?.cobra && !v?.opera) p.push(`«${r}» cobra pero no opera: para vender hay que poder usar contactos y llamadas.`);
    if (v?.administra && !v?.ve_plata) p.push(`«${r}» administra pero no ve la plata: la comisión y el cierre de mes son plata.`);
  }
  const medios = Object.entries(c.medios ?? {});
  if (!medios.length) p.push('Falta al menos un medio de pago en «medios».');
  for (const [m, n] of medios) {
    if (!MEDIOS.includes(m)) p.push(`El medio «${m}» no existe. Usa: ${MEDIOS.join(', ')}.`);
    texto(`medios.${m}`, n, 30);
  }
  texto('interes.etiqueta', c.interes?.etiqueta, 50);
  for (const [campo, lista] of [['interes.opciones', c.interes?.opciones], ['servicios', c.servicios], ['objeciones', c.objeciones]]) {
    if (!Array.isArray(lista) || !lista.length) p.push(`«${campo}» es una lista con al menos un texto.`);
    else lista.forEach((x, i) => texto(`${campo}[${i}]`, x, 100));
  }
  // Opcional: con qué presupuesto se marca a un lead en el aviso de Discord (el precio de la oferta más barata) y el
  // mensaje de triage que el setter copia desde la ficha del contacto ({nombre} = el primer nombre del lead).
  if (c.triage !== undefined) {
    const m = c.triage?.presupuesto_minimo;
    if (!c.triage || typeof c.triage !== 'object' || Array.isArray(c.triage) || Object.keys(c.triage).some((k) => !['presupuesto_minimo', 'mensaje', 'cierre'].includes(k))) {
      p.push('«triage» solo lleva «presupuesto_minimo», «mensaje» y «cierre».');
    } else if (m !== undefined && m !== null && (!Number.isSafeInteger(m) || m < 1 || m > c.monto_maximo)) {
      p.push('«triage.presupuesto_minimo» es el precio de la oferta más barata, en números enteros (o null para no marcar el presupuesto).');
    }
    for (const k of ['mensaje', 'cierre']) {
      if (c.triage?.[k] !== undefined && (typeof c.triage[k] !== 'string' || !c.triage[k].trim() || c.triage[k].length > 300)) {
        p.push(`«triage.${k}» es un texto de hasta 300 caracteres.`);
      }
    }
  }
  if (c.confirmacion !== undefined) p.push(...revisarConfirmacion(c));
  // Opcional: los módulos del núcleo que usa este CRM.
  if (c.modulos !== undefined && (!Array.isArray(c.modulos) || c.modulos.some((m) => !MODULOS.includes(m)) || new Set(c.modulos).size !== c.modulos.length)) {
    p.push(`«modulos» es una lista sin repetir de: ${MODULOS.join(', ')}.`);
  }
  const usa = (m) => Array.isArray(c.modulos) && c.modulos.includes(m);
  if (usa('iva') !== (c.iva !== undefined)) p.push('El módulo «iva» y «iva.pct» van juntos: pon los dos o ninguno.');
  if (c.iva !== undefined && (typeof c.iva?.pct !== 'number' || !(c.iva.pct > 0 && c.iva.pct <= 100) || Object.keys(c.iva).some((k) => k !== 'pct'))) {
    p.push('«iva» solo lleva «pct», un número entre 0 y 100 (por ejemplo, 21).');
  }
  // Opcional: los objetivos del mes que se ven en el Panel. null = todavía no hay objetivo (dice SIN DATO).
  if (c.metas !== undefined) {
    if (!c.metas || typeof c.metas !== 'object' || Array.isArray(c.metas)) p.push('«metas» es un objeto.');
    else for (const [k, v] of Object.entries(c.metas)) {
      if (k === 'tasas_setting') {
        if (!Array.isArray(v) || v.length !== TASAS_SETTING.length || v.some((t) => typeof t !== 'number' || !(t > 0 && t <= 1))) {
          p.push(`«metas.tasas_setting» son ${TASAS_SETTING.length} números de 0 a 1, uno por cada paso entre las 8 fases: ${JSON.stringify(TASAS_SETTING)}. Sin él se usan esos.`);
        }
      } else if (!METAS.includes(k)) p.push(`«metas.${k}» no existe. Usa: ${[...METAS, 'tasas_setting'].join(', ')}.`);
      else if (v !== null && (typeof v !== 'number' || !(v > 0) || (k !== 'conversaciones_dia' && v > 1))) {
        p.push(k === 'conversaciones_dia' ? '«metas.conversaciones_dia» es un número mayor que 0 (o null).' : `«metas.${k}» va de 0 a 1: 80 % es 0.8 (o null).`);
      }
    }
  }
  // Opcional: un enlace al video que explica cómo cargar el cierre del día.
  if (c.cierre !== undefined && (!c.cierre || typeof c.cierre !== 'object' || Object.keys(c.cierre).some((k) => k !== 'tutorial') || !/^https:\/\/[^\s"'<>\\]{4,300}$/.test(c.cierre.tutorial ?? ''))) {
    p.push('«cierre» solo lleva «tutorial», un enlace que empieza con https://.');
  }
  // Opcional: el logo de la entrada, en web/public/ (sin esto, se usa el ícono con la marca).
  if (c.logo !== undefined && !/^logo\.(png|svg|webp)$/.test(c.logo)) p.push('«logo» es el nombre del archivo en web/public/: logo.png, logo.svg o logo.webp.');
  // Opcional: funciones web del núcleo que este CRM no publica porque ya tiene otra con el mismo nombre.
  if (c.funciones_omitidas !== undefined && (!Array.isArray(c.funciones_omitidas) || c.funciones_omitidas.some((f) => !['manychat', 'fathom', 'metricas'].includes(f)))) {
    p.push('«funciones_omitidas» es una lista con: manychat, fathom o metricas.');
  }
  // Opcional: qué UTM cuentan como pauta pagada (patrón sobre source, medium, campaign, content y term juntos).
  if (c.atribucion !== undefined) {
    if (!c.atribucion || typeof c.atribucion !== 'object' || Array.isArray(c.atribucion) || Object.keys(c.atribucion).some((k) => k !== 'pagado')) {
      p.push('«atribucion» solo lleva «pagado».');
    } else {
      const e = problemaPatron(c.atribucion.pagado);
      if (e) p.push(`«atribucion.pagado»: ${e}`);
    }
  }
  // Opcional: la página Marketing (reels, ManyChat y el recorrido completo hasta el cobro). Sin esto, el CRM queda igual.
  if (c.marketing !== undefined && (!c.marketing || typeof c.marketing !== 'object' || Array.isArray(c.marketing)
    || typeof c.marketing.activo !== 'boolean' || Object.keys(c.marketing).some((k) => k !== 'activo'))) {
    p.push('«marketing» solo lleva «activo» (true o false).');
  }
  if (c.scoring !== undefined) p.push(...revisarScoring(c.scoring).map((x) => `«scoring»: ${x}`));
  return p;
}

/**
 * Cómo se confirma la llamada. Dos formas:
 *   { saludo, horario }              los pasos de fábrica, con esos dos mensajes;
 *   { a_cargo, pasos: [{ titulo, copiar, mensaje, whatsapp }] }   los pasos de este cliente. a_cargo: closer o setter.
 */
function revisarConfirmacion(c) {
  const p = [];
  const x = c.confirmacion;
  const claves = ['a_cargo', 'saludo', 'horario', 'pasos'];
  if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some((k) => !claves.includes(k))) return ['«confirmacion» solo lleva «a_cargo», «saludo», «horario» o «pasos».'];
  const texto = (campo, t, max) => {
    if (typeof t !== 'string' || !t.trim() || t.length > max) return p.push(`«confirmacion.${campo}» es un texto de hasta ${max} caracteres.`);
    for (const [, k] of t.matchAll(/\{(\w+)\}/g)) if (!LLAVES_CONFIRMACION.includes(k)) p.push(`«confirmacion.${campo}» usa {${k}}, que no existe. Usa: ${LLAVES_CONFIRMACION.map((y) => `{${y}}`).join(', ')}.`);
  };
  if (x.a_cargo !== undefined && !['closer', 'setter'].includes(x.a_cargo)) p.push('«confirmacion.a_cargo» es closer o setter.');
  for (const k of ['saludo', 'horario']) if (x[k] !== undefined) texto(k, x[k], 500);
  if (x.pasos !== undefined) {
    if (x.saludo !== undefined || x.horario !== undefined) p.push('«confirmacion» lleva «pasos», o «saludo» y «horario», pero no todo junto.');
    if (!Array.isArray(x.pasos) || !x.pasos.length || x.pasos.length > 8) return [...p, '«confirmacion.pasos» es una lista de 1 a 8 pasos.'];
    x.pasos.forEach((y, i) => {
      if (!y || typeof y !== 'object' || Object.keys(y).some((k) => !['titulo', 'copiar', 'mensaje', 'whatsapp'].includes(k))) return p.push(`«confirmacion.pasos[${i}]» solo lleva «titulo», «copiar», «mensaje» y «whatsapp».`);
      texto(`pasos[${i}].titulo`, y.titulo, 250);
      if (y.copiar !== undefined) texto(`pasos[${i}].copiar`, y.copiar, 100);
      if (y.mensaje !== undefined) texto(`pasos[${i}].mensaje`, y.mensaje, 500);
      if (y.whatsapp !== undefined && (typeof y.whatsapp !== 'boolean' || !y.mensaje)) p.push(`«confirmacion.pasos[${i}].whatsapp» es true en un paso con «mensaje».`);
    });
  }
  return p;
}

export const NIVELES = ['A', 'B', 'C', 'frio'];

/** Lo que no sirve en un patrón: Postgres y JavaScript lo tienen que leer igual, sin tildes (se comparan sin tildes). */
export function problemaPatron(t) {
  if (typeof t !== 'string' || !t.trim()) return 'falta el patrón.';
  if (t.length > 300) return 'el patrón es muy largo (máximo 300).';
  if (t.includes('$$') || t.includes("'")) return `el patrón «${t}» no puede llevar $$ ni comillas simples.`;
  if (/[áéíóúüñÁÉÍÓÚÜÑàèìòù]/.test(t)) return `escribe el patrón «${t}» sin tildes ni ñ: se compara con el texto sin tildes.`;
  if (/\\[bBpPk]|\(\?<|\(\?[=!]/.test(t)) return `el patrón «${t}» usa \\b, \\p, \\k o lookarounds, que Postgres no lee igual. Usa (^|[^a-z]) y ([^a-z]|$).`;
  try { new RegExp(t, 'i'); } catch { return `el patrón «${t}» no es válido.`; }
  return null;
}

/** Las respuestas de ejemplo que se leen en un patrón: «no es (urgente|prioridad)» son dos. Lo que no es texto simple se deja pasar. */
function ejemplosDe(patron) {
  const partes = [''];
  let nivel = 0;
  for (const x of patron) {
    if (x === '|' && !nivel) { partes.push(''); continue; }
    nivel += x === '(' ? 1 : x === ')' ? -1 : 0;
    partes[partes.length - 1] += x;
  }
  const abrir = (t) => {
    const g = t.match(/\(([^()]*)\)(\??)/);
    if (!g) return [t];
    return [...g[1].split('|'), ...(g[2] ? [''] : [])].flatMap((o) => abrir(t.slice(0, g.index) + o + t.slice(g.index + g[0].length)));
  };
  return partes.flatMap(abrir).map((t) => ({ t: t.replace(/^\^|\$$/g, ''), desde: t.startsWith('^'), hasta: t.endsWith('$') }))
    .filter(({ t }) => /^[a-z0-9 ,%]+$/.test(t))
    .map(({ t, desde, hasta }) => ({ t, texto: `${desde ? '' : '. '}${t}${hasta ? '' : ' .'}` }));
}

/** Gana la primera regla que calza: si «urgente» (+3) va antes que «no es urgente» (-5), quien no tiene apuro suma puntos. */
function reglasTapadas(reglas) {
  const buenas = reglas.filter((r) => !problemaPatron(r?.si) && typeof r?.puntos === 'number');
  return buenas.flatMap((r, i) => ejemplosDe(r.si).flatMap(({ t, texto }) => {
    const antes = buenas.slice(0, i).find((x) => new RegExp(x.si, 'i').test(texto));
    return antes && antes.puntos * r.puntos < 0 ? [`«${t}» (${r.puntos}) nunca cuenta, porque antes gana «${antes.si}» (${antes.puntos}). Pon primero la regla más específica.`] : [];
  }));
}

/** Revisa las reglas del scoring (la base las vuelve a revisar con interno.revisar_scoring). */
export function revisarScoring(s) {
  const p = [];
  const esObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const num = (x, min, max) => typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
  if (!esObj(s)) return ['tiene que ser un objeto (o {} para no usar scoring).'];
  if (!Object.keys(s).length) return [];
  for (const k of Object.keys(s)) if (!['niveles', 'preguntas', 'puertas', 'banderas'].includes(k)) p.push(`«${k}» no existe (usa niveles, preguntas, puertas y banderas).`);
  const n = s.niveles ?? {};
  if (!num(n.A, 0, 10) || !num(n.B, 0, 10) || !num(n.C, 0, 10) || !(n.A > n.B && n.B > n.C)) p.push('los niveles van de 0 a 10, con A > B > C.');
  if (!Array.isArray(s.preguntas) || !s.preguntas.length) p.push('falta al menos una pregunta.');
  const patron = (donde, t) => { const e = problemaPatron(t); if (e) p.push(`${donde}: ${e}`); };
  for (const [i, q] of (Array.isArray(s.preguntas) ? s.preguntas : []).entries()) {
    const d = `pregunta ${i + 1}${q?.nombre ? ` («${q.nombre}»)` : ''}`;
    if (!esObj(q)) { p.push(`${d} tiene que ser un objeto.`); continue; }
    if (typeof q.nombre !== 'string' || !q.nombre.trim() || q.nombre.length > 60) p.push(`${d}: falta «nombre» (hasta 60 caracteres).`);
    if (!['calificacion', 'intencion'].includes(q.capa)) p.push(`${d}: la capa es «calificacion» o «intencion».`);
    patron(d, q.pregunta);
    let hay = 0;
    for (const lista of ['reglas', 'montos', 'largo']) {
      if (q[lista] === undefined) continue;
      if (!Array.isArray(q[lista])) { p.push(`${d}: «${lista}» es una lista.`); continue; }
      hay += q[lista].length;
      for (const r of q[lista]) {
        if (!esObj(r) || !num(r.puntos, -50, 50)) p.push(`${d}: los puntos van de -50 a 50.`);
        if (lista === 'reglas') patron(d, r?.si);
        else if (!num(r?.desde, 0, 1e12)) p.push(`${d}: «desde» es un número de 0 para arriba.`);
      }
    }
    if (!hay) p.push(`${d}: necesita reglas, montos o largo.`);
    p.push(...reglasTapadas(Array.isArray(q.reglas) ? q.reglas : []).map((x) => `${d}: ${x}`));
  }
  for (const [lista, campo] of [['puertas', 'motivo'], ['banderas', 'texto']]) {
    if (s[lista] === undefined) continue;
    if (!Array.isArray(s[lista])) { p.push(`«${lista}» es una lista.`); continue; }
    for (const [i, x] of s[lista].entries()) {
      const d = `${lista} ${i + 1}`;
      if (!esObj(x)) { p.push(`${d} tiene que ser un objeto.`); continue; }
      patron(d, x.pregunta);
      if (x.si === undefined && x.largo_menor === undefined) p.push(`${d}: necesita «si» o «largo_menor».`);
      if (x.si !== undefined) patron(d, x.si);
      if (x.largo_menor !== undefined && !(Number.isSafeInteger(x.largo_menor) && x.largo_menor > 0)) p.push(`${d}: «largo_menor» es un entero mayor que 0.`);
      if (lista === 'puertas' && !NIVELES.includes(x.maximo)) p.push(`${d}: el máximo es A, B, C o frio.`);
      if (typeof x[campo] !== 'string' || !x[campo].trim() || x[campo].length > 120) p.push(`${d}: falta «${campo}» (hasta 120 caracteres).`);
      if (x.mensaje !== undefined && (typeof x.mensaje !== 'string' || !x.mensaje.trim() || x.mensaje.length > 500)) p.push(`${d}: «mensaje» es un texto de hasta 500 caracteres.`);
    }
  }
  return p;
}

/** Patrón de pauta pagada si el cliente no pone uno. */
export const PATRON_PAGADO = '(^|[^a-z])(paid|cpc|ppc|ads?|pauta|anuncios?)([^a-z]|$)';

const sqlTexto = (v) => `'${String(v).replace(/'/g, "''")}'`;

/** Prefijo de las claves del conector: crm + el slug sin guiones. */
export const prefijoClave = (c) => `crm${c.slug.replace(/-/g, '')}`.slice(0, 16);
export const servidorMcp = (c) => `crm-${c.slug}`;

function migracion(c) {
  const roles = Object.fromEntries(ROLES.filter((r) => c.roles[r]).map((r) => [r, Object.fromEntries(CAPACIDADES.map((k) => [k, c.roles[r][k]]))]));
  const fn = (esquema, nombre, tipo, valor, nota) =>
    `create function ${esquema}.${nombre}() returns ${tipo}\nlanguage sql immutable parallel safe set search_path = ''\nas $$ select ${valor}::${tipo} $$;` +
    (nota ? `\ncomment on function ${esquema}.${nombre}() is ${sqlTexto(nota)};` : '');
  return `-- =====================================================================
-- 0/5 · Datos de este cliente (GENERADO desde cliente.json: no editar a mano)
-- Después de publicar no se cambia: una corrección va en una migración nueva.
-- =====================================================================
create schema if not exists interno;
revoke all on schema interno from public;
comment on schema interno is 'Funciones y datos internos. No se exponen a la web ni al conector.';

${fn('public', 'zona_horaria', 'text', sqlTexto(c.zona_horaria), 'Zona horaria del negocio.')}
${fn('public', 'moneda', 'text', sqlTexto(c.moneda), 'Moneda de todos los montos.')}
${fn('interno', 'marca_inicial', 'text', sqlTexto(c.marca))}
${fn('interno', 'hora_de', 'text', sqlTexto(c.hora_de))}
${fn('interno', 'simbolo', 'text', sqlTexto(c.simbolo))}
${fn('interno', 'decimales', 'integer', String(c.decimales))}
${fn('interno', 'monto_maximo', 'numeric', String(c.monto_maximo))}
${fn('interno', 'pais', 'text', sqlTexto(c.pais))}
${fn('interno', 'prefijo_telefono', 'text', sqlTexto(c.telefono.prefijo))}
${fn('interno', 'celular_local', 'text', sqlTexto(c.telefono.celular_local))}
${fn('interno', 'telefono_ejemplo', 'text', sqlTexto(c.telefono.ejemplo))}
${fn('interno', 'fuente_principal', 'text', sqlTexto(c.fuente_principal))}
${fn('interno', 'prefijo_clave', 'text', sqlTexto(prefijoClave(c)))}
${fn('interno', 'permisos_iniciales', 'jsonb', sqlTexto(JSON.stringify(roles)))}
${fn('interno', 'scoring_inicial', 'jsonb', sqlTexto(JSON.stringify(c.scoring ?? {})), 'Reglas del scoring con que nace el CRM (cliente.json). Las vigentes están en reglas_leads.')}
${fn('interno', 'patron_pagado_inicial', 'text', sqlTexto(c.atribucion?.pagado ?? PATRON_PAGADO), 'Qué UTM cuentan como pauta pagada al nacer el CRM (cliente.json). El vigente está en reglas_leads.')}
`;
}

/** Los colores del tema oscuro que se pueden cambiar (variables de estilos.css). */
export const TEMA = ['fondo', 'lateral', 'panel', 'panel_2', 'borde', 'borde_suave', 'texto', 'tenue', 'enlace'];

function contraste(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#08130f' : '#ffffff';
}

/** Los campos opcionales cambian de un cliente a otro: con su tipo escrito, la web se revisa igual en todos. */
const tiposWeb = `export interface PasoConfirmacion { titulo: string; copiar?: string; mensaje?: string; whatsapp?: boolean }
export type Metas = Record<'${METAS.join("' | '")}', number | null>;
export interface Cliente {
  slug: string; marca: string; zona_horaria: string; hora_de: string; idioma: string; moneda: string; simbolo: string; decimales: number; pais: string;
  telefono_ejemplo: string; color: string; color_texto: string; tema: Record<string, string>; fuente_principal: string;
  etapas: Record<${ETAPAS.map((e) => `'${e}'`).join(' | ')}, string>;
  roles: Record<string, { nombre: string; ve_plata: boolean; opera: boolean; cobra: boolean; administra: boolean }>;
  medios: Record<string, string>; interes: { etiqueta: string; opciones: string[] }; servicios: string[]; objeciones: string[]; servidor: string;
  marketing: boolean; triage: { mensaje: string; cierre: string }; confirmacion: { a_cargo: string; pasos: PasoConfirmacion[] };
  modulos: string[]; iva_pct: number | null; tutorial_cierre: string | null; logo: string | null; metas: Metas | null; tasas_setting: number[];
}
`;

/** Todos los archivos generados: ruta → contenido. */
export function generar(c, raiz) {
  const entornos = JSON.parse(readFileSync(join(raiz, 'entornos.json'), 'utf8'));
  const refProd = entornos.produccion?.ref;
  const reemplazos = {
    MARCA: c.marca, SLUG: c.slug, DESCRIPCION: c.descripcion, SERVIDOR: servidorMcp(c), PREFIJO: prefijoClave(c),
    URL_CONECTOR: refProd ? `https://${refProd}.supabase.co/functions/v1/mcp` : 'SIN-PUBLICAR',
    REF_PRUEBAS: entornos.pruebas?.ref ?? '<ref-de-pruebas>', REF_PRODUCCION: refProd ?? '<ref-de-produccion>',
    SITIO: entornos.produccion?.sitio ?? `https://crm-${c.slug}.pages.dev`, SITIO_PRUEBAS: entornos.pruebas?.sitio ?? `https://pruebas.crm-${c.slug}.pages.dev`,
    MODULOS: (c.modulos ?? []).length ? c.modulos.join(', ') : 'ninguno',
    FUNCIONES_MODULOS: (c.modulos ?? []).includes('calcom') ? '\n[functions.calcom]\nverify_jwt = false\n' : '',
    ZONA: c.zona_horaria, HORA_DE: c.hora_de, MONEDA: c.moneda,
    TABLA_ROLES: ['| Rol | Ve la plata | Opera (contactos y llamadas) | Vende y cobra | Administra |', '|---|:-:|:-:|:-:|:-:|',
      ...ROLES.filter((r) => c.roles[r]).map((r) => `| ${c.roles[r].nombre} | ${['ve_plata', 'opera', 'cobra', 'administra'].map((k) => (c.roles[r][k] ? '✓' : '—')).join(' | ')} |`)].join('\n'),
  };
  const desde = (archivo) => readFileSync(join(raiz, 'scripts', 'plantillas', archivo), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in reemplazos)) throw new Error(`La plantilla ${archivo} usa {{${k}}}, que no existe.`);
    return reemplazos[k];
  });
  const pkg = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8'));
  pkg.name = `crm-${c.slug}`;
  pkg.description = c.descripcion;
  const { slug, marca, zona_horaria, hora_de, idioma, moneda, simbolo, decimales, pais, telefono, color, fuente_principal, etapas, roles, medios, interes, servicios, objeciones } = c;
  const web = { slug, marca, zona_horaria, hora_de, idioma, moneda, simbolo, decimales, pais, telefono_ejemplo: telefono.ejemplo,
    color, color_texto: contraste(color), tema: c.tema ?? {}, fuente_principal, etapas, roles, medios, interes, servicios, objeciones, servidor: servidorMcp(c),
    marketing: c.marketing?.activo === true,
    triage: {
      mensaje: c.triage?.mensaje ?? 'Hola {nombre}, gracias por agendar. Antes de la llamada, ayúdame a confirmar los datos de tu aplicación:',
      cierre: c.triage?.cierre ?? '¿Todo correcto?',
    },
    confirmacion: {
      a_cargo: c.confirmacion?.a_cargo ?? 'closer',
      pasos: c.confirmacion?.pasos ?? [
        { titulo: 'Preséntate', mensaje: c.confirmacion?.saludo ?? '¿Cómo estás, {nombre}? Te escribe {closer}, del equipo de {marca}.', whatsapp: true },
        { titulo: 'Manda el video de {marca} que te presenta' },
        { titulo: 'Confirma el horario', mensaje: c.confirmacion?.horario ?? 'Tu llamada quedó agendada para el {dia} a las {hora} (hora de {zona}). ¿Es correcto?' },
        { titulo: 'Si confirma, sigue con el video de preparación y la palabra, como dice tu guion' },
      ],
    },
    modulos: c.modulos ?? [], iva_pct: c.iva?.pct ?? null, tutorial_cierre: c.cierre?.tutorial ?? null, logo: c.logo ?? null,
    metas: METAS.some((k) => c.metas?.[k] !== undefined) ? Object.fromEntries(METAS.map((k) => [k, c.metas[k] ?? null])) : null,
    tasas_setting: c.metas?.tasas_setting ?? TASAS_SETTING };
  return {
    'web/src/cliente.ts': `// GENERADO desde cliente.json por scripts/aplicar-cliente.mjs: no editar a mano.\n${tiposWeb}export const CLIENTE: Cliente = ${JSON.stringify(web, null, 2)};\n`,
    'supabase/functions/_shared/cliente.ts': `// GENERADO desde cliente.json por scripts/aplicar-cliente.mjs: no editar a mano.\nexport const CLIENTE = ${JSON.stringify(
      { marca, zona_horaria, hora_de, moneda, simbolo, presupuesto_minimo: c.triage?.presupuesto_minimo ?? null,
        servidor: servidorMcp(c), prefijo_clave: prefijoClave(c) }, null, 2)};\n`,
    'supabase/migrations/20260101000000_cliente.sql': migracion(c),
    'supabase/config.toml': desde('config.toml'),
    'web/public/icono.svg': desde('icono.svg').replaceAll('#34d399', color),
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'CONECTAR-CRM-MAC.command': desde('conectar-mac.txt'),
    'CONECTAR-CRM-WINDOWS.bat': desde('conectar-windows.txt'),
    'scripts/conectar-crm.ps1': desde('conectar-crm.txt'),
    'README.md': desde('README.md'),
    'CLAUDE.md': desde('CLAUDE.md'),
  };
}

function principal() {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
  const revisar = process.argv.includes('--revisar');
  const c = JSON.parse(readFileSync(join(raiz, 'cliente.json'), 'utf8'));
  const problemas = revisarCliente(c);
  if (problemas.length) {
    console.error('cliente.json tiene problemas:\n' + problemas.map((x) => `  · ${x}`).join('\n'));
    process.exit(1);
  }
  const archivos = generar(c, raiz);
  const entornos = JSON.parse(readFileSync(join(raiz, 'entornos.json'), 'utf8'));
  const rutaMigracion = 'supabase/migrations/20260101000000_cliente.sql';
  if (Object.values(entornos).some((e) => e.publicado) && existsSync(join(raiz, rutaMigracion))) delete archivos[rutaMigracion];
  const cambiados = Object.entries(archivos).filter(([r, t]) => !existsSync(join(raiz, r)) || readFileSync(join(raiz, r), 'utf8') !== t).map(([r]) => r);
  if (revisar) {
    if (cambiados.length) {
      console.error(`Estos archivos no coinciden con cliente.json: ${cambiados.join(', ')}.\nCorre: node scripts/aplicar-cliente.mjs`);
      process.exit(1);
    }
    console.log(`cliente.json revisado: ${c.marca} (${c.zona_horaria}, ${c.moneda}).`);
    return;
  }
  for (const r of cambiados) {
    mkdirSync(dirname(join(raiz, r)), { recursive: true });
    writeFileSync(join(raiz, r), archivos[r]);
    if (r.endsWith('.command')) chmodSync(join(raiz, r), 0o755);
  }
  console.log(cambiados.length ? `Generado para ${c.marca}: ${cambiados.join(', ')}.` : `${c.marca}: todo estaba al día.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) principal();
