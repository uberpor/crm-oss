// Función web "reporte-dia": manda el EOD del setter al canal #reportes de Discord.
// Secreto opcional: DISCORD_REPORTES_URL (webhook del canal #reportes).
import postgres from 'npm:postgres@3.4.7';
import { crearManejador } from './core.ts';
import { CLIENTE } from '../_shared/cliente.ts';

const URL_SUPABASE = Deno.env.get('SUPABASE_URL')!;
const CLAVE_SERVICIO = Deno.env.get('CRM_SERVICE_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 2, prepare: false, idle_timeout: 20, connect_timeout: 10 });

Deno.serve(crearManejador({
  marca: CLIENTE.marca,
  url: () => Deno.env.get('DISCORD_REPORTES_URL'),
  quienLlama: async (token) => {
    const r = await fetch(`${URL_SUPABASE}/auth/v1/user`, { headers: { apikey: CLAVE_SERVICIO, authorization: `Bearer ${token}` } });
    return r.ok ? ((await r.json())?.id ?? null) : null;
  },
  leer: async (id, llamador) => {
    const [f] = await sql`select interno.eod_para_discord(${id}::uuid, ${llamador}::uuid) as r`;
    return (f?.r as never) ?? null;
  },
}));
