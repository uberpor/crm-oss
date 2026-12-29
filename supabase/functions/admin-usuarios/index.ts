// Función web "admin-usuarios": conecta la lógica de core.ts con Supabase.
// Secreto: SITIOS_PERMITIDOS (direcciones del CRM, separadas por coma).
import postgres from 'npm:postgres@3.4.7';
import { crearManejador } from './core.ts';

const URL_SUPABASE = Deno.env.get('SUPABASE_URL')!;
const CLAVE_SERVICIO = Deno.env.get('CRM_SERVICE_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 2, prepare: false, idle_timeout: 20, connect_timeout: 10 });

async function auth(ruta: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_SUPABASE}/auth/v1${ruta}`, {
    ...init,
    headers: { apikey: CLAVE_SERVICIO, authorization: `Bearer ${CLAVE_SERVICIO}`, 'content-type': 'application/json' },
  });
  return { ok: r.ok, estado: r.status, datos: await r.json().catch(() => ({})) };
}

Deno.serve(crearManejador({
  sitios: (Deno.env.get('SITIOS_PERMITIDOS') ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
  quienLlama: async (token) => {
    const r = await fetch(`${URL_SUPABASE}/auth/v1/user`, { headers: { apikey: CLAVE_SERVICIO, authorization: `Bearer ${token}` } });
    return r.ok ? ((await r.json())?.id ?? null) : null;
  },
  perfil: async (id) => {
    const [f] = await sql`select p.nombre, p.email, p.rol::text as rol, p.activo, r.administra from public.perfiles p
                          join public.permisos_rol r on r.rol = p.rol where p.id = ${id}::uuid`;
    return (f as never) ?? null;
  },
  perfilPorEmail: async (email) => ((await sql`select nombre from public.perfiles where email = ${email}`)[0] as never) ?? null,
  roles: async () => (await sql`select rol::text as rol from public.permisos_rol`).map((f) => f.rol as string),
  exigirAlcance: async (llamador, rol) => { await sql`select interno.exigir_alcance(${llamador}::uuid, ${rol}::public.rol_usuario)`; },
  crearPerfil: async (llamador, id, email, nombre, rol) => {
    await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: llamador, role: 'authenticated' })}, true)`;
      await tx`select interno.crear_perfil(${id}::uuid, ${email}, ${nombre}, ${rol}::public.rol_usuario)`;
    });
  },
  anotarEnlace: async (llamador, id) => { await sql`select interno.anotar_enlace(${llamador}::uuid, ${id}::uuid)`; },
  generarEnlace: async (tipo, email, sitio) => {
    const r = await auth('/admin/generate_link', { method: 'POST', body: JSON.stringify({ type: tipo, email, redirect_to: sitio }) });
    const d = r.datos;
    if (!r.ok) return { error: String(d?.msg ?? d?.error_description ?? d?.message ?? `Error ${r.estado}`) };
    const hash = d?.hashed_token ?? d?.properties?.hashed_token;
    const id = d?.id ?? d?.user?.id;
    return hash && id ? { id, hash } : { error: 'Supabase no devolvió el enlace.' };
  },
  usuarios: async () => {
    const r = await auth('/admin/users?per_page=200');
    if (!r.ok) throw new Error('No pude leer el estado de los usuarios.');
    type U = { id: string; last_sign_in_at?: string; user_metadata?: { clave_creada_el?: string } };
    return ((r.datos?.users ?? []) as U[]).map((u) => ({
      id: u.id, ultimo_ingreso: u.last_sign_in_at ?? null, clave_creada_el: u.user_metadata?.clave_creada_el ?? null,
    }));
  },
}));
