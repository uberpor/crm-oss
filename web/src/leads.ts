// Nivel de la aplicación, atribución y mensaje de triage (lógica pura: la usan la web y las pruebas).
import { CLIENTE, type PasoConfirmacion } from './cliente.ts';

export type Nivel = 'A' | 'B' | 'C' | 'frio';
export type Tono = 'gris' | 'verde' | 'rojo' | 'ambar' | 'azul' | 'violeta';
export const NIVELES: Record<Nivel, { nombre: string; tono: Tono }> = {
  A: { nombre: '🔥 A · Fuego', tono: 'verde' },
  B: { nombre: '♨️ B · Caliente', tono: 'ambar' },
  C: { nombre: '☁️ C · Tibio', tono: 'azul' },
  frio: { nombre: '❄️ Frío', tono: 'gris' },
};
export const ORIGENES = { pagado: 'Pagado (anuncio)', organico: 'Orgánico' } as const;
export type Origen = keyof typeof ORIGENES;

export interface Respuesta { pregunta: string; respuesta: string }
export interface DetallePregunta { nombre: string; capa: 'calificacion' | 'intencion'; respuesta: string; puntos: number; minimo: number; maximo: number }
export interface Aplicacion {
  contacto_id: string; respuestas: Respuesta[]; via: 'calendly' | 'manual' | 'conector'; recibida_el: string;
  calificacion: number | null; intencion: number | null; promedio: number | null; nivel: Nivel | null;
  resultado: { detalle?: DetallePregunta[]; puertas?: { motivo: string; maximo: Nivel; efecto: boolean }[]; banderas?: string[];
    seguimientos?: { motivo: string; mensaje: string }[]; error?: string };
}

/** Las preguntas de contacto no van en el triage: el setter ya tiene esos datos. */
const CONTACTO = /instagram|whats|telefono|celular|numero|correo|e-?mail|nombre/;
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const limpio = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim();

/**
 * El mensaje para confirmar los datos de la aplicación por WhatsApp. {nombre} es el primer nombre del lead.
 * Cada respuesta va como «• Pregunta: respuesta», con el nombre corto de la pregunta si el scoring la conoce.
 */
export function mensajeTriage(nombre: string, respuestas: Respuesta[], detalle: DetallePregunta[] = [],
                              textos: { mensaje: string; cierre: string } = CLIENTE.triage): string {
  const primero = limpio(nombre).split(' ')[0] || '';
  const nombrePorRespuesta = new Map(detalle.map((d) => [limpio(d.respuesta), d.nombre]));
  const lineas = respuestas
    .filter((r) => limpio(r.respuesta) && !CONTACTO.test(sinAcentos(limpio(r.pregunta))))
    .map((r) => {
      const p = nombrePorRespuesta.get(limpio(r.respuesta).slice(0, 500)) ?? limpio(r.pregunta).replace(/^[¿¡]+|[?:]+$/g, '');
      const a = limpio(r.respuesta);
      return `• ${p}: ${a.length > 300 ? a.slice(0, 299) + '…' : a}`;
    });
  return [textos.mensaje.replaceAll('{nombre}', primero).replace(/\s+,/, ','), '', ...lineas, '', textos.cierre].join('\n').trim();
}

/** Mensaje de seguimiento de una alerta, con {nombre} cambiado por el primer nombre del lead. */
export const mensajeSeguimiento = (nombre: string, mensaje: string) =>
  mensaje.replaceAll('{nombre}', limpio(nombre).split(' ')[0] || '').replace(/^\s*,\s*/, '').replace(/\s+,/, ',').trim();

/**
 * Los pasos para confirmar la llamada (cliente.json → confirmacion), con los datos del lead ya puestos. {quien} es quien confirma;
 * {dia}, {hora} y {fecha} llegan escritos: en la hora del lead si se sabe su zona (con {zona}, el lugar), o en la del negocio.
 */
export function pasosConfirmacion(datos: { nombre: string; closer: string; dia: string; hora: string; fecha: string; zona?: string; quien?: string },
                                  pasos: PasoConfirmacion[] = CLIENTE.confirmacion.pasos): PasoConfirmacion[] {
  const primero = (t: string) => limpio(t).split(' ')[0] || '';
  const valores: Record<string, string> = {
    nombre: primero(datos.nombre), closer: primero(datos.closer), quien: primero(datos.quien ?? datos.closer),
    marca: CLIENTE.marca, dia: datos.dia, hora: datos.hora, fecha: datos.fecha, zona: datos.zona || CLIENTE.hora_de,
  };
  const armar = (t?: string) => t?.replace(/\{(\w+)\}/g, (todo, k) => (k in valores ? valores[k] : todo))
    .replace(/\s+,/g, ',').replace(/,\s*\?/, '?').replace(/\s{2,}/g, ' ').trim();
  return pasos.map((p) => ({ ...p, titulo: armar(p.titulo)!, copiar: armar(p.copiar), mensaje: armar(p.mensaje) }));
}

/**
 * Qué ve cada rol en la ficha y en las llamadas. El mensaje de triage (y el seguimiento de las alertas) es del setter;
 * si el cliente no tiene setter, lo hace el closer. La confirmación es de quien diga cliente.json (confirmacion.a_cargo), con la
 * misma salvedad. Quien administra ve las dos.
 * Es para ordenar la pantalla, no un permiso: las respuestas y el puntaje los ven todos los que abren la ficha.
 */
export function bloquesDelRol(rol: string, administra: boolean, roles: Record<string, unknown> = CLIENTE.roles, confirma: string = CLIENTE.confirmacion.a_cargo) {
  const delSetter = rol === 'setter' || (rol === 'closer' && !('setter' in roles));
  return { triage: administra || delSetter, confirmacion: administra || (confirma === 'setter' ? delSetter : rol === 'closer') };
}

/** Texto corto de una capa: «7,5 / 10» o SIN DATO. */
export const capa = (v: number | null | undefined) => (v === null || v === undefined ? 'SIN DATO' : `${String(Number(v)).replace('.', ',')} / 10`);

/**
 * Respuestas pegadas a mano, una por línea: «Pregunta: respuesta» (los «:» de una hora como 10:30 no cortan) o, si no
 * hay «:», «¿Pregunta? respuesta». Sin ninguno de los dos no se puede saber cuál es la pregunta y la línea no se usa.
 */
export function leerRespuestas(texto: string): Respuesta[] {
  return texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).flatMap((l) => {
    let corte = l.search(/(?<![0-9]):|:(?![0-9])/);
    let largo = 1;
    if (corte < 0) { corte = l.indexOf('? ') + 1; largo = 0; }
    if (corte <= 0) return [];
    const pregunta = l.slice(0, corte).trim();
    const respuesta = l.slice(corte + largo).trim();
    return pregunta && respuesta ? [{ pregunta, respuesta }] : [];
  });
}

/** ¿Puede dar este rol o crear su enlace de acceso? Solo si no tiene más permisos que él. Es la regla de interno.exigir_alcance. */
export function alcanzaRol(yo: string, otro: string, roles: Record<string, unknown> = CLIENTE.roles) {
  const de = (rol: string) => (roles[rol] ?? {}) as Record<string, unknown>;
  return (otro !== 'dueno' || yo === 'dueno') && ['ve_plata', 'opera', 'cobra', 'administra'].every((k) => !de(otro)[k] || !!de(yo)[k]);
}
