// El embudo de setting: las 8 fases de la OSS (módulo «cierre_etapas») contra su estándar, y la gente que hace falta para cobrar una cifra.
// Lógica pura: la usan la web y las pruebas. Los números de cada fase los suma fn_embudo; el estándar sale de cliente.json → metas.tasas_setting.

/** Las fases en orden: la columna del cierre del día y cómo se llama en el embudo. */
export const FASES = [
  ['oss_1_apertura_fria', 'Apertura'], ['oss_2_segmentacion', 'Segmentación'], ['oss_3_discovery', 'Discovery'], ['oss_4_cuali', 'Cuali'],
  ['oss_5_compromiso', 'Compromiso'], ['oss_6_offer_vehiculo', 'Offer'], ['oss_7_cta_agenda_precios', 'Calendario'], ['oss_8_setter_confirma_agenda', 'Agenda'],
] as const;
export const esFase = (campo: string) => FASES.some(([c]) => c === campo);

export interface Fase {
  titulo: string; valor: number | null;
  /** Qué parte de la fase anterior llegó a esta, y qué parte debería llegar. */
  tasa: number | null; objetivo: number | null;
  /** A cuántos puntos quedó del estándar: negativo si no llega. */
  pts: number | null;
  /** Tiene más gente que la fase anterior: está mal contada, así que no lleva porcentaje. */
  alReves: boolean;
}

/** Lo que pasó de verdad. Sin dato, o con la fase anterior en cero, no hay tasa: SIN DATO nunca es 0 %. */
export function embudoReal(datos: Record<string, unknown>, tasas: readonly number[]): Fase[] {
  const valores = FASES.map(([campo]) => (typeof datos[campo] === 'number' ? datos[campo] as number : null));
  return FASES.map(([, titulo], i) => {
    const valor = valores[i];
    const antes = i ? valores[i - 1] : null;
    const objetivo = i ? tasas[i - 1] : null;
    const alReves = valor !== null && antes !== null && valor > antes;
    const tasa = valor === null || !antes || alReves ? null : valor / antes;
    return { titulo, valor, tasa, objetivo, pts: tasa === null || objetivo === null ? null : Math.round((tasa - objetivo) * 1000) / 10, alReves };
  });
}

export interface Supuestos { cash: number | null; ticket: number | null; show_up: number | null; tasa_cierre: number | null }
export interface Ideal { fases: number[]; asistencias: number; cierres: number }

/** Hacia arriba, porque no hay media persona. El margen evita que un redondeo de la computadora (10,000000000000002) sume una de más. */
const enteros = (n: number) => Math.ceil(n - 1e-9);

/** Desde el cash hacia atrás: cierres, asistencias, agendas y así hasta las aperturas. Si falta un supuesto no hay ideal. */
export function embudoIdeal({ cash, ticket, show_up, tasa_cierre }: Supuestos, tasas: readonly number[]): Ideal | null {
  if (!cash || !ticket || !show_up || !tasa_cierre) return null;
  const cierres = enteros(cash / ticket);
  const asistencias = enteros(cierres / tasa_cierre);
  const fases = [enteros(asistencias / show_up)];
  for (const t of [...tasas].reverse()) fases.unshift(enteros(fases[0] / t));
  return { fases, asistencias, cierres };
}

/** «10.000», «10,000», «10k», «10 mil» o «€ 10.000,50» → número. Lo que se puede leer de dos formas devuelve null: con plata no se adivina. */
export function leerMonto(texto: string): number | null {
  const m = /^(?:[a-z]{0,3}\s?[$€£/]?\.?\s*)?(\d[\d.,\s]*?)\s*(k|mil)?\b\s*(?:€|\$|£|euros|soles|d[oó]lares|[a-z]{3})?$/.exec(texto.trim().toLowerCase());
  if (!m) return null;
  const [, n, miles] = m;
  const suelto = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(n);
  const agrupado = /^[1-9]\d{0,2}([.,\s])\d{3}(?:\1\d{3})*(?:(?!\1)[.,]\d{1,2})?$/.exec(n);
  let v: number;
  if (suelto) v = Number(`${suelto[1]}.${suelto[2] ?? 0}`) * (miles ? 1000 : 1);
  else if (agrupado && !miles) v = Number(n.split(agrupado[1]).join('').replace(',', '.'));
  else return null;
  return v > 0 ? v : null;
}

/** «80», «80 %» o «33,5» → 0,8 y 0,335. Va de 1 a 100: «0,8» puede ser 80 % u 0,8 %, así que no vale. */
export function leerPct(texto: string): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%?$/.exec(texto.trim());
  const v = m ? Number(`${m[1]}.${m[2] ?? 0}`) : 0;
  return v >= 1 && v <= 100 ? Math.round(v * 100) / 1e4 : null;
}
