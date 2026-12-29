// Avisos de Calendly (lógica pura: la usan la función web y las pruebas).
import { leerCuerpo, leerJson } from '../_shared/entrada.ts';
import { revisarFirma } from './firma.ts';

const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });

export function crearManejador(d: {
  clave: () => string | undefined;
  registrar: (evento: string, payload: unknown) => Promise<unknown>;
  // Opcional: aviso a Discord después de guardar. Si falla, la reserva igual queda guardada y Calendly recibe 200.
  avisar?: (evento: string, payload: unknown, resultado: string) => Promise<void>;
}) {
  return async function manejar(req: Request): Promise<Response> {
    if (req.method !== 'POST') return json({ error: 'Solo POST' }, 405);
    const clave = d.clave();
    if (!clave) return json({ error: 'Calendly todavía no está configurado en el CRM (falta CALENDLY_SIGNING_KEY).' }, 503);
    const cuerpo = await leerCuerpo(req, 1_000_000);
    if (cuerpo === null) return json({ error: 'Aviso demasiado grande.' }, 413);
    const problema = await revisarFirma(req.headers.get('calendly-webhook-signature'), cuerpo, clave);
    if (problema) return json({ error: problema }, 401);
    let aviso: { event?: string; payload?: unknown };
    try {
      aviso = leerJson(cuerpo);
    } catch {
      return json({ error: 'JSON inválido' }, 400);
    }
    if (!aviso?.event || !aviso.payload) return json({ ok: true, resultado: 'ignorado: aviso sin datos' });
    // Siempre 200 si la firma es buena: los errores quedan anotados en calendly_eventos y Calendly no reintenta sin fin.
    const r = (await d.registrar(aviso.event, aviso.payload)) as { ok?: boolean; resultado?: string; error?: string } | null;
    const resultado = r?.ok === false ? `error: ${r.error ?? 'sin detalle'}` : r?.resultado; // lo que no entró también se avisa
    if (d.avisar && typeof resultado === 'string') {
      try {
        await d.avisar(aviso.event, aviso.payload, resultado);
      } catch {
        // el aviso nunca cambia la respuesta a Calendly
      }
    }
    return json(r);
  };
}
