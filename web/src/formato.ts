// Fechas y plata (funciones puras, sin navegador: se prueban en tests/web).
// Todo sale en la zona horaria del NEGOCIO, esté donde esté la persona, y respeta el cambio de hora.
import { CLIENTE } from './cliente.ts';

export interface Region { zona_horaria: string; idioma: string; simbolo: string; decimales: number }

export function crearFormato({ zona_horaria: zona, idioma, simbolo, decimales }: Region) {
  const lector = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const partes = (d: Date) => Object.fromEntries(lector.formatToParts(d).map((p) => [p.type, p.value])) as Record<string, string>;
  const conZona = (opciones: Intl.DateTimeFormatOptions, d: Date, timeZone = zona) =>
    new Intl.DateTimeFormat(idioma, { timeZone, ...opciones }).format(d);
  /** Minutos que la zona está adelante de UTC en ese instante (cambia con el horario de verano). */
  const desfase = (ts: number) => {
    const p = partes(new Date(ts));
    return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ts / 60e3) * 60e3) / 60e3);
  };

  function diaLocal(ts: string | Date): string {
    const p = partes(new Date(ts));
    return `${p.year}-${p.month}-${p.day}`;
  }
  const hoyLocal = () => diaLocal(new Date());

  /** "2026-11-24" → "24/11/2026" (o con día de la semana). Un día suelto no se corre por la zona horaria. */
  function fecha(f?: string | null, largo = false): string {
    if (!f) return '—';
    const suelto = f.length <= 10;
    return conZona(largo ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' } : { day: '2-digit', month: '2-digit', year: 'numeric' },
      new Date(suelto ? `${f}T12:00:00Z` : f), suelto ? 'UTC' : zona);
  }
  const fechaHora = (ts?: string | null) => (!ts ? '—'
    : conZona({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, new Date(ts)));
  /** "miércoles 23 de diciembre", en la hora del negocio (para los mensajes al lead). */
  const diaLargo = (ts?: string | null) => (!ts ? '—'
    : conZona({ weekday: 'long', day: 'numeric', month: 'long' }, new Date(ts)).replace(/,/g, ''));
  /** "23/12", en la hora del negocio. */
  const diaCorto = (ts?: string | null) => (!ts ? '—' : conZona({ day: '2-digit', month: '2-digit' }, new Date(ts)));
  const hora = (ts?: string | null) => (!ts ? '—' : conZona({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, new Date(ts)));
  function nombreMes(mes: string): string {
    const t = conZona({ month: 'long', year: 'numeric' }, new Date(`${mes.slice(0, 7)}-15T00:00:00Z`), 'UTC');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  /** timestamptz → valor para <input type="datetime-local"> en la hora del negocio. */
  function aInputLocal(ts?: string | null): string {
    if (!ts) return '';
    const p = partes(new Date(ts));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  }
  /** Valor de <input type="datetime-local"> (hora del negocio) → instante exacto en ISO. */
  function deInputLocal(v: string): string | null {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
    const base = Date.parse(`${v}:00Z`);
    if (Number.isNaN(base)) return null;
    const primero = base - desfase(base) * 60e3;
    return new Date(base - desfase(primero) * 60e3).toISOString();
  }

  const factor = 10 ** decimales;
  const fmt = new Intl.NumberFormat(idioma, { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
  const fmt0 = new Intl.NumberFormat(idioma, { maximumFractionDigits: 0 });
  /** Monto con el símbolo del cliente, por ejemplo «US$ 1,234.50» (vacío = SIN DATO, nunca cero). */
  function dinero(n?: number | string | null, corto = false): string {
    if (n === null || n === undefined || n === '') return 'SIN DATO';
    const v = Number(n);
    if (!Number.isFinite(v)) return 'SIN DATO';
    return `${v < 0 ? '−' : ''}${simbolo} ${(corto && Math.abs(v) >= 1000 && Number.isInteger(v) ? fmt0 : fmt).format(Math.abs(v))}`;
  }
  const pct = (n?: number | string | null) => (n === null || n === undefined ? 'SIN DATO'
    : new Intl.NumberFormat(idioma, { style: 'percent', maximumFractionDigits: 1 }).format(Number(n)));
  const num = (n?: number | string | null) => (n === null || n === undefined ? 'SIN DATO' : new Intl.NumberFormat(idioma).format(Number(n)));
  const redondear = (n: number) => Math.round(n * factor) / factor;
  /** Reparte un total en N cuotas iguales; lo que sobra va a la última. La suma siempre es exacta. */
  function repartir(total: number, n: number): number[] {
    const unidades = Math.round(total * factor);
    const base = Math.floor(unidades / n);
    return Array.from({ length: n }, (_, i) => (i === n - 1 ? unidades - base * (n - 1) : base) / factor);
  }
  return { diaLocal, hoyLocal, fecha, fechaHora, diaLargo, diaCorto, hora, nombreMes, aInputLocal, deInputLocal, dinero, pct, num, redondear, repartir };
}

export const { diaLocal, hoyLocal, fecha, fechaHora, diaLargo, diaCorto, hora, nombreMes, aInputLocal, deInputLocal, dinero, pct, num, redondear, repartir } =
  crearFormato(CLIENTE);

export function sumarDias(f: string, dias: number): string {
  const d = new Date(`${f}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
export function inicioMes(f = hoyLocal()): string { return f.slice(0, 8) + '01'; }
export function finMes(f = hoyLocal()): string {
  const [a, m] = f.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}
export function sumarMeses(mes: string, n: number): string {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 10);
}

/** Una celda del CSV. Un texto que empieza con = + - o @ Excel lo ejecuta como fórmula: va con un apóstrofo delante (los números no). */
export function celdaCsv(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  const t = /^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s.,]+$/.test(s) ? `'${s}` : s;
  return /[",;\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/**
 * Las comisiones que vale la pena mostrar. Una persona con dos reglas (de todo y como setter, por ejemplo) sale dos veces; la que está
 * en 0 % y no movió nada en el período solo confunde. Si ese período tuvo comisión o descuento con otro %, sigue saliendo.
 * La regla se ve siempre en Ajustes → Comisión.
 */
export const comisionesVisibles = <T extends { pct_vigente: number | null; comision_cobros: number; comision_descontada: number }>(comisiones: T[]) =>
  comisiones.filter((c) => Number(c.pct_vigente ?? 0) !== 0 || Number(c.comision_cobros) !== 0 || Number(c.comision_descontada) !== 0);
