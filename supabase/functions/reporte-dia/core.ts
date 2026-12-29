// EOD del setter en Discord (lógica pura: la usan la función web, el servidor local y las pruebas).
// La web la llama después de guardar el cierre del día. Si no está configurada o Discord falla, el EOD igual quedó
// guardado en el CRM. Secreto: DISCORD_REPORTES_URL (webhook del canal #reportes, aparte de #agendas).
import { enviar, urlValida } from '../calendly/discord.ts';

export const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json', ...cors } });
const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const limpio = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim();
const corto = (t: string, max: number) => (t.length > max ? t.slice(0, max - 1) + '…' : t);

export interface Respuesta { campo: string; etiqueta: string; tipo: 'numero' | 'texto'; valor: number | string | null }
/** respuestas: lo que pregunta el cierre de este CRM, en orden (lo arma interno.eod_para_discord). */
export interface Eod { fecha: string; setter_id: string; setter_nombre: string; respuestas: Respuesta[] }

const EMOJI: Record<string, string> = { calendarios_enviados: '📤', agendas_logradas: '📅', objecion_mas_escuchada: '🛑', idea_mas_agendas: '💡' };
const emoji = (campo: string) => EMOJI[campo] ?? (campo.startsWith('conversaciones') ? '💬' : '▫️');

/** «jueves 11 de diciembre» a partir de AAAA-MM-DD, sin depender de la zona del servidor. */
export function diaLargo(fecha: string) {
  const [a, m, d] = fecha.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.UTC(a, m - 1, d));
}

export function mensajeEod(r: Eod, agendasCrm: number | null, marca: string, noCalifican = 0) {
  const numero = (campo: string) => { const x = r.respuestas.find((y) => y.campo === campo)?.valor; return typeof x === 'number' ? x : null; };
  const [logradas, calendarios] = [numero('agendas_logradas'), numero('calendarios_enviados')];
  const numeros = r.respuestas.filter((x) => x.tipo === 'numero').map((x) => `${emoji(x.campo)} ${x.etiqueta}: ${x.valor ?? 'SIN DATO'}${
    x.campo === 'agendas_logradas' && logradas !== null && calendarios ? ` (${Math.round((100 * logradas) / calendarios)} % de los calendarios)` : ''}`);
  // Si no entra todo en un mensaje de Discord, se acorta el texto más largo y no los números
  const textos = r.respuestas.filter((x) => x.tipo === 'texto' && limpio(x.valor)).map((x) => `${emoji(x.campo)} ${x.etiqueta} ${corto(limpio(x.valor), 700)}`);
  const L = [`📊 **EOD · ${corto(limpio(r.setter_nombre), 60)} · ${diaLargo(r.fecha)}**`, ...numeros,
    ...(agendasCrm !== null ? [`🗂️ Agendas en el CRM ese día (todo el equipo): ${agendasCrm}${noCalifican ? ` (${noCalifican} no ${noCalifican === 1 ? 'calificó' : 'calificaron'})` : ''}`] : []), ...textos];
  return { username: corto(`Reportes · ${marca}`, 80), allowed_mentions: { parse: [] as string[] }, content: corto(L.join('\n'), 1900) };
}

export interface Dependencias {
  quienLlama: (token: string) => Promise<string | null>;
  /** El EOD si quien llama puede verlo (es su setter o administra), con las agendas del CRM de ese día. */
  leer: (reporteId: string, llamador: string) => Promise<{ eod: Eod; agendas_crm: number | null; agendas_no_califican?: number } | null>;
  url: () => string | undefined;
  marca: string;
  enviar?: typeof enviar;
}

export function crearManejador(d: Dependencias) {
  return async function manejar(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method !== 'POST') return json({ error: 'Solo POST' }, 405);
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const llamador = token ? await d.quienLlama(token) : null;
    if (!llamador) return json({ error: 'Inicia sesión de nuevo.' }, 401);
    const p = ((await req.json().catch(() => null)) ?? {}) as { reporte_id?: string };
    if (!UUID.test(String(p.reporte_id ?? ''))) return json({ error: 'Falta el cierre del día.' }, 400);
    const datos = await d.leer(String(p.reporte_id), llamador);
    if (!datos) return json({ error: 'No encontré ese cierre o no es tuyo.' }, 404);
    const url = d.url();
    if (!url) return json({ ok: true, enviado: false, motivo: 'Discord no está configurado (falta DISCORD_REPORTES_URL).' });
    if (!urlValida(url)) return json({ ok: true, enviado: false, motivo: 'DISCORD_REPORTES_URL no es un webhook de Discord.' });
    const problema = await (d.enviar ?? enviar)(url, mensajeEod(datos.eod, datos.agendas_crm, d.marca, datos.agendas_no_califican));
    return json(problema ? { ok: true, enviado: false, motivo: problema } : { ok: true, enviado: true });
  };
}
