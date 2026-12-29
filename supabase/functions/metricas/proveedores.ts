// De dónde salen las métricas de Instagram. Cada proveedor devuelve el MISMO formato (Paquete), que es el que importa la
// base: cambiar de Meta a Windsor (o a otro) no toca tablas, cálculos ni pantallas. El CSV usa ese mismo formato desde la web.
// Un dato que el proveedor no da va en null (SIN DATO), nunca en 0.
export interface Pieza {
  externo_id: string | null; permalink: string; publicado_el: string; tipo: 'reel' | 'carrusel' | 'imagen' | 'video' | 'otro'; titulo: string | null;
  vistas: number | null; alcance: number | null; me_gusta: number | null; comentarios: number | null; guardados: number | null;
  compartidos: number | null; segundos_promedio: number | null; tasa_salto: number | null;
}
export interface DiaCuenta { fecha: string; seguidores: number | null; seguidores_nuevos: number | null; vistas: number | null; alcance: number | null }
export interface Paquete { medido_el: string; piezas: Pieza[]; cuenta: DiaCuenta[]; detalle?: string }
export type Buscar = (url: string, opciones?: RequestInit) => Promise<Response>;
export interface Entorno { buscar: Buscar; ahora: () => Date; hoy: string; dias: number; /** El instante en que empieza un día en la hora del negocio. */ medianoche: (fecha: string) => Date }

const entero = (v: unknown) => { const n = numero(v); return n === null ? null : Math.round(n); };
function numero(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
/** Segundos con dos decimales, a partir de milisegundos. */
const segundos = (ms: unknown) => { const n = numero(ms); return n === null ? null : Math.round(n / 10) / 100; };
/** La tasa de salto llega en porcentaje (0 a 100) y se guarda de 0 a 1. */
const deCienAUno = (v: unknown) => { const n = numero(v); return n === null || n > 100 ? null : Math.round(n * 100) / 10000; };
const titulo = (t: unknown) => (typeof t === 'string' && t.trim() ? t.trim().split('\n')[0].slice(0, 200) : null);

/** Error con un mensaje que se puede mostrar: nunca lleva la URL ni la clave. */
export class ErrorProveedor extends Error {}
const LIMITE = [4, 17, 32, 613, 80002];
async function pedir(e: Pick<Entorno, 'buscar'>, url: string, quien: string, opciones?: RequestInit): Promise<any> {
  let r: Response;
  try { r = await e.buscar(url, { ...opciones, signal: AbortSignal.timeout(20_000) }); }
  catch { throw new ErrorProveedor(`${quien} no respondió.`); }
  const datos = await r.json().catch(() => null);
  if (r.ok && (!datos || typeof datos !== 'object')) throw new ErrorProveedor(`${quien} mandó una respuesta incompleta.`);
  if (!r.ok || datos.error) {
    const codigo = datos?.error?.code ? ` (código ${String(datos.error.code).slice(0, 10)})` : '';
    // Primero el límite: Meta lo avisa con su código y a veces con estado 400 o 403, que parecería un permiso vencido
    if (r.status === 429 || LIMITE.includes(Number(datos?.error?.code))) throw new ErrorProveedor(`${quien} pidió esperar: demasiadas consultas${codigo}.`);
    if (r.status === 401 || r.status === 403 || datos?.error?.code === 190) throw new ErrorProveedor(`${quien} rechazó la clave: venció o perdió permisos${codigo}.`);
    throw new ErrorProveedor(`${quien} respondió con un error ${r.status}${codigo}.`);
  }
  return datos;
}

// ---------------------------------------------------------------- API oficial de Meta (Instagram Login)
const META = 'https://graph.instagram.com/v25.0';
const METRICAS_REEL = 'views,reach,likes,comments,saved,shares,ig_reels_avg_watch_time,reels_skip_rate';
const METRICAS_OTRAS = 'views,reach,likes,comments,saved,shares';
const valor = (x: any) => x?.total_value?.value ?? x?.values?.[0]?.value ?? null;
/** La lista que tiene que venir en «data». Si falta, la respuesta llegó cortada: no se toma como «no hay nada». */
const datosDe = (d: any): any[] => { if (!Array.isArray(d?.data)) throw new ErrorProveedor('Instagram mandó una respuesta incompleta.'); return d.data; };
const aMapa = (d: any) => Object.fromEntries(datosDe(d).map((m: any) => [m.name, valor(m)]));

/** Cambia el permiso por uno nuevo de 60 días. Meta lo acepta si el actual tiene más de 24 horas y no venció. */
export async function renovarMeta(token: string, buscar: Buscar): Promise<{ clave: string; segundos: number }> {
  // Meta documenta este pedido con el token en la dirección: por eso ningún error muestra la dirección
  const d = await pedir({ buscar }, `https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token })}`, 'Instagram');
  const segundos = Math.floor(Number(d.expires_in));
  if (typeof d.access_token !== 'string' || d.access_token.length < 10 || !(segundos > 86400) || segundos > 366 * 86400) throw new ErrorProveedor('Instagram mandó una respuesta incompleta.');
  return { clave: d.access_token, segundos };
}

export async function meta(token: string, e: Entorno): Promise<Paquete> {
  // El token va en la cabecera, no en la dirección: así no queda en ningún registro
  const con = { headers: { authorization: `Bearer ${token}` } };
  const yo = await pedir(e, `${META}/me?fields=user_id,followers_count`, 'Instagram', con);
  if (!yo.user_id) throw new ErrorProveedor('Instagram mandó una respuesta incompleta.');
  const desde = e.ahora().getTime() - e.dias * 86400e3;
  const lista: any[] = [];
  let url: string | null = `${META}/me/media?fields=id,caption,media_type,media_product_type,permalink,timestamp&limit=50`;
  for (let pagina = 0; url && pagina < 10; pagina++) {
    const d: any = await pedir(e, url, 'Instagram', con);
    const filas = datosDe(d);
    lista.push(...filas.filter((m: any) => Date.parse(m.timestamp) >= desde));
    const siguiente: string | undefined = filas.length && Date.parse(filas.at(-1).timestamp) >= desde ? d.paging?.cursors?.after : undefined;
    url = siguiente ? `${META}/me/media?fields=id,caption,media_type,media_product_type,permalink,timestamp&limit=50&after=${encodeURIComponent(siguiente)}` : null;
  }
  const piezas: Pieza[] = [];
  let sinMetricas = 0;
  for (let i = 0; i < lista.length; i += 5) {
    piezas.push(...await Promise.all(lista.slice(i, i + 5).filter((m) => m.permalink).map(async (m): Promise<Pieza> => {
      const reel = m.media_product_type === 'REELS';
      let x: Record<string, unknown> = {};
      try { x = aMapa(await pedir(e, `${META}/${encodeURIComponent(m.id)}/insights?metric=${reel ? METRICAS_REEL : METRICAS_OTRAS}`, 'Instagram', con)); }
      catch (err) {
        if (!(err instanceof ErrorProveedor) || /rechazó la clave|esperar/.test(err.message)) throw err;
        sinMetricas++; // una pieza sin métricas (muy vieja o muy nueva) no frena a las demás
      }
      return {
        externo_id: String(m.id), permalink: m.permalink, publicado_el: new Date(m.timestamp).toISOString(), titulo: titulo(m.caption),
        tipo: reel ? 'reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'carrusel' : m.media_type === 'IMAGE' ? 'imagen' : m.media_type === 'VIDEO' ? 'video' : 'otro',
        vistas: entero(x.views), alcance: entero(x.reach), me_gusta: entero(x.likes), comentarios: entero(x.comments), guardados: entero(x.saved),
        compartidos: entero(x.shares), segundos_promedio: segundos(x.ig_reels_avg_watch_time), tasa_salto: deCienAUno(x.reels_skip_rate),
      };
    })));
  }
  // La cuenta por día: un pedido por día cerrado (hoy todavía no termina). Los últimos 7 se vuelven a pedir porque Instagram corrige con retraso.
  const cuenta: DiaCuenta[] = [{ fecha: e.hoy, seguidores: entero(yo.followers_count), seguidores_nuevos: null, vistas: null, alcance: null }];
  const correr = (n: number) => new Date(Date.parse(`${e.hoy}T12:00:00Z`) - n * 86400e3).toISOString().slice(0, 10);
  cuenta.push(...(await Promise.all([1, 2, 3, 4, 5, 6, 7].map(async (n): Promise<DiaCuenta | null> => {
    const seg = (f: string) => Math.floor(e.medianoche(f).getTime() / 1000);
    try {
      const x = aMapa(await pedir(e, `${META}/me/insights?metric=views,reach&period=day&metric_type=total_value&since=${seg(correr(n))}&until=${seg(correr(n - 1))}`, 'Instagram', con));
      return x.views === undefined && x.reach === undefined ? null
        : { fecha: correr(n), seguidores: null, seguidores_nuevos: null, vistas: entero(x.views), alcance: entero(x.reach) };
    } catch (err) {
      if (!(err instanceof ErrorProveedor) || /rechazó la clave|esperar/.test(err.message)) throw err;
      return null; // ese día queda SIN DATO
    }
  }))).filter((d): d is DiaCuenta => d !== null));
  if (lista.length && sinMetricas === lista.length) throw new ErrorProveedor('Instagram no dio métricas de ninguna publicación: revisa el permiso de estadísticas.');
  return {
    medido_el: e.ahora().toISOString(), piezas, cuenta,
    ...(sinMetricas ? { detalle: `${sinMetricas} publicaciones sin métricas todavía.` } : {}),
  };
}

// ---------------------------------------------------------------- Windsor.ai
const WINDSOR = 'https://connectors.windsor.ai/instagram';
const CAMPOS_PIEZA = ['media_id', 'media_permalink', 'media_caption', 'timestamp', 'media_type', 'media_views', 'media_reach', 'media_like_count',
  'media_comments_count', 'media_saved', 'media_shares', 'media_reel_avg_watch_time', 'media_reel_skip_rate'];
const CAMPOS_CUENTA = ['date', 'followers_count', 'follower_count_1d', 'reach_1d', 'views'];

export async function windsor(clave: string, e: Entorno): Promise<Paquete> {
  // Windsor solo acepta la clave en la dirección: por eso ningún error de aquí muestra la dirección
  const url = (campos: string[]) => `${WINDSOR}?${new URLSearchParams({ api_key: clave, date_preset: `last_${e.dias}d`, fields: campos.join(',') })}`;
  const filas = async (campos: string[]): Promise<any[]> => {
    const d = await pedir(e, url(campos), 'Windsor');
    if (!Array.isArray(d.data)) throw new ErrorProveedor('Windsor respondió con un formato inesperado.');
    return d.data;
  };
  const piezas = new Map<string, Pieza>();
  for (const m of await filas(CAMPOS_PIEZA)) {
    if (!m.media_permalink || Number.isNaN(Date.parse(m.timestamp))) continue;
    const t = String(m.media_type ?? '').toUpperCase();
    piezas.set(m.media_permalink, {
      externo_id: m.media_id ? String(m.media_id) : null, permalink: m.media_permalink, publicado_el: new Date(m.timestamp).toISOString(), titulo: titulo(m.media_caption),
      tipo: t.includes('REEL') || /\/reels?\//.test(m.media_permalink) ? 'reel' : t.includes('CAROUSEL') ? 'carrusel' : t.includes('IMAGE') ? 'imagen' : t.includes('VIDEO') ? 'video' : 'otro',
      vistas: entero(m.media_views), alcance: entero(m.media_reach), me_gusta: entero(m.media_like_count), comentarios: entero(m.media_comments_count),
      guardados: entero(m.media_saved), compartidos: entero(m.media_shares), segundos_promedio: segundos(m.media_reel_avg_watch_time), tasa_salto: deCienAUno(m.media_reel_skip_rate),
    });
  }
  const cuenta = (await filas(CAMPOS_CUENTA)).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d.date ?? '') && d.date.slice(0, 10) <= e.hoy).map((d): DiaCuenta => ({
    fecha: d.date.slice(0, 10), seguidores: d.date.slice(0, 10) === e.hoy ? entero(d.followers_count) : null, // Windsor solo da el total de hoy
    seguidores_nuevos: entero(d.follower_count_1d), vistas: entero(d.views), alcance: entero(d.reach_1d),
  }));
  return { medido_el: e.ahora().toISOString(), piezas: [...piezas.values()], cuenta };
}

export const PROVEEDORES = { meta, windsor };
export type NombreProveedor = keyof typeof PROVEEDORES;
