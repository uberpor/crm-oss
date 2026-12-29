// El sello del núcleo: comprueba que lo común a todos los CRM esté igual a como se entregó. Lo corre «npm test».
// Uso: node scripts/nucleo.mjs
//
// Lo de este cliente va en cliente.json, web/src/propio/, tests/propio/, propio/ y en migraciones nuevas. Todo lo demás es
// del núcleo o de un módulo: si se cambia aquí, la próxima actualización lo borraría, así que la prueba falla antes.
// Un arreglo del núcleo se hace en la plantilla, una vez, y llega a cada CRM con la herramienta de Agente-CRMs.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REGISTRO = 'nucleo.json';
export const MIGRACIONES = 'supabase/migrations/';
/** Lo que nunca es del núcleo: lo escribe cada CRM y ninguna actualización lo pisa. */
export const PROPIO = /^(cliente\.json|entornos\.json|nucleo\.json|plantilla\.json|web\/src\/propio\/.+|tests\/propio\/.+|propio\/.+|web\/public\/logo\.(png|svg|webp))$/;

/** Huella de un archivo. Igual en Mac y en Windows (saltos de línea) y sin contar el nombre del cliente en package.json. */
export function huella(contenido, ruta = '') {
  let b = contenido.includes(0) ? contenido : Buffer.from(contenido.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
  if (/^package(-lock)?\.json$/.test(ruta)) {
    const p = JSON.parse(b.toString('utf8'));
    delete p.name; delete p.description;
    if (p.packages?.['']) delete p.packages[''].name;
    b = Buffer.from(JSON.stringify(p));
  }
  return createHash('sha256').update(b).digest('hex').slice(0, 32);
}

/** Lo que una migración crea, reemplaza o borra. Dos que comparten algo no se pueden reordenar sin mirarlas. */
export function objetos(sql) {
  const limpio = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replaceAll('"', '').toLowerCase();
  const nombre = (n) => (n.includes('.') ? n : `public.${n}`);
  const r = new Set();
  for (const m of limpio.matchAll(/\b(?:create(?:\s+or\s+replace)?|drop|alter)\s+(function|procedure|materialized\s+view|view|type|table)\s+(?:if\s+(?:not\s+)?exists\s+)?([\w.]+)/g)) {
    if (m[1] === 'table' && m[0].startsWith('alter')) continue;  // dos columnas distintas en una tabla no chocan
    r.add(`${m[1] === 'materialized view' ? 'view' : m[1]} ${nombre(m[2])}`);
  }
  for (const m of limpio.matchAll(/\b(?:create(?:\s+or\s+replace)?|drop|alter)\s+(policy|trigger)\s+(?:if\s+exists\s+)?(\w+)[^;]*?\bon\s+([\w.]+)/g)) r.add(`${m[1]} ${m[2]} on ${nombre(m[3])}`);
  for (const m of limpio.matchAll(/\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w.]+)([^;]*)/g)) {
    for (const c of m[2].matchAll(/\b(?:add|drop|alter)\s+column\s+(?:if\s+(?:not\s+)?exists\s+)?(\w+)/g)) r.add(`column ${nombre(m[1])}.${c[1]}`);
  }
  return r;
}

export const numero = (archivo) => archivo.split('_')[0];
const esGancho = (o) => /^function propio\./.test(o);
// Cambiar el valor de fábrica de una columna no rompe nada del núcleo (por ejemplo, el IVA de las ventas nuevas)
const sinDefaults = (sql) => sql.replace(/\balter\s+column\s+\w+\s+(set\s+default\s+[^,;]+|drop\s+default)/gi, '');

/** Qué partes del núcleo o de un módulo reescribe una migración propia. Tiene que dar vacío: para eso está el esquema «propio». */
export function pisaElNucleo(sql, comunes) {
  const propias = [...objetos(sinDefaults(sql))].filter((o) => !esGancho(o));
  const r = propias.filter((o) => comunes.has(o));
  // «delete/truncate» sobre las tablas donde el núcleo mira qué es de cada quién
  if (/\b(delete\s+from|truncate)\s+(table\s+)?interno\.(preguntas_cierre|tablas_propias)\b/i.test(sql)) r.push('filas de interno.preguntas_cierre o interno.tablas_propias (apágalas en vez de borrarlas)');
  return r;
}

const sinExtension = (r) => r.replace(/\.(mjs|cjs|js|mts|cts|ts|jsx|tsx|json)$/, '');
/** Archivos nuevos de la web con el nombre de uno del núcleo y otra extensión. Vite toma «lib.js» antes que «lib.ts»: lo reemplazan sin tocarlo. */
export function tapanAlNucleo(raiz, archivos) {
  const delNucleo = new Map(Object.keys(archivos).filter((r) => r.startsWith('web/')).map((r) => [sinExtension(r), r]));
  return readdirSync(join(raiz, 'web'), { recursive: true }).map((r) => `web/${String(r).replaceAll('\\', '/')}`)
    .filter((r) => !/\/(node_modules|dist[^/]*)\//.test(r) && !Object.hasOwn(archivos, r) && !PROPIO.test(r) && sinExtension(r) !== r && delNucleo.has(sinExtension(r)))
    .map((r) => [r, delNucleo.get(sinExtension(r))]);
}

/** Los problemas que encuentra, uno por línea. Vacío = todo en su lugar. */
export function revisarNucleo(raiz) {
  const registro = JSON.parse(readFileSync(join(raiz, REGISTRO), 'utf8'));
  const problemas = [];
  const comparar = (ruta, esperada, si) => {
    if (!existsSync(join(raiz, ruta))) problemas.push(`Falta ${ruta}, que es del núcleo.`);
    else if (huella(readFileSync(join(raiz, ruta)), ruta) !== esperada) problemas.push(`${ruta} ${si}`);
  };
  for (const [ruta, h] of Object.entries(registro.archivos)) comparar(ruta, h, 'es del núcleo y se cambió aquí. El arreglo va en la plantilla; lo de este cliente, en cliente.json o web/src/propio/.');
  for (const m of registro.migraciones) if (m.huella) comparar(MIGRACIONES + m.archivo, m.huella, 'ya se entregó y cambió. Una migración no se edita: el cambio va en una nueva.');

  for (const [r, tapado] of tapanAlNucleo(raiz, registro.archivos)) problemas.push(`${r} tapa a ${tapado}, que es del núcleo: la web usaría el tuyo. Ponle otro nombre o llévalo a web/src/propio/.`);

  const anotadas = new Set(registro.migraciones.map((m) => m.archivo));
  const todas = readdirSync(join(raiz, MIGRACIONES)).filter((f) => f.endsWith('.sql')).sort();
  const sql = (f) => readFileSync(join(raiz, MIGRACIONES, f), 'utf8');
  // Lo que sale de cliente.json y las migraciones que este CRM ya tenía por su cuenta son suyas: otra propia sí las puede cambiar
  const delNucleo = (m) => m.de !== 'propia' && m.de !== 'cliente' && (m.de !== 'historial' || m.origen);
  const comunes = new Set(registro.migraciones.filter((m) => delNucleo(m) && existsSync(join(raiz, MIGRACIONES, m.archivo))).flatMap((m) => [...objetos(sql(m.archivo))]));
  const ultima = registro.migraciones.map((m) => numero(m.archivo)).sort().at(-1) ?? '';
  for (const [i, f] of todas.entries()) {
    if (i && numero(f) === numero(todas[i - 1])) problemas.push(`${todas[i - 1]} y ${f} tienen el mismo número.`);
    const nueva = !anotadas.has(f);
    if (nueva && numero(f) <= ultima) problemas.push(`${f} es nueva, pero su número es anterior al de una que ya estaba (${ultima}): Supabase la rechazaría.`);
    if (nueva || registro.migraciones.find((m) => m.archivo === f).de === 'propia') {
      const pisa = pisaElNucleo(sql(f), comunes);
      if (pisa.length) problemas.push(`${f} reescribe algo del núcleo: ${pisa.join(', ')}. Usa el esquema «propio» o pide el cambio en el núcleo.`);
    }
  }
  return problemas;
}

/** Sin nucleo.json no hay nada que comparar. Solo es normal en la plantilla (tiene modulos/) y en un CRM que todavía no pasó al núcleo. */
export const faltaElSello = (raiz) => !existsSync(join(raiz, REGISTRO)) && !existsSync(join(raiz, 'modulos'))
  && readdirSync(join(raiz, MIGRACIONES)).some((f) => /_nucleo_usa_ganchos\.sql$/.test(f));

function principal() {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
  if (faltaElSello(raiz)) {
    console.error('Falta nucleo.json: este CRM ya usa el núcleo común y sin ese archivo no se puede comprobar. Recupéralo de git.');
    process.exit(1);
  }
  if (!existsSync(join(raiz, REGISTRO))) return console.log('Núcleo: esta carpeta no tiene sello (es la plantilla o un CRM que todavía no pasó).');
  const problemas = revisarNucleo(raiz);
  if (problemas.length) {
    console.error(`El núcleo de este CRM no está como se entregó:\n${problemas.map((p) => `  · ${p}`).join('\n')}`);
    process.exit(1);
  }
  const r = JSON.parse(readFileSync(join(raiz, REGISTRO), 'utf8'));
  console.log(`Núcleo ${r.version} sin cambios (${Object.keys(r.archivos).length} archivos). Módulos: ${r.modulos.join(', ') || 'ninguno'}.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) principal();
