// Lo que piensa la página Marketing (funciones puras, sin navegador: se prueban en tests/web).
import { sumarDias } from './formato.ts';

export type Fuente = 'meta' | 'windsor' | 'csv';
export const FUENTES: Record<Fuente, string> = { meta: 'Instagram (Meta)', windsor: 'Windsor', csv: 'CSV' };
export const TIPOS: Record<string, string> = { reel: 'Reel', carrusel: 'Carrusel', imagen: 'Imagen', video: 'Video', otro: 'Otro' };
type N = number | null;
export interface Trajo { comentaron: N; conversaron: N; agendaron: number; asistieron: number; ventas: number; cobrado: N }
export interface Contenido {
  id: string; codigo: string; tipo: string; titulo: string | null; permalink: string; publicado: string; palabra_clave: string | null; en_rango: boolean;
  fuente: Fuente | null; medido_el: string | null; edad: N; vistas: N; alcance: N; me_gusta: N; comentarios: N; guardados: N; compartidos: N;
  segundos_promedio: N; tasa_salto: N; mediana: N; base: 'misma_edad' | 'total' | null; comparadas: N; multiplo: N; vistas_periodo: N;
  total: Trajo | null; periodo: (Trajo & { personas: number }) | null;
}
export interface Palabra { palabra: string; usaron: number; sin_reel: number; primeras: number; conversaron: N; agendaron: number; asistieron: number; ventas: number; cobrado: N; reels: number }
export interface Comparacion { dias: number; eod: N; otra: N }
export interface Marketing {
  desde: string; hasta: string;
  embudo: {
    cuenta: { vistas: N; dias_vistas: number; seguidores: N; seguidores_nuevos: N; dias: number; fuentes: Fuente[] | null; medido_el: string | null };
    comentaron: N; recibieron: N; conversaron: N; agendas: N; agendas_no_califican?: N; asistencias: N; no_show: N; ventas: N; sin_resultado: N; cobrado: N;
    agendas_con_reel: number; ventas_con_reel: number; comparacion: { conversaciones: Comparacion; agendas: Comparacion };
    eod: { dias: number; conversaciones: N; dias_conversaciones: number; calendarios: N; agendas: N };
  };
  contenidos: Contenido[]; palabras: Palabra[];
  fuentes: {
    contenido: { fuente: Fuente; hecha_el: string; medido_el: string | null; piezas: number; detalle: string | null } | null; error: { fuente: Fuente; hecha_el: string; detalle: string } | null;
    manychat_desde: string | null; manychat_ultimo: string | null; eod_ultimo: string | null; reels_sin_cargar: number;
  };
}

/** Cómo va la conexión con Instagram (fn_metricas_estado). */
export interface EstadoMetricas {
  ultima_ok: string | null; fallo: { fuente: Fuente; hecha_el: string; detalle: string } | null;
  diaria: { programada_el: string; ultimo_el: string | null; sin_respuesta: boolean } | null;
  permiso: { conectada_el: string; vence_el: string | null; renovada_el: string | null; error: string | null; error_el: string | null } | null;
}
export type AvisoMetricas =
  | { tipo: 'permiso_vencido' | 'permiso_no_renueva'; grave: boolean; limite: string; seguro: boolean; detalle: string | null }
  | { tipo: 'sin_respuesta'; grave: true; desde: string }
  | { tipo: 'diaria_atrasada'; grave: true; desde: string | null };
const DIA = 86400e3;
/** Lo que hay que avisar de la conexión. El permiso se avisa con unos 25 días de margen: se intenta renovar desde 30 días antes. */
export function avisosMetricas(e: EstadoMetricas, ahora = Date.now()): AvisoMetricas[] {
  const r: AvisoMetricas[] = [];
  const p = e.permiso;
  if (p) {
    // Sin fecha conocida, lo máximo que puede durar son 60 días desde que se conectó
    const limite = p.vence_el ? Date.parse(p.vence_el) : Date.parse(p.conectada_el) + 60 * DIA;
    const base = { limite: new Date(limite).toISOString(), seguro: p.vence_el !== null, detalle: p.error };
    // Un permiso recién creado no se puede renovar hasta que pasen 24 horas: los primeros 3 días no es un problema
    if (limite <= ahora) r.push({ tipo: 'permiso_vencido', grave: true, ...base });
    else if (limite - ahora <= 25 * DIA || (!p.vence_el && p.error && ahora - Date.parse(p.conectada_el) > 3 * DIA)) r.push({ tipo: 'permiso_no_renueva', grave: limite - ahora <= 7 * DIA, ...base });
  }
  const d = e.diaria;
  if (d?.sin_respuesta && ahora - Date.parse(d.ultimo_el!) > 10 * 60e3) r.push({ tipo: 'sin_respuesta', grave: true, desde: d.ultimo_el! });
  else if (d && !e.fallo && ahora - Math.max(Date.parse(d.programada_el), e.ultima_ok ? Date.parse(e.ultima_ok) : 0) > 1.5 * DIA) r.push({ tipo: 'diaria_atrasada', grave: true, desde: e.ultima_ok });
  return r;
}

/** Lunes y domingo de la semana de ese día. */
export function semanaDe(f: string): [string, string] {
  const lunes = sumarDias(f, -((new Date(`${f}T12:00:00Z`).getUTCDay() + 6) % 7));
  return [lunes, sumarDias(lunes, 6)];
}
/** Días enteros que pasaron desde un momento. */
export const diasDesde = (ts: string, ahora = Date.now()) => Math.floor((ahora - Date.parse(ts)) / 86400e3);

/** Desde cuántas veces la mediana se dice que una pieza rindió. */
export const RINDIO = 1.5;
/** Días que hay que esperar antes de decir que una pieza no trajo agendas. */
export const TEMPRANO = 3;
/** Para decidir el domingo. Una pieza sin rastro nunca se presenta como «no trajo agendas»: eso no se sabe. */
export function resumir(m: Marketing) {
  const nuevas = m.contenidos.filter((c) => c.en_rango);
  const porMultiplo = (a: Contenido, b: Contenido) => (b.multiplo ?? 0) - (a.multiplo ?? 0);
  return {
    rindieron: nuevas.filter((c) => (c.multiplo ?? 0) >= RINDIO).sort(porMultiplo),
    trajeron: m.contenidos.filter((c) => c.periodo && (c.periodo.agendaron > 0 || c.periodo.ventas > 0))
      .sort((a, b) => b.periodo!.ventas - a.periodo!.ventas || b.periodo!.agendaron - a.periodo!.agendaron),
    sinAgendas: nuevas.filter((c) => (c.multiplo ?? 0) > 1 && (c.edad ?? 0) >= TEMPRANO && c.total && c.total.agendaron === 0).sort(porMultiplo),
    temprano: nuevas.filter((c) => c.edad !== null && c.edad < TEMPRANO),
    sinRastro: nuevas.filter((c) => !c.total),
    sinComparar: nuevas.filter((c) => c.multiplo === null),
  };
}

// ---------------------------------------------------------------- CSV
const limpio = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const COLUMNAS: Record<string, string[]> = {
  permalink: ['link', 'enlace', 'permalink', 'enlace permanente', 'url'],
  publicado_el: ['publicado', 'publicado el', 'fecha de publicacion', 'hora de publicacion', 'publish time', 'published'],
  fecha: ['fecha', 'date', 'dia'],
  tipo: ['tipo', 'tipo de publicacion', 'post type', 'type'],
  titulo: ['titulo', 'descripcion', 'description', 'title', 'caption'],
  palabra_clave: ['palabra', 'palabra clave', 'keyword'],
  vistas: ['vistas', 'visualizaciones', 'views', 'reproducciones'],
  alcance: ['alcance', 'reach'],
  me_gusta: ['me gusta', 'likes'],
  comentarios: ['comentarios', 'comments'],
  guardados: ['guardados', 'saves', 'saved', 'veces que se guardo'],
  compartidos: ['compartidos', 'veces compartido', 'veces que se compartio', 'shares'],
  segundos_promedio: ['segundos promedio', 'tiempo promedio seg'],
  tasa_salto: ['tasa de salto', 'tasa de salto por ciento', 'skip rate'],
  seguidores: ['seguidores', 'followers'],
  seguidores_nuevos: ['seguidores nuevos', 'new followers'],
};
export const PLANTILLA_CSV = ['Link', 'Publicado', 'Tipo', 'Título', 'Palabra clave', 'Vistas', 'Alcance', 'Me gusta', 'Comentarios', 'Guardados', 'Compartidos', 'Segundos promedio', 'Tasa de salto %'];
COLUMNAS.tasa_salto.push(limpio('Tasa de salto %'));

/** Parte un CSV en filas, con comillas y con coma, punto y coma o tabulador. */
export function partirCsv(texto: string): string[][] {
  const t = texto.replace(/^\uFEFF/, '');
  const primera = t.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].sort((a, b) => primera.split(b).length - primera.split(a).length)[0];
  const filas: string[][] = [];
  let fila: string[] = [], celda = '', dentro = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (dentro) {
      if (c !== '"') celda += c;
      else if (t[i + 1] === '"') { celda += '"'; i++; } else dentro = false;
    } else if (c === '"' && celda === '') dentro = true;
    else if (c === sep) { fila.push(celda); celda = ''; }
    else if (c === '\n') { fila.push(celda.replace(/\r$/, '')); filas.push(fila); fila = []; celda = ''; }
    else celda += c;
  }
  if (dentro) throw new Error('El archivo tiene unas comillas sin cerrar.');
  if (celda || fila.length) { fila.push(celda.replace(/\r$/, '')); filas.push(fila); }
  return filas.filter((f) => f.some((x) => x.trim()));
}

const VACIOS = /^(|-|—|n\/?a|sin dato|null)$/i;
/** Un número entero («12.345», «12,345» o «12345»). Vacío = null. Lo que no se entiende da undefined, nunca un cero. */
export function leerEntero(v: string): number | null | undefined {
  const t = v.trim();
  if (VACIOS.test(t)) return null;
  if (/^-?\d+$/.test(t)) return Number(t);
  return /^-?\d{1,3}([.,\s]\d{3})+$/.test(t) && new Set(t.match(/[.,\s]/g)).size === 1 ? Number(t.replace(/[.,\s]/g, '')) : undefined;
}
export function leerDecimal(v: string): number | null | undefined {
  const t = v.trim().replace(/\s*(%|s|seg)$/i, '');
  if (VACIOS.test(t)) return null;
  return /^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : undefined;
}

type Orden = 'dia' | 'mes';
function leerFecha(v: string, orden: Orden): string | undefined {
  const t = v.trim();
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
  const suelta = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?: .*)?$/);
  const [a = '', m = '', d = ''] = iso ? [iso[1], iso[2], iso[3]] : suelta ? [suelta[3], orden === 'dia' ? suelta[2] : suelta[1], orden === 'dia' ? suelta[1] : suelta[2]] : [];
  if (!a) return undefined;
  const f = `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const real = new Date(`${f}T12:00:00Z`);
  return !Number.isNaN(real.getTime()) && real.toISOString().slice(0, 10) === f ? f : undefined;
}

export interface LecturaCsv {
  clase: 'piezas' | 'cuenta'; filas: Record<string, string | number | null>[]; errores: string[]; ignoradas: string[];
  /** Cómo se leyeron las fechas con barras cuando el archivo no lo aclara. */
  aviso: string | null;
}
/** Lee un CSV de publicaciones (tiene columna Link) o de la cuenta por día (tiene columna Fecha). */
export function leerCsv(texto: string): LecturaCsv {
  const [cabeza, ...cuerpo] = partirCsv(texto);
  if (!cabeza || !cuerpo.length) throw new Error('El archivo no tiene filas para importar.');
  const campos = cabeza.map((h) => Object.keys(COLUMNAS).find((k) => COLUMNAS[k].includes(limpio(h))));
  const repetido = campos.find((c, i) => c && campos.indexOf(c) !== i);
  if (repetido) throw new Error(`Hay dos columnas para el mismo dato: ${cabeza.filter((_, i) => campos[i] === repetido).join(' y ')}. Deja una.`);
  const clase = campos.includes('permalink') ? 'piezas' : campos.includes('fecha') ? 'cuenta' : null;
  if (!clase) throw new Error('Falta la columna «Link» (para publicaciones) o «Fecha» (para la cuenta por día).');
  // Algunas exportaciones llaman «Fecha» a la de publicación
  if (clase === 'piezas' && !campos.includes('publicado_el') && campos.includes('fecha')) campos[campos.indexOf('fecha')] = 'publicado_el';
  const usa = clase === 'piezas'
    ? ['permalink', 'publicado_el', 'tipo', 'titulo', 'palabra_clave', 'vistas', 'alcance', 'me_gusta', 'comentarios', 'guardados', 'compartidos', 'segundos_promedio', 'tasa_salto']
    : ['fecha', 'seguidores', 'seguidores_nuevos', 'vistas', 'alcance'];
  const ignoradas = cabeza.filter((h, i) => h.trim() && (!campos[i] || !usa.includes(campos[i]!)));

  // ¿Día/mes o mes/día? Lo dice el propio archivo si algún número pasa de 12
  const iFecha = campos.indexOf(clase === 'piezas' ? 'publicado_el' : 'fecha');
  const pares = iFecha < 0 ? [] : cuerpo.map((f) => (f[iFecha] ?? '').trim().match(/^(\d{1,2})[/-](\d{1,2})[/-]\d{4}/)).filter(Boolean) as RegExpMatchArray[];
  const esDia = pares.some((p) => +p[1] > 12), esMes = pares.some((p) => +p[2] > 12);
  if (esDia && esMes) throw new Error('El archivo mezcla fechas día/mes y mes/día. Usa AAAA-MM-DD.');
  const orden: Orden = esMes ? 'mes' : 'dia';
  const aviso = !pares.length ? null : esMes ? 'Leí las fechas como mes/día/año.' : esDia ? 'Leí las fechas como día/mes/año.'
    : 'Las fechas podrían ser día/mes o mes/día. Las leí como día/mes/año: revísalas abajo antes de importar.';

  const errores: string[] = [];
  const filas = cuerpo.map((f, n) => {
    const x: Record<string, string | number | null> = {};
    campos.forEach((c, i) => {
      if (!c || !usa.includes(c)) return;
      const v = (f[i] ?? '').trim();
      let r: string | number | null | undefined;
      if (c === 'publicado_el' || c === 'fecha') r = leerFecha(v, orden);
      else if (c === 'permalink') r = /^(https?:\/\/)?(www\.)?instagram\.com\/([\w.]+\/)?(reels?|p|tv)\/[\w-]{5,40}/.test(v) ? v : undefined;
      else if (c === 'titulo' || c === 'palabra_clave') r = v ? v.split('\n')[0].slice(0, c === 'titulo' ? 200 : 60) : null;
      else if (c === 'tipo') { const t = limpio(v); r = /reel/.test(t) ? 'reel' : /carru|carousel/.test(t) ? 'carrusel' : /imag|foto|photo/.test(t) ? 'imagen' : /video/.test(t) ? 'video' : t ? 'otro' : null; }
      else if (c === 'segundos_promedio') r = leerDecimal(v);
      else if (c === 'tasa_salto') { const d = leerDecimal(v); r = typeof d === 'number' ? (d <= 100 ? Math.round(d * 100) / 10000 : undefined) : d; }
      else { r = leerEntero(v); if (typeof r === 'number' && r < 0 && c !== 'seguidores_nuevos') r = undefined; }
      if (r === undefined) errores.push(`Fila ${n + 2}: no entiendo «${v.slice(0, 40) || 'vacío'}» en ${cabeza[i].trim()}.`);
      else x[c] = r;
    });
    return x;
  });
  if (clase === 'piezas' && iFecha < 0) errores.unshift('Falta la columna «Publicado» (la fecha en que salió cada publicación).');
  return { clase, filas, errores, ignoradas, aviso };
}
