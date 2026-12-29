// La hora de la llamada para el lead, en la zona en la que reservó. Este archivo está igual en web/src/zona.ts y en
// supabase/functions/_shared/zona.ts (lo revisa una prueba): si cambias uno, cambia el otro.

export interface HoraLead { lugar: string; dia: string; fecha: string; hora: string; distinta: boolean }

/** «Europe/Madrid» → «España»; «America/New_York» → «Nueva York». Si no hay nombre en español, la ciudad de la zona. */
function lugarDe(zona: string, d: Date): string {
  const t = new Intl.DateTimeFormat('es-419', { timeZone: zona, timeZoneName: 'shortGeneric' }).formatToParts(d)
    .find((p) => p.type === 'timeZoneName')?.value ?? '';
  return t.startsWith('hora de ') ? t.slice(8) : (zona.split('/').pop() ?? zona).replaceAll('_', ' ');
}

/** null si no se sabe la zona (SIN DATO) o si no se entiende. «distinta»: para el lead no es la misma hora que para el negocio. */
export function horaLead(inicio: string | null | undefined, zona: string | null | undefined, zonaNegocio: string): HoraLead | null {
  const d = new Date(inicio ?? '');
  if (!zona || Number.isNaN(d.getTime())) return null;
  try {
    const en = (timeZone: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es', { timeZone, ...o }).format(d);
    const completa: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
    return {
      lugar: lugarDe(zona, d),
      dia: en(zona, { weekday: 'long', day: 'numeric', month: 'long' }).replace(/,/g, ''),
      fecha: en(zona, { day: '2-digit', month: '2-digit' }),
      hora: en(zona, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      distinta: en(zona, completa) !== en(zonaNegocio, completa),
    };
  } catch {
    return null; // zona desconocida para este navegador
  }
}
