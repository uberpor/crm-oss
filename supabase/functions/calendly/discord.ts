// Aviso a Discord de cada agenda, reprogramación o cancelación que entra por Calendly (lógica pura: la usan la
// función web y las pruebas). El triage lo hace el setter con este aviso: las respuestas de riesgo salen marcadas.
// Secreto: DISCORD_WEBHOOK_URL (Discord → el canal → Editar canal → Integraciones → Webhooks → Copiar URL).
// Lleva el WhatsApp y el Instagram para que el setter actúe sin abrir el CRM; el correo no, porque no lo necesita.
import { horaLead } from '../_shared/zona.ts';

export type Respuesta = { question?: string; answer?: string; position?: number };
export type Config = { marca: string; presupuesto_minimo?: number | null; simbolo?: string; zona_horaria?: string };
/** Lo que calculó el CRM con sus reglas (Ajustes → Scoring). Sin esto, el aviso usa las marcas generales de abajo. */
export type Puntaje = { nivel: string; alertas: string[] };

// Con «[texto](dirección)» Discord esconde la dirección detrás del texto: lo que escribe un lead no puede armar un link disfrazado
const limpio = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim().replace(/[\\[\]]/g, '\\$&');
const corto = (t: string, max: number) => (t.length > max ? t.slice(0, max - 1) + '…' : t);
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Los montos que aparecen en una respuesta: «1.500», «1,500», «1500», «2k», «Entre 500 y 1000 €». */
export function montos(texto: string): number[] {
  const r: number[] = [];
  for (const m of sinAcentos(texto).matchAll(/(\d{1,3}(?:[.,\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|mil)?/g)) {
    let n = /[.,\s]\d{3}$/.test(m[1]) && !/^\d+[.,]\d{1,2}$/.test(m[1]) ? Number(m[1].replace(/[.,\s]/g, '')) : Number(m[1].replace(',', '.'));
    if (m[2]) n *= 1000;
    if (Number.isFinite(n)) r.push(n);
  }
  return r;
}

/** Las respuestas de riesgo para el triage (Nicolás, 4 y 10 de diciembre de 2026, proceso 07 de OSS). */
export function marcas(respuestas: Respuesta[], cfg: Config): string[] {
  const r: string[] = [];
  for (const { question, answer } of respuestas) {
    const p = sinAcentos(limpio(question));
    const a = sinAcentos(limpio(answer));
    if (!a) continue;
    if (/urgen|cuando quieres empezar/.test(p) && /solo estoy mirando|no es [a-z ]{0,12}(prioridad|urgente)|no (tan |muy )?urgente|no (tengo|hay) (apuro|prisa|urgencia)|no estoy apurad|sin (apuro|prisa)|mas adelante|no por ahora/.test(a)) {
      r.push(`Poca urgencia: «${corto(limpio(answer), 80)}»`);
    }
    if (/(decision|decidir|alguien mas)/.test(p) && /^(si|sí)\b/.test(a) && (/\bno (puede|entra|participa|estara)/.test(a) || !/entra|participa|estara|se suma|se une|conecta/.test(a))) {
      r.push(`Decide con alguien más que no entra a la llamada: «${corto(limpio(answer), 80)}»`);
    }
    const minimo = cfg.presupuesto_minimo;
    if (minimo && /invert|presupuesto|inversion/.test(p)) {
      const ns = montos(a);
      if (ns.length && Math.max(...ns) < minimo) {
        r.push(`Presupuesto por debajo del mínimo (${cfg.simbolo ?? ''}${minimo.toLocaleString('es')}): «${corto(limpio(answer), 80)}»`);
      }
    }
  }
  return r;
}

// Formato de los avisos que Nicolás ya usa con Make (canal #agendas, 11/12/2026): una línea con emoji por dato.
const ETIQUETAS: [RegExp, string][] = [
  [/dedica|ocupacion|trabajas/, '💼 Se dedica a'],
  [/genera|gana|factura|ingres/, '💰 Gana al mes'],
  [/objetivo|meta/, '🎯 Objetivo'],
  [/invert|presupuesto|inversion/, '💵 Puede invertir'],
  [/urgen|prioridad/, '🔥 Prioridad'],
  [/decision|decidir|alguien mas|socio|pareja/, '🤝 Decide con alguien más'],
  [/frena|problema|obstaculo|impide/, '⚠️ Mayor problema'],
];
const CONTACTO = /instagram|whats|telefono|celular|numero|correo|e-?mail/;
const MAX = 1900; // Discord acepta hasta 2000 caracteres por mensaje

/** El cuerpo del webhook de Discord, o null si ese resultado no lleva aviso (repetidos, ignorados). Lo que no entró al CRM también avisa. */
export function mensaje(evento: string, p: Record<string, any>, resultado: string, cfg: Config, puntaje?: Puntaje | null) {
  const tipo = /^agendada/.test(resultado) ? 'agendo' : /^reagendada/.test(resultado) ? 'reprogramo'
    : /^cancelada/.test(resultado) ? 'cancelo' : /^error: /.test(resultado) ? 'fallo' : null;
  if (!tipo) return null;
  const nombre = corto(limpio(p.name) || limpio([p.first_name, p.last_name].filter(Boolean).join(' ')) || 'Sin nombre', 100);
  const respuestas: Respuesta[] = (Array.isArray(p.questions_and_answers) ? p.questions_and_answers : [])
    .slice().sort((a: Respuesta, b: Respuesta) => (a.position ?? 0) - (b.position ?? 0));
  const de = (re: RegExp) => limpio(respuestas.find((q) => re.test(sinAcentos(limpio(q.question))))?.answer);
  const ig = de(/instagram/);
  const wsp = limpio(p.text_reminder_number) || de(/whats|telefono|celular|numero/);
  const inicio = Date.parse(p?.scheduled_event?.start_time ?? '');
  // <t:…> lo muestra Discord en la hora de quien lo lee
  const cuando = Number.isFinite(inicio) ? `<t:${Math.floor(inicio / 1000)}:F> (<t:${Math.floor(inicio / 1000)}:R>)` : 'Sin hora';

  const agenda = String(p.uri ?? '').startsWith('https://cal.com/') ? 'Cal.com' : 'Calendly';

  const L: string[] = [];
  if (tipo === 'agendo') {
    const m = puntaje ? puntaje.alertas.map((x) => corto(limpio(x), 120)) : marcas(respuestas, cfg);
    L.push(m.length ? `🔴 **Nueva agenda · ${m.length} alerta${m.length > 1 ? 's' : ''}**` : '📅 **Nueva agenda**');
    if (puntaje) L.push(`📊 Nivel: ${puntaje.nivel === 'frio' ? 'Frío' : puntaje.nivel}`);
    if (m.length) L.push('🚨 **Revisar antes de pasarlo al closer:**', ...m.map((x) => `• ${x}`), '');
  } else if (tipo === 'reprogramo') {
    L.push('🔁 **Reprogramó**');
    if (/reservó otra vez/.test(resultado)) L.push(`⚠️ Reservó otra vez sin cancelar la anterior: cancela la vieja en ${agenda}.`);
  } else if (tipo === 'fallo') {
    L.push(`🚨 **Una ${evento === 'invitee.canceled' ? 'cancelación' : 'reserva'} NO entró al CRM**`,
           `Cárgala a mano en Llamadas. Motivo: ${corto(limpio(resultado.replace(/^error: /, '')), 300)}`);
  } else {
    L.push('❌ **Canceló**');
  }
  L.push(`👤 ${nombre}`, `🕐 ${cuando}`);
  // La hora de arriba cambia según quién la lee; esta es fija: la del lead, en la zona en la que reservó.
  const suya = horaLead(p?.scheduled_event?.start_time, p.timezone, cfg.zona_horaria ?? 'UTC');
  L.push(suya ? `🌎 Agendó desde: ${suya.lugar} · allá es ${suya.dia}, ${suya.hora}` : '🌎 Agendó desde: SIN DATO');
  if (tipo === 'cancelo') {
    const motivo = limpio(p?.cancellation?.reason);
    if (motivo) L.push(`💬 Motivo: ${corto(motivo, 300)}`);
  }
  L.push('');
  if (wsp) L.push(`📱 WhatsApp: ${corto(wsp, 40)}`);
  if (ig) L.push(`📸 Instagram: ${corto(ig, 60)}`);
  if (tipo === 'agendo') {
    const resto = respuestas.filter((q) => limpio(q.answer) && !CONTACTO.test(sinAcentos(limpio(q.question))));
    if (resto.length) L.push('');
    for (const q of resto) {
      const pq = sinAcentos(limpio(q.question));
      const etiqueta = ETIQUETAS.find(([re]) => re.test(pq))?.[1] ?? `❓ ${corto(limpio(q.question), 120)}`;
      L.push(`${etiqueta}: ${corto(limpio(q.answer), 300)}`);
    }
  }
  return {
    username: corto(`Agendas · ${cfg.marca}`, 80),
    allowed_mentions: { parse: [] as string[] }, // lo que escribe el lead no puede avisar a @everyone ni a nadie
    content: corto(L.join('\n').replace(/\n{3,}/g, '\n\n').trim(), MAX),
  };
}

export const urlValida = (u: string | undefined) =>
  !!u && /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(u.trim());

/** Manda el aviso. Nunca lanza: devuelve el problema (para el registro de la función) o null. */
export async function enviar(url: string, cuerpo: unknown, f: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await f(url.trim(), { method: 'POST', headers: { 'content-type': 'application/json' },
                                    body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(5000) });
    return r.ok ? null : `Discord respondió ${r.status}`;
  } catch (e) {
    return `No se pudo avisar a Discord: ${(e as Error)?.name ?? 'error'}`;
  }
}
