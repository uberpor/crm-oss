// El resultado de una llamada en una sola pregunta (lógica pura: la usan la web y las pruebas).
// La base guarda qué pasó con la llamada (estado) y, si asistió, en qué quedó (resultado).
// «No califica» es que se descalificó antes de la llamada: queda cancelada con calificado = false y no cuenta como asistencia.
// Quien llegó y no calificaba es «No compró» con «¿Calificaba?: No».
import type { EstadoLlamada, Resultado } from './lib';

export type Respuesta = 'compro' | 'piensa' | 'no_compro' | 'no_califica' | 'no_se_presento' | 'cancelo';
export const RESPUESTAS: Record<Respuesta, { texto: string; estado: 'asistio' | 'no_show' | 'cancelada'; resultado: Resultado | null }> = {
  compro: { texto: 'Compró', estado: 'asistio', resultado: 'venta' },
  piensa: { texto: 'Seguimiento', estado: 'asistio', resultado: 'seguimiento' },
  no_compro: { texto: 'No compró', estado: 'asistio', resultado: 'no_compra' },
  no_califica: { texto: 'No califica', estado: 'cancelada', resultado: null },
  no_se_presento: { texto: 'No se presentó', estado: 'no_show', resultado: null },
  cancelo: { texto: 'Canceló', estado: 'cancelada', resultado: null },
};

interface Guardada {
  estado: EstadoLlamada; resultado: Resultado | null; calificado: boolean | null; objecion_principal: string | null; sena: number | null; nota_resultado: string | null;
}
export interface FormularioResultado { respuesta: Respuesta; califica: boolean; objecion: string; sena: string; grabacion: string; nota: string; motivo: string }

/** Se descalificó antes de la llamada. */
export const descalificada = (l: Pick<Guardada, 'estado' | 'calificado'>) => l.estado === 'cancelada' && l.calificado === false;
/** Un «No califica» de antes del 25/12/2026: cuenta como asistencia hasta que alguien elija qué pasó de verdad. */
export const noCalificaVieja = (l: Pick<Guardada, 'estado' | 'resultado'>) => l.estado === 'asistio' && l.resultado === 'no_califica';

/** Lo que ya estaba guardado. Una llamada sin resultado no trae nada marcado: así no se guarda un dato por descuido. */
export function respuestaGuardada(l: Pick<Guardada, 'estado' | 'resultado' | 'calificado'>): Respuesta | null {
  if (descalificada(l)) return 'no_califica';
  return (Object.keys(RESPUESTAS) as Respuesta[]).find((r) => r !== 'no_califica' && RESPUESTAS[r].estado === l.estado && RESPUESTAS[r].resultado === l.resultado) ?? null;
}

/** La nota guardada, separada del motivo que la base le agrega al descalificar («nota · Descalificada: motivo»). */
export function notaGuardada(l: Pick<Guardada, 'estado' | 'calificado' | 'nota_resultado'>) {
  const [, nota, motivo] = (descalificada(l) && /^(?:([\s\S]*?) · )?Descalificada: ([\s\S]*)$/.exec(l.nota_resultado ?? '')) || [null, l.nota_resultado, null];
  return { nota: nota ?? '', motivo: motivo ?? '' };
}

/** Qué se pregunta según la respuesta. La seña y la objeción que ya tenían un dato se siguen mostrando. */
export function preguntas(r: Respuesta | null, l: Pick<Guardada, 'objecion_principal' | 'sena'>) {
  const asistio = !!r && RESPUESTAS[r].estado === 'asistio';
  return {
    asistio,
    objecion: !!r && r !== 'no_califica' && (r === 'piensa' || r === 'no_compro' || !!l.objecion_principal),
    sena: asistio && (r === 'compro' || r === 'piensa' || !!l.sena),
    califica: asistio,
    grabacion: asistio, // sin llamada no hay grabación
    nota: !!r && r !== 'no_califica',
    motivo: r === 'no_califica',
  };
}

/** Qué función de la base se llama y con qué. Una grabación que no se ve no se manda, y la base conserva la que tenía. */
export function guardarResultado(id: string, f: FormularioResultado, l: Pick<Guardada, 'objecion_principal' | 'sena'>) {
  const { estado, resultado } = RESPUESTAS[f.respuesta];
  const ve = preguntas(f.respuesta, l);
  if (ve.motivo) {
    if (!f.motivo.trim()) throw new Error('Escribe por qué no califica.');
    return { fn: 'fn_descalificar_llamada', datos: { p_llamada_id: id, p_motivo: f.motivo.trim() }, resultado, sena: null };
  }
  const sena = ve.sena && f.sena ? Number(f.sena) : null;
  return {
    fn: 'fn_resultado_llamada', resultado, sena,
    datos: {
      p_llamada_id: id, p_estado: estado, p_resultado: resultado,
      p_calificado: ve.califica ? f.califica : null,
      p_objecion_principal: (ve.objecion && f.objecion.trim()) || null,
      p_grabacion_url: (ve.grabacion && f.grabacion.trim()) || null,
      p_sena: sena,
      p_nota: f.nota.trim() || null,
    },
  };
}
