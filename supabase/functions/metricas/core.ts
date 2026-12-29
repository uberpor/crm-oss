// Trae las métricas de Instagram al CRM (lógica pura: la usan la función web, el servidor local y las pruebas).
// La llama un administrador desde Marketing («Actualizar ahora») o una tarea programada con su secreto.
import { ErrorProveedor, PROVEEDORES, renovarMeta, type Buscar, type NombreProveedor, type Paquete } from './proveedores.ts';
import { igualSeguro } from '../manychat/core.ts';

export const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json', ...cors } });

/** El instante en que empieza ese día en la zona del negocio (también con cambio de hora). */
export function medianoche(fecha: string, zona: string): Date {
  const base = Date.parse(`${fecha}T00:00:00Z`);
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const desfase = (t: number) => {
    const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t;
  };
  return new Date(base - desfase(base - desfase(base)));
}

export interface Dependencias {
  /** «meta» o «windsor», y su clave. Sin las dos, las métricas se cargan por CSV. */
  proveedor: () => string | undefined;
  clave: () => string | undefined;
  /** El secreto de la tarea diaria (vive en el Vault de la base). */
  secretoTarea: () => Promise<string | null | undefined>;
  /** El permiso de Meta que se renueva. huella es la de la clave pegada en METRICAS_CLAVE. */
  permiso: {
    leer: (huella: string) => Promise<{ clave: string | null; renovar: boolean }>;
    renovado: (huella: string, clave: string, segundos: number) => Promise<void>;
    fallo: (huella: string, detalle: string) => Promise<void>;
  };
  /** Quién llama y si administra (null si la sesión no sirve). */
  quienLlama: (token: string) => Promise<{ id: string; administra: boolean } | null>;
  importar: (fuente: string, datos: Paquete, quien: string | null) => Promise<unknown>;
  fallo: (fuente: string, detalle: string, quien: string | null) => Promise<void>;
  zona: string;
  buscar?: Buscar;
  ahora?: () => Date;
}

async function huellaDe(t: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** La clave de Meta que vale hoy. Si toca, la renueva; si no se puede, sigue con la que hay y lo deja anotado. */
async function claveDeMeta(d: Dependencias, pegada: string): Promise<string> {
  const huella = await huellaDe(pegada);
  const p = await d.permiso.leer(huella);
  const actual = p.clave ?? pegada;
  if (!p.renovar) return actual;
  try {
    const n = await renovarMeta(actual, d.buscar ?? fetch);
    await d.permiso.renovado(huella, n.clave, n.segundos);
    return n.clave;
  } catch (e) {
    const detalle = e instanceof ErrorProveedor ? e.message : 'No se pudo guardar el permiso renovado.';
    console.error(`Métricas (permiso de meta): ${detalle}`);
    await d.permiso.fallo(huella, detalle).catch(() => {});
    return actual;
  }
}

export function crearManejador(d: Dependencias) {
  return async function manejar(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method !== 'POST') return json({ error: 'Solo POST' }, 405);
    const tarea = req.headers.get('x-crm-secreto');
    let quien: string | null = null;
    if (tarea !== null) {
      const secreto = await d.secretoTarea().catch(() => null);
      if (!secreto || secreto.length < 32 || !(await igualSeguro(tarea, secreto))) return json({ error: 'Secreto incorrecto.' }, 401);
    } else {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
      const p = token ? await d.quienLlama(token) : null;
      if (!p) return json({ error: 'Inicia sesión de nuevo.' }, 401);
      if (!p.administra) return json({ error: 'Solo un administrador actualiza las métricas.' }, 403);
      quien = p.id;
    }
    const nombre = d.proveedor();
    const clave = d.clave();
    if (!nombre || !clave) return json({ error: 'Instagram todavía no está conectado: carga las métricas con un CSV.' }, 503);
    if (!Object.hasOwn(PROVEEDORES, nombre)) return json({ error: 'METRICAS_PROVEEDOR tiene que ser «meta» o «windsor».' }, 503);
    const ahora = d.ahora ?? (() => new Date());
    try {
      const vigente = nombre === 'meta' ? await claveDeMeta(d, clave) : clave;
      const paquete = await PROVEEDORES[nombre as NombreProveedor](vigente, {
        buscar: d.buscar ?? fetch, ahora, dias: 30, medianoche: (f) => medianoche(f, d.zona), hoy: new Intl.DateTimeFormat('en-CA', { timeZone: d.zona }).format(ahora()),
      });
      return json({ ok: true, ...(await d.importar(nombre, paquete, quien) as object) });
    } catch (e) {
      // Solo se muestra un mensaje nuestro: el error original podría traer la dirección con la clave
      const detalle = e instanceof ErrorProveedor ? e.message : 'No se pudieron leer o guardar los datos en el CRM.';
      console.error(`Métricas (${nombre}): ${e instanceof ErrorProveedor ? e.message : (e as Error).name}`);
      await d.fallo(nombre, detalle, quien).catch(() => {});
      return json({ error: detalle }, 502);
    }
  };
}
