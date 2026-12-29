// Conexión con Supabase, tipos, permisos y utilidades. Lo propio del cliente sale de cliente.ts (cliente.json).
import { createClient } from '@supabase/supabase-js';
import { CLIENTE } from './cliente.ts';

export { CLIENTE };
import { celdaCsv } from './formato.ts';
export * from './formato.ts';

const urlPedida = import.meta.env.VITE_SUPABASE_URL as string | undefined;
/** «local» = el servidor de la demo, que está en la misma dirección que la web. */
const url = urlPedida === 'local' ? window.location.origin : urlPedida;
const clave = import.meta.env.VITE_SUPABASE_KEY as string | undefined;
export const configurado = Boolean(url && clave);
export const ENTORNO = (import.meta.env.VITE_ENTORNO as string | undefined) ?? 'produccion';
export const URL_SUPABASE = url ?? '';
export const CLAVE_PUBLICA = clave ?? '';

export const sb = createClient(url ?? 'http://localhost', clave ?? 'sin-clave', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: `crm-${CLIENTE.slug}-sesion` },
});

// ---------------------------------------------------------------- tipos
export type Rol = 'dueno' | 'director' | 'sistemas' | 'closer' | 'setter' | 'entrega';
export type Etapa = 'nuevo' | 'conversacion' | 'agendado' | 'llamada' | 'cliente' | 'perdido' | 'no_califica';
export type EstadoLlamada = 'agendada' | 'asistio' | 'no_show' | 'cancelada' | 'reagendada';
export type Resultado = 'venta' | 'seguimiento' | 'no_compra' | 'no_califica';
export type EstadoVenta = 'activa' | 'pagada' | 'cancelada' | 'reembolsada';
export type EstadoCobro = 'pendiente' | 'pagado' | 'anulado';
export type Medio = 'transferencia' | 'tarjeta' | 'billetera' | 'whop' | 'stripe' | 'paypal' | 'mercadopago' | 'hotmart' | 'efectivo' | 'otro';
export type BaseComision = 'todo' | 'closer' | 'setter';

export interface Perfil { id: string; email: string; nombre: string; rol: Rol; activo: boolean; creado_el: string }
export interface Permisos { ve_plata: boolean; opera: boolean; cobra: boolean; administra: boolean }
export interface PerfilActual extends Perfil { permisos: Permisos }

export const ETAPAS: Record<Etapa, string> = CLIENTE.etapas;
export const ESTADOS_LLAMADA: Record<EstadoLlamada, string> = {
  agendada: 'Agendada', asistio: 'Asistió', no_show: 'No-show', cancelada: 'Cancelada', reagendada: 'Reagendada',
};
export const RESULTADOS: Record<Resultado, string> = {
  venta: 'Venta', seguimiento: 'Seguimiento', no_compra: 'No compró', no_califica: 'No califica',
};
export const ESTADOS_VENTA: Record<EstadoVenta, string> = {
  activa: 'Activa', pagada: 'Pagada', cancelada: 'Cancelada', reembolsada: 'Reembolsada',
};
/** Los medios de pago que usa este cliente (los demás se muestran con su nombre, por si cambia la lista). */
export const MEDIOS = CLIENTE.medios as Partial<Record<Medio, string>>;
export const nombreMedio = (m?: Medio | null) => (m ? MEDIOS[m] ?? m : '—');
export const MEDIO_INICIAL = Object.keys(MEDIOS)[0] as Medio;
type DatosRol = { nombre: string } & Permisos;
const roles = CLIENTE.roles as Partial<Record<Rol, DatosRol>>;
/** Los roles que usa este cliente. */
export const ROLES = Object.fromEntries(Object.entries(roles).map(([r, d]) => [r, d.nombre])) as Partial<Record<Rol, string>>;
export const nombreRol = (r: Rol) => ROLES[r] ?? r;
export const permisosDeRol = (r: Rol): Permisos => roles[r] ?? { ve_plata: false, opera: false, cobra: false, administra: false };
export const { objeciones: OBJECIONES, servicios: SERVICIOS, marca: MARCA, simbolo: SIMBOLO, hora_de: HORA_DE } = CLIENTE;
/** Los módulos opcionales del núcleo que usa este CRM (cliente.json → modulos). */
export const conModulo = (m: 'cierre_etapas' | 'iva' | 'calcom') => CLIENTE.modulos.includes(m);
/** Con qué nombre se muestran las reservas que llegan solas. */
export const AGENDA = conModulo('calcom') ? 'Cal.com' : 'Calendly';
export const PASO_MONTO = CLIENTE.decimales === 0 ? '1' : '0.01';

// Los permisos de verdad los aplica la base; esto solo decide qué se muestra.
export const vePlata = (p?: PerfilActual | null) => !!p?.permisos.ve_plata;
export const puedeOperar = (p?: PerfilActual | null) => !!p?.permisos.opera;
/** El cierre del día es de quien agenda. El closer lo ve completo, pero no se le pide: él carga el resultado de sus llamadas. */
export const cargaCierre = (rol: Rol) => rol !== 'closer' && permisosDeRol(rol).opera;
export const puedeCobrar = (p?: PerfilActual | null) => !!p?.permisos.cobra;
export const esAdmin = (p?: PerfilActual | null) => !!p?.permisos.administra;

// ---------------------------------------------------------------- contacto
export function whatsapp(tel?: string | null, texto?: string): string | null {
  if (!tel) return null;
  const n = tel.replace(/[^0-9]/g, '');
  return `https://wa.me/${n}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
}
export function instagram(u?: string | null): string | null { return u ? `https://instagram.com/${u}` : null; }
/** Chat directo de Instagram (ig.me). Instagram no deja dejar el texto escrito: se copia y se pega. */
export function chatInstagram(u?: string | null): string | null { return u ? `https://ig.me/m/${encodeURIComponent(u)}` : null; }

// ---------------------------------------------------------------- errores legibles
const RESTRICCIONES: [RegExp, string][] = [
  [/contactos_instagram_check/, 'El Instagram no es válido (solo letras, números, punto y guion bajo).'],
  [/contactos_telefono_check/, 'El teléfono no es válido. Escríbelo con código de país, por ejemplo ' + CLIENTE.telefono_ejemplo + '.'],
  [/contactos_email_check/, 'El correo no es válido.'],
  [/contactos_instagram_unico/, 'Ya hay otro contacto con ese Instagram.'],
  [/contactos_email_unico/, 'Ya hay otro contacto con ese correo.'],
  [/llamadas_grabacion_url_check/, 'El link de la grabación tiene que empezar con https://'],
  [/seguimientos_nota_check/, 'Escribe la nota.'],
  [/contactos_nombre_check/, 'Falta el nombre.'],
  [/permission denied/, 'Tu rol no permite hacer este cambio.'],
  [/row-level security/, 'Tu rol no permite hacer este cambio.'],
  [/violates foreign key/, 'No se puede: tiene llamadas, ventas u otros datos enlazados.'],
  [/JWT expired|Invalid JWT|invalid claim/i, 'Tu sesión venció. Vuelve a entrar.'],
  [/Failed to fetch|NetworkError|Load failed/i, 'Sin conexión con el CRM. Revisa tu internet y vuelve a intentar.'],
  [/Invalid login credentials/i, 'Correo o contraseña incorrectos.'],
  [/Email link is invalid or has expired|otp_expired|Token has expired/i, 'El enlace venció o ya se usó. Pide otro a un administrador.'],
  [/Password should be at least/i, 'La contraseña es muy corta.'],
  [/Auth session missing/i, 'Se perdió el permiso del enlace. Pídele a un administrador un «Enlace de acceso» nuevo (Ajustes → Usuarios) y ábrelo en Safari o Chrome.'],
  [/weak|pwned|known to be/i, 'Esa contraseña es muy fácil de adivinar. Usa otra más larga.'],
  [/New password should be different/i, 'La contraseña nueva tiene que ser distinta de la anterior.'],
];
export function mensajeError(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  for (const [re, texto] of RESTRICCIONES) if (re.test(m)) return texto;
  return m;
}

/** Llama una función fn_ y devuelve su resultado o lanza un Error con mensaje en español. */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(mensajeError(error));
  return data as T;
}

/** Lee filas; lanza Error legible. */
export async function leer<T = Record<string, unknown>>(consulta: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await consulta;
  if (error) throw new Error(mensajeError(error));
  return (data ?? []) as T[];
}

export function csv(nombre: string, filas: Record<string, unknown>[]) {
  if (!filas.length) return;
  const cols = Object.keys(filas[0]);
  const texto = '﻿' + [cols.join(';'), ...filas.map((f) => cols.map((c) => celdaCsv(f[c])).join(';'))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }));
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Achica fotos grandes antes de subirlas (máx. 2000 px, JPEG). Si no puede, devuelve el original. */
export async function prepararImagen(archivo: File): Promise<File> {
  if (!archivo.type.startsWith('image/') || /heic|heif/i.test(archivo.type) || archivo.size < 900_000) return archivo;
  try {
    const bmp = await createImageBitmap(archivo);
    const escala = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(bmp.width * escala);
    lienzo.height = Math.round(bmp.height * escala);
    lienzo.getContext('2d')!.drawImage(bmp, 0, 0, lienzo.width, lienzo.height);
    const blob = await new Promise<Blob | null>((r) => lienzo.toBlob(r, 'image/jpeg', 0.85));
    if (!blob || blob.size >= archivo.size) return archivo;
    return new File([blob], archivo.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return archivo;
  }
}

/** Sube un comprobante a la carpeta de su cuota y lo registra. */
export async function subirComprobante(cobroId: string, archivo: File, nota?: string) {
  if (archivo.size > 10 * 1024 * 1024) throw new Error('El archivo pesa más de 10 MB.');
  const listo = await prepararImagen(archivo);
  const limpio = listo.name.normalize('NFD').replace(/[^\w.-]+/g, '-').slice(-60) || 'comprobante';
  const ruta = `${cobroId}/${Date.now()}-${limpio}`;
  const { error } = await sb.storage.from('comprobantes').upload(ruta, listo, { contentType: listo.type || 'application/octet-stream', upsert: false });
  if (error) throw new Error(mensajeError(error));
  await rpc('fn_registrar_comprobante', { p_cobro_id: cobroId, p_ruta: ruta, p_nombre_archivo: archivo.name, p_tipo_mime: listo.type, p_nota: nota || null });
}

export async function verComprobante(ruta: string) {
  const ventana = window.open('', '_blank');
  const { data, error } = await sb.storage.from('comprobantes').createSignedUrl(ruta, 300);
  if (error || !data) {
    ventana?.close();
    throw new Error(mensajeError(error ?? 'No pude abrir el comprobante.'));
  }
  if (ventana) ventana.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}
