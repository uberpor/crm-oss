// Función web "mcp": el conector de Claude Code.
// URL: https://<proyecto>.supabase.co/functions/v1/mcp
// Autenticación: encabezado  Authorization: Bearer <clave>  (clave personal de Ajustes → Claude Code).
import postgres from 'npm:postgres@3.4.7';
import { crearManejador } from './core.ts';

const crudo = { to: 25, from: [1082, 1083, 1114, 1184], serialize: (x: unknown) => String(x), parse: (x: string) => x };

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  max: 3,
  prepare: false,
  idle_timeout: 20,
  connect_timeout: 10,
  types: { fechas: crudo },
  connection: { application_name: 'crm-conector' },
});

const manejar = crearManejador({
  version: '1.0.0',
  autenticar: async (clave) => {
    const [fila] = await sql`select interno.conector_usuario(${clave}) as uid`;
    return (fila?.uid as string | null) ?? null;
  },
  conTransaccion: (soloLectura, trabajo) =>
    sql.begin(soloLectura ? 'read only' : 'read write', (tx) =>
      trabajo(async (texto, parametros = []) =>
        (await tx.unsafe(texto, parametros as never[])) as unknown as Record<string, unknown>[])) as never,
});

Deno.serve((req) => manejar(req));
