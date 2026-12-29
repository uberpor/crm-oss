// Función web "metricas": trae las métricas de Instagram desde la API de Meta o desde Windsor.
// Secretos: METRICAS_PROVEEDOR (meta o windsor) y METRICAS_CLAVE (el permiso o la clave que se pegó). El permiso renovado de Meta
// y el secreto de la tarea diaria están en el Vault de la base (20261224000300_metricas_diarias.sql).
import postgres from 'npm:postgres@3.4.7';
import { crearManejador } from './core.ts';
import { CLIENTE } from '../_shared/cliente.ts';

const URL_SUPABASE = Deno.env.get('SUPABASE_URL')!;
const CLAVE_SERVICIO = Deno.env.get('CRM_SERVICE_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 2, prepare: false, idle_timeout: 20, connect_timeout: 10 });

Deno.serve(crearManejador({
  zona: CLIENTE.zona_horaria,
  proveedor: () => Deno.env.get('METRICAS_PROVEEDOR'),
  clave: () => Deno.env.get('METRICAS_CLAVE'),
  secretoTarea: async () => (await sql`select interno.leer_del_vault('metricas_tarea') as s`)[0].s,
  permiso: {
    leer: async (huella) => (await sql`select interno.metricas_clave(${huella}) as r`)[0].r,
    renovado: async (huella, clave, segundos) => { await sql`select interno.metricas_renovada(${huella}, ${clave}, ${segundos}::int)`; },
    fallo: async (huella, detalle) => { await sql`select interno.metricas_no_renovada(${huella}, ${detalle})`; },
  },
  quienLlama: async (token) => {
    const r = await fetch(`${URL_SUPABASE}/auth/v1/user`, { headers: { apikey: CLAVE_SERVICIO, authorization: `Bearer ${token}` } });
    const id = r.ok ? ((await r.json())?.id ?? null) : null;
    if (!id) return null;
    const [p] = await sql`select p.activo and r.administra as administra from public.perfiles p join public.permisos_rol r on r.rol = p.rol where p.id = ${id}::uuid`;
    return p ? { id, administra: p.administra === true } : null;
  },
  importar: async (fuente, datos, quien) => (await sql`select interno.importar_contenido(${fuente}, ${sql.json(datos as never)}, ${quien}::uuid) as r`)[0].r,
  fallo: async (fuente, detalle, quien) => { await sql`select interno.importacion_fallida(${fuente}, ${detalle}, ${quien}::uuid)`; },
}));
