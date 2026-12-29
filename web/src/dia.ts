// El día de trabajo, en orden de hora (lógica pura: la usan la web y las pruebas).

export interface LlamadaDelDia { inicio: string; duracion_min: number; estado: string }
export type Momento = 'por_venir' | 'en_curso' | 'pasada';

/** En qué momento está una llamada, según su hora y su duración. No mira si ya tiene resultado. */
export function momento(l: LlamadaDelDia, ahora = Date.now()): Momento {
  const inicio = new Date(l.inicio).getTime();
  if (inicio > ahora) return 'por_venir';
  return inicio + l.duracion_min * 60e3 > ahora ? 'en_curso' : 'pasada';
}

/** Cuánto falta para una hora: «En 40 min», «En 2 h 10 min». */
export function cuantoFalta(inicio: string, ahora = Date.now()): string {
  const min = Math.ceil((new Date(inicio).getTime() - ahora) / 60e3);
  if (min <= 0) return 'En curso';
  if (min < 60) return `En ${min} min`;
  const resto = min % 60;
  return `En ${Math.floor(min / 60)} h${resto ? ` ${resto} min` : ''}`;
}

/** Parte el día en lo que ya pasó, la llamada que toca (la que está en curso o la próxima agendada) y lo que viene después. */
export function partirDia<T extends LlamadaDelDia>(llamadas: T[], ahora = Date.now()): { antes: T[]; siguiente: T | null; despues: T[] } {
  const orden = [...llamadas].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const siguiente = orden.find((l) => l.estado === 'agendada' && momento(l, ahora) !== 'pasada') ?? null;
  const resto = orden.filter((l) => l !== siguiente);
  return {
    antes: resto.filter((l) => momento(l, ahora) !== 'por_venir'),
    siguiente,
    despues: resto.filter((l) => momento(l, ahora) === 'por_venir'),
  };
}

const cuantos = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios.replace('{n}', String(n)));

/** El día en una o dos frases, para entenderlo sin leer la lista. */
export function resumenDelDia(d: { quedan: number; sinResultado: number; ventasSinRegistrar?: number; cobros?: number }): string {
  const pendientes = [
    d.sinResultado ? cuantos(d.sinResultado, 'cargar 1 resultado', 'cargar {n} resultados') : '',
    d.ventasSinRegistrar ? cuantos(d.ventasSinRegistrar, 'registrar 1 venta', 'registrar {n} ventas') : '',
    d.cobros ? cuantos(d.cobros, 'cobrar 1 cuota', 'cobrar {n} cuotas') : '',
  ].filter(Boolean);
  const lista = pendientes.length > 1 ? `${pendientes.slice(0, -1).join(', ')} y ${pendientes.at(-1)}` : pendientes[0];
  const llamadas = d.quedan ? cuantos(d.quedan, 'Queda 1 llamada hoy.', 'Quedan {n} llamadas hoy.') : 'No quedan llamadas hoy.';
  return lista ? `${llamadas} Falta ${lista}.` : llamadas;
}
