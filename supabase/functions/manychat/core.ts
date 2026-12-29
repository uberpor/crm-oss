// Avisos de ManyChat (lógica pura: la usan la función web, el servidor local y las pruebas).
// ManyChat los manda con el bloque «External Request» de cada automatización. No firma sus pedidos, así que se exige
// un secreto en la cabecera x-crm-secreto. No se guarda ningún mensaje ni el nombre de la persona.
const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });

const TIPOS = ['comento', 'escribio', 'recurso', 'respondio', 'conversacion'];
const MAXIMO = 10_000; // caracteres: un aviso normal no llega a 500

/** Compara sin revelar, por el tiempo que tarda, en qué letra falló. */
export async function igualSeguro(a: string, b: string): Promise<boolean> {
  const huella = async (t: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
  const [x, y] = await Promise.all([huella(a), huella(b)]);
  let distinto = 0;
  for (let i = 0; i < x.length; i++) distinto |= x[i] ^ y[i];
  return distinto === 0;
}

/** Un campo de texto corto. Una variable que ManyChat no reemplazó («{{…}}») cuenta como vacía. */
function campo(v: unknown, max = 300): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const t = String(v).trim();
  return !t || t.length > max || t.includes('{{') || t.includes('}}') ? null : t;
}

/** Solo lo que el CRM usa: lo demás que mande ManyChat (nombre, mensajes, correo) no pasa de aquí. */
export function recortar(p: Record<string, unknown>) {
  return {
    tipo: campo(p.tipo, 20)?.toLowerCase() ?? null, manychat_id: campo(p.manychat_id, 60), instagram: campo(p.instagram, 60),
    palabra: campo(p.palabra, 60), reel: campo(p.reel),
  };
}

export function crearManejador(d: { secreto: () => string | undefined; registrar: (evento: unknown) => Promise<unknown> }) {
  return async function manejar(req: Request): Promise<Response> {
    if (req.method !== 'POST') return json({ error: 'Solo POST' }, 405);
    const secreto = d.secreto();
    if (!secreto || secreto.length < 32) {
      return json({ error: 'ManyChat todavía no está configurado en el CRM (falta MANYCHAT_SECRETO, de 32 caracteres o más).' }, 503);
    }
    if (!(await igualSeguro(req.headers.get('x-crm-secreto') ?? '', secreto))) return json({ error: 'Secreto incorrecto.' }, 401);
    if (Number(req.headers.get('content-length') ?? 0) > MAXIMO) return json({ error: 'Aviso demasiado grande.' }, 413);
    const cuerpo = await req.text();
    if (cuerpo.length > MAXIMO) return json({ error: 'Aviso demasiado grande.' }, 413);
    let p: unknown;
    try { p = JSON.parse(cuerpo); } catch { return json({ error: 'JSON inválido' }, 400); }
    if (!p || typeof p !== 'object' || Array.isArray(p)) return json({ error: 'JSON inválido' }, 400);
    const e = recortar(p as Record<string, unknown>);
    if (!e.manychat_id || !/^[A-Za-z0-9_-]+$/.test(e.manychat_id)) return json({ error: 'Falta manychat_id (el Contact Id de ManyChat).' }, 400);
    if (!e.tipo || !TIPOS.includes(e.tipo)) return json({ error: `«tipo» es uno de: ${TIPOS.join(', ')}.` }, 400);
    try {
      return json(await d.registrar(e));
    } catch (err) {
      console.error(`No pude guardar el aviso de ManyChat: ${(err as Error).message}`);
      return json({ error: 'No se pudo guardar.' }, 500);
    }
  };
}
