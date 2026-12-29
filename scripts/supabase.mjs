// Ayudas para hablar con los proyectos de Supabase usando su CLI (con la sesión de quien mantiene el CRM).
// Las claves secretas se usan en memoria: nunca se imprimen ni se guardan.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { herramienta } from './herramientas.mjs';

export const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
export const leerJson = (ruta) => JSON.parse(readFileSync(join(RAIZ, ruta), 'utf8'));

/** Datos del entorno, con la seguridad de que pruebas y producción son proyectos distintos. */
export function entorno(nombre) {
  const todos = leerJson('entornos.json');
  const e = todos[nombre];
  if (!e) throw new Error('El entorno es «pruebas» o «produccion».');
  if (!/^[a-z]{20}$/.test(e.ref ?? '')) throw new Error(`Falta el «ref» de ${nombre} en entornos.json (lo muestra: npx supabase projects list).`);
  if (todos.pruebas.ref === todos.produccion.ref) throw new Error('Pruebas y producción tienen el mismo proyecto: no sigo.');
  return e;
}

/** El motivo de un error. Con json, la CLI lo escribe en la respuesta: se toma solo ese campo, nunca el resto. */
function motivo(e, json) {
  let deLaRespuesta = '';
  if (json) {
    try { deLaRespuesta = JSON.parse(e.stdout).error?.message ?? ''; } catch { /* respuesta cortada: no se muestra */ }
  }
  const texto = deLaRespuesta || `${e.stderr ?? ''}${json ? '' : e.stdout ?? ''}` || e.code || 'sin dar detalles';
  return String(texto).replace(/sb_secret_\S+|eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<clave>').trim().slice(-1500);
}

/** Corre la CLI de Supabase. SUPABASE_YES y la entrada cerrada evitan que se quede esperando una confirmación. */
export function cli(args, { json = false, env = {}, minutos = 5 } = {}) {
  let salida;
  try {
    salida = herramienta('supabase', [...args, ...(json ? ['--output-format', 'json'] : [])], {
      cwd: RAIZ, encoding: 'utf8', input: '', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 512 * 1024 * 1024, timeout: minutos * 60_000,
      env: { ...process.env, SUPABASE_YES: '1', ...env },
    });
  } catch (e) {
    if (e.code === 'ETIMEDOUT') {
      throw new Error(`La herramienta de Supabase se quedó esperando ${minutos} minutos (${args.slice(0, 2).join(' ')}).\n` +
        'En Mac suele ser una ventana del sistema que pide permiso para usar tu sesión guardada en el llavero: pasa la primera vez\n' +
        'en cada carpeta nueva. Corre tú «npx supabase projects list» en la Terminal, responde esa ventana y vuelve a intentar.');
    }
    // Nunca el error original: trae el comando y la respuesta completos, que pueden tener claves o datos personales
    throw new Error(`supabase ${args.slice(0, 2).join(' ')} falló: ${motivo(e, json)}`);
  }
  if (!json) return salida;
  try {
    return JSON.parse(salida);
  } catch {
    throw new Error(`supabase ${args.slice(0, 2).join(' ')} no respondió con datos válidos. No muestro la respuesta porque puede tener claves.`);
  }
}

/** Reintenta cuando Supabase responde 502/503/504 (pasa durante sus incidentes). */
export async function conReintentos(nombre, fn, { veces = 5, espera = 45_000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= veces || !/\b50[234]\b|bad gateway/i.test(e.message)) throw e;
      console.log(`  ${nombre}: Supabase no respondió bien (intento ${i} de ${veces}). Espero ${espera / 1000} s…`);
      await new Promise((r) => setTimeout(r, espera));
    }
  }
}

export function claves(ref) {
  const r = cli(['projects', 'api-keys', `--remote=${ref}`, '--reveal'], { json: true });
  const filas = r.keys ?? r.data ?? (Array.isArray(r) ? r : []);
  const de = (fn) => filas.find(fn)?.api_key;
  const c = {
    url: `https://${ref}.supabase.co`,
    publica: de((k) => k.type === 'publishable') ?? de((k) => k.name === 'anon'),
    servicio: de((k) => k.name === 'service_role') ?? de((k) => k.type === 'secret'),
  };
  if (!c.publica || !c.servicio) throw new Error('No pude leer las claves del proyecto.');
  return c;
}

const FALTA_PERMISO = /\b40[13]\b|forbidden|insufficient|not (have|allowed)|privileg|permission/i;
/** Un cambio de configuración: si la cuenta no tiene permiso, dice exactamente qué pedir. */
export function cambiarConfiguracion(args, opciones) {
  try {
    return cli(args, opciones);
  } catch (e) {
    if (!FALTA_PERMISO.test(e.message)) throw e;
    throw new Error(`${e.message}\n\nTu cuenta no puede cambiar la configuración de este proyecto. Si eres «Developer», pídele al dueño de la cuenta ` +
      'que te ponga «Administrator» un momento (Organization → Team), publica, y que te regrese a «Developer».');
  }
}

/** Las filas de «supabase db query --output-format json»: según la versión de la CLI llegan como lista o dentro de «rows». */
export function filas(respuesta) {
  if (Array.isArray(respuesta)) return respuesta;
  if (Array.isArray(respuesta?.rows)) return respuesta.rows;
  throw new Error('supabase db query no devolvió filas. No muestro la respuesta porque puede tener claves.');
}

/** Corre SQL en el proyecto y devuelve las filas. */
export function sql(ref, consulta, { soloLectura = false } = {}) {
  return filas(cli(['db', 'query', `--remote=${ref}`, ...(soloLectura ? ['--read-only'] : []), consulta], { json: true }));
}
export const texto = (v) => `'${String(v).replace(/'/g, "''")}'`;

export function leerEnv(ruta) {
  const r = join(RAIZ, ruta);
  if (!existsSync(r)) return {};
  return Object.fromEntries(readFileSync(r, 'utf8').split('\n').filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

export async function authAdmin(c, ruta, cuerpo, metodo = 'POST') {
  const r = await fetch(`${c.url}/auth/v1${ruta}`, {
    method: metodo,
    headers: { apikey: c.servicio, authorization: `Bearer ${c.servicio}`, 'content-type': 'application/json' },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const datos = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Auth ${ruta.split('?')[0]}: ${datos.msg ?? datos.message ?? datos.error_description ?? r.status}`);
  return datos;
}
