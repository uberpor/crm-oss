// Función web "manychat": recibe los pasos de cada persona en ManyChat (comentó, escribió, recibió el recurso…).
// Secreto: MANYCHAT_SECRETO (32 caracteres o más; el mismo va en la cabecera x-crm-secreto de cada External Request).
import postgres from 'npm:postgres@3.4.7';
import { crearManejador } from './core.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 2, prepare: false, idle_timeout: 20, connect_timeout: 10 });

Deno.serve(crearManejador({
  secreto: () => Deno.env.get('MANYCHAT_SECRETO'),
  registrar: async (e) => (await sql`select interno.manychat_evento(${sql.json(e as never)}) as r`)[0].r,
}));
