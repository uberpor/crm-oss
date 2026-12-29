// Función web "calendly": recibe los avisos de reservas.
// Secreto: CALENDLY_SIGNING_KEY (la "signing key" que da Calendly al crear el webhook).
// Opcional: DISCORD_WEBHOOK_URL. Con él, cada agenda, reprogramación o cancelación avisa en ese canal de Discord.
import postgres from 'npm:postgres@3.4.7';
import { crearManejador } from './core.ts';
import { enviar, mensaje, urlValida } from './discord.ts';
import { puntajeDe } from './puntaje.ts';
import { CLIENTE } from '../_shared/cliente.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 2, prepare: false, idle_timeout: 20, connect_timeout: 10 });

Deno.serve(crearManejador({
  clave: () => Deno.env.get('CALENDLY_SIGNING_KEY'),
  registrar: async (evento, payload) => (await sql`select interno.calendly_evento(${evento}, ${sql.json(payload as never)}) as r`)[0].r,
  avisar: async (evento, payload, resultado) => {
    const url = Deno.env.get('DISCORD_WEBHOOK_URL');
    if (!url) return;
    if (!urlValida(url)) return console.error('DISCORD_WEBHOOK_URL no es un webhook de Discord: no aviso.');
    const cuerpo = mensaje(evento, payload as Record<string, unknown>, resultado, CLIENTE, await puntajeDe(sql, resultado));
    const problema = cuerpo && (await enviar(url, cuerpo));
    if (problema) console.error(problema); // se ve en Supabase → Edge Functions → calendly → Logs
  },
}));
