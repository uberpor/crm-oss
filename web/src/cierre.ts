// El cierre del día: qué pregunta este CRM (fn_preguntas_cierre) y cómo se lee lo guardado. Lógica pura: la usan la web y las pruebas.
export interface Pregunta {
  campo: string; etiqueta: string; corta: string; tipo: 'numero' | 'texto'; ayuda: string | null;
  puede_faltar: boolean; maximo: number; se_suma: boolean; en_embudo: boolean;
}
export type Dato = number | string | null;
export interface Reporte { id: string; fecha: string; setter_id: string; setter_nombre: string; nota: string | null; guardado_el: string; [campo: string]: Dato }

/** Lo que se guardó para una pregunta. null = SIN DATO. La idea para agendar más, antes, se escribía en «nota». */
export const valorDe = (r: Reporte, campo: string): Dato => r[campo] ?? (campo === 'idea_mas_agendas' ? r.nota : null);

/** El formulario con lo ya guardado (o vacío): siempre textos, para que un vacío nunca pase por cero. */
export const formulario = (preguntas: Pregunta[], r?: Reporte): Record<string, string> =>
  Object.fromEntries(preguntas.map((q) => [q.campo, r ? String(valorDe(r, q.campo) ?? '') : '']));

/** El total de una columna. null si no se suma (no diría nada) o si nadie cargó el dato. */
export function totalDe(q: Pregunta, reportes: Reporte[]): number | null {
  if (q.tipo !== 'numero' || !q.se_suma) return null;
  const hay = reportes.map((r) => valorDe(r, q.campo)).filter((v): v is number => typeof v === 'number');
  return hay.length ? hay.reduce((a, b) => a + b, 0) : null;
}
