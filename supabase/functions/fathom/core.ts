// Avisos de Fathom (lógica pura: la usan la función web, el servidor local y las pruebas).
import { leerCuerpo, leerJson } from '../_shared/entrada.ts';
import { revisarFirma } from './firma.ts';

const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });

/** Solo lo que el CRM usa: si Fathom manda resumen, tareas o transcripción, no pasa de aquí. */
export function recortar(p: Record<string, any>) {
  return {
    recording_id: p.recording_id, title: p.title, meeting_title: p.meeting_title, url: p.url, share_url: p.share_url,
    scheduled_start_time: p.scheduled_start_time, recording_start_time: p.recording_start_time,
    recorded_by: { email: p.recorded_by?.email },
    calendar_invitees: (Array.isArray(p.calendar_invitees) ? p.calendar_invitees : []).map((x: any) => ({ email: x?.email })),
  };
}

export function crearManejador(d: { clave: () => string | undefined; registrar: (payload: unknown) => Promise<unknown> }) {
  return async function manejar(req: Request): Promise<Response> {
    if (req.method !== 'POST') return json({ error: 'Solo POST' }, 405);
    const clave = d.clave();
    if (!clave) return json({ error: 'Fathom todavía no está configurado en el CRM (falta FATHOM_WEBHOOK_SECRET).' }, 503);
    const cuerpo = await leerCuerpo(req, 10_000_000); // puede traer la transcripción entera, que el CRM no guarda
    if (cuerpo === null) return json({ error: 'Aviso demasiado grande.' }, 413);
    const h = (n: string) => req.headers.get(n);
    const problema = await revisarFirma({ id: h('webhook-id'), t: h('webhook-timestamp'), firma: h('webhook-signature') }, cuerpo, clave);
    if (problema) return json({ error: problema }, 401);
    let p: Record<string, any>;
    try {
      p = leerJson(cuerpo);
    } catch {
      return json({ error: 'JSON inválido' }, 400);
    }
    if (!Number.isSafeInteger(p?.recording_id)) return json({ ok: true, resultado: 'ignorado: aviso sin grabación' });
    try {
      return json(await d.registrar(recortar(p)));
    } catch (e) {
      // 500: Fathom vuelve a intentar. El motivo queda en Supabase → Edge Functions → fathom → Logs
      console.error(`No pude guardar la grabación: ${(e as Error).message}`);
      return json({ error: 'No se pudo guardar; se puede reintentar.' }, 500);
    }
  };
}
