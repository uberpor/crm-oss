// El embudo del mes: todo el equipo ve los mismos números (lógica pura: la usan la web y las pruebas). Los números los calcula fn_embudo.

export interface DatosEmbudo {
  conversaciones_nuevas: number | null; dias_reportados: number; dias_con_conversaciones: number; calendarios_enviados: number | null; agendas: number; reagendas: number;
  /** De esas agendas, cuántas se descalificaron antes de la llamada. */
  agendas_no_califican?: number | null;
  asistencias: number; no_show: number; cierres: number; show_rate: number | null; cierre_sobre_asistencias: number | null;
  /** La base de las metas: de fábrica, las conversaciones nuevas. */
  conversaciones?: number | null;
}
/** Lo que hace falta saber de cada pregunta del cierre (fn_preguntas_cierre). */
export interface PreguntaEmbudo { campo: string; etiqueta: string; en_embudo: boolean }
export type Parte = 'agendar' | 'cerrar';
export interface Paso { parte: Parte; titulo: string; valor: number | null; tasa: number | null; de: string; extra?: string; flojo?: boolean }

/** De quién depende cada mitad del embudo. Quien dirige responde por las dos, así que no se le marca ninguna. */
export const PARTES: [Parte, string][] = [['agendar', 'Conseguir la llamada'], ['cerrar', 'Cerrar la venta']];
export const parteDe = (rol: string): Parte | null => (rol === 'setter' ? 'agendar' : rol === 'closer' ? 'cerrar' : null);

/** «2 no calificaron», o nada si no hubo ninguna. */
export const noCalificaron = (n?: number | null) => (n ? `${n} no ${n === 1 ? 'calificó' : 'calificaron'}` : undefined);

const entre = (a: number, b: number | null) => (b ? a / b : null);

/** Cada paso se compara con el anterior, no con el número más grande: si no, los cierres siempre se ven como un puntito. */
export function pasosDelEmbudo(e: DatosEmbudo, preguntas?: PreguntaEmbudo[] | null): Paso[] {
  // Si a algunos días les falta el dato, los calendarios de todos contra las conversaciones de algunos daría un porcentaje falso
  const completas = e.dias_con_conversaciones === e.dias_reportados;
  // Los pasos que este CRM agrega al cierre del día: cuentan lo que hay en cada etapa, no cuántas pasaron de la anterior, así que van sin porcentaje
  const datos = e as unknown as Record<string, number | null | undefined>;
  const propios = (preguntas ?? []).filter((q) => q.en_embudo).map((q): Paso => ({ parte: 'agendar', titulo: q.etiqueta, valor: datos[q.campo] ?? null, tasa: null, de: '' }));
  // Si este CRM ya no pregunta los calendarios, ese paso solo aparece en los meses que sí lo tienen
  const calendarios = !preguntas || preguntas.some((q) => q.campo === 'calendarios_enviados') || e.calendarios_enviados !== null;
  return [
    { parte: 'agendar', titulo: 'Conversaciones nuevas', valor: e.conversaciones_nuevas, tasa: null, de: '', extra: e.dias_reportados ? `en ${e.dias_con_conversaciones} de ${e.dias_reportados} días reportados` : 'sin cierres del día' },
    ...propios,
    ...(calendarios ? [{ parte: 'agendar', titulo: 'Calendarios enviados', valor: e.calendarios_enviados, tasa: e.calendarios_enviados === null || !completas ? null : entre(e.calendarios_enviados, e.conversaciones_nuevas), de: 'de las conversaciones' } as Paso] : []),
    { parte: 'agendar', titulo: 'Agendas', valor: e.agendas, tasa: calendarios ? entre(e.agendas, e.calendarios_enviados) : completas ? entre(e.agendas, e.conversaciones_nuevas) : null, de: calendarios ? 'de los calendarios' : 'de las conversaciones', extra: [noCalificaron(e.agendas_no_califican), e.reagendas ? `${e.reagendas} se reagendaron` : ''].filter(Boolean).join(', ') || undefined },
    { parte: 'cerrar', titulo: 'Asistieron', valor: e.asistencias, tasa: e.show_rate, de: 'de show-up', extra: e.no_show ? `${e.no_show} no-show` : undefined, flojo: e.show_rate !== null && e.show_rate < 0.6 },
    { parte: 'cerrar', titulo: 'Cierres', valor: e.cierres, tasa: e.cierre_sobre_asistencias, de: 'de los que asistieron' },
  ];
}

export interface Metas { conversaciones_dia: number | null; tasa_agenda: number | null; show_up: number | null; tasa_cierre: number | null }
export interface Meta { titulo: string; valor: number | null; meta: number | null; en: 'numero' | 'porcentaje'; detalle: string }

/** El mes contra los objetivos de cliente.json → metas. Sin dato o sin objetivo queda null (SIN DATO), nunca en cero. */
export function metasDelMes(e: DatosEmbudo, m: Metas): Meta[] {
  const convos = e.conversaciones ?? null;
  const dias = e.dias_reportados;
  return [
    { titulo: 'Conversaciones por día', en: 'numero', meta: m.conversaciones_dia, valor: convos === null || !dias ? null : Math.round((convos / dias) * 10) / 10,
      detalle: `${convos ?? 'sin'} conversaciones en ${dias} ${dias === 1 ? 'día reportado' : 'días reportados'}` },
    { titulo: 'Tasa de agenda', en: 'porcentaje', meta: m.tasa_agenda, valor: entre(e.agendas, convos), detalle: `${e.agendas} agendas de ${convos ?? 'SIN DATO'} conversaciones` },
    { titulo: 'Show-up', en: 'porcentaje', meta: m.show_up, valor: e.show_rate, detalle: `${e.asistencias} de ${e.asistencias + e.no_show} con resultado` },
    { titulo: 'Tasa de cierre', en: 'porcentaje', meta: m.tasa_cierre, valor: e.cierre_sobre_asistencias, detalle: `${e.cierres} cierres de ${e.asistencias} que asistieron` },
  ];
}
