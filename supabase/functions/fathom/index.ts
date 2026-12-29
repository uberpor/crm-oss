// Función web "fathom": recibe el aviso de cada grabación lista y la pone en su llamada.
// Secreto: FATHOM_WEBHOOK_SECRET (lo guarda scripts/conectar-fathom.mjs).
import postgres from 'npm:postgres@3.4.7';
import { crearManejador } from './core.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 2, prepare: false, idle_timeout: 20, connect_timeout: 10 });

Deno.serve(crearManejador({
  clave: () => Deno.env.get('FATHOM_WEBHOOK_SECRET'),
  registrar: async (payload) => (await sql`select interno.fathom_evento(${sql.json(payload as never)}) as r`)[0].r,
}));
