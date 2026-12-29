// Servidor local: imita lo que esta web usa de Supabase (datos, sesión, archivos y funciones) y sirve la web.
// Sirve para la demo y para las pruebas de punta a punta SIN crear cuentas ni tener internet.
// Usa las migraciones reales y el mismo código de las funciones web (mcp, admin-usuarios, calendly).
// Solo escucha en esta computadora y todo vive en memoria: al cerrarlo se borra.
import { createServer } from 'node:http';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { types } from '@electric-sql/pglite';
import { baseNueva, CLIENTE } from '../../tests/db/ayuda.js';
import { crearManejador as crearMcp } from '../../supabase/functions/mcp/core.ts';
import { crearManejador as crearUsuarios } from '../../supabase/functions/admin-usuarios/core.ts';
import { crearManejador as crearReporteDia } from '../../supabase/functions/reporte-dia/core.ts';
import { crearManejador as crearCalendly } from '../../supabase/functions/calendly/core.ts';
import { crearManejador as crearFathom } from '../../supabase/functions/fathom/core.ts';
import { crearManejador as crearManychat } from '../../supabase/functions/manychat/core.ts';
import { crearManejador as crearMetricas } from '../../supabase/functions/metricas/core.ts';
import { crearRest } from './postgrest.mjs';

// Solo está si el CRM usa el módulo «calcom»
const calcom = new URL('../../supabase/functions/calcom/core.ts', import.meta.url);
const { crearManejador: crearCalcom } = existsSync(calcom) ? await import(calcom.href) : {};

export const CLAVE_DEMO = 'demo-demo-demo';
export const correoDemo = (rol) => `${rol}@demo.local`;
const CABECERAS = {
  'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
};
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const json = (cuerpo, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });

export async function iniciar({ puerto, web, sembrar, claveCalendly, claveCalcom, claveFathom, secretoManychat, metricas = {} }) {
  const db = await baseNueva({ usuarios: false, permisos: 'cliente', propio: 'cliente' });
  const secreto = randomBytes(32);
  const cuentas = new Map(); // id → { id, email, clave, meta, ingreso }
  const enlaces = new Map(); // hash → { id, tipo }
  const refrescos = new Map(); // refresh_token → id
  const archivos = new Map(); // ruta → { bytes, tipo }
  const firmados = new Map(); // token → ruta
  const origen = `http://localhost:${puerto}`;

  const conRol = (uid, fn) => db.transaction(async (tx) => {
    await tx.query(`select set_config('role', $1, true), set_config('request.jwt.claims', $2, true)`,
      [uid ? 'authenticated' : 'anon', JSON.stringify(uid ? { sub: uid, role: 'authenticated' } : { role: 'anon' })]);
    return fn(tx);
  });
  const rest = crearRest(db, conRol);

  // ------------------------------------------------------------ sesión
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const firmar = (t) => createHmac('sha256', secreto).update(t).digest('base64url');
  function idDeToken(token) {
    const [h, p, f] = String(token ?? '').split('.');
    if (!h || !p || !f) return null;
    const buena = Buffer.from(firmar(`${h}.${p}`));
    const dada = Buffer.from(f);
    if (buena.length !== dada.length || !timingSafeEqual(buena, dada)) return null;
    const datos = JSON.parse(Buffer.from(p, 'base64url').toString());
    return datos.exp > Date.now() / 1000 && cuentas.has(datos.sub) ? datos.sub : null;
  }
  const usuario = (c) => ({ id: c.id, aud: 'authenticated', role: 'authenticated', email: c.email, user_metadata: c.meta, app_metadata: {}, last_sign_in_at: c.ingreso });
  function sesion(c) {
    c.ingreso = new Date().toISOString();
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const cuerpo = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: c.id, role: 'authenticated', email: c.email, exp, jti: randomUUID() })}`;
    const refresh_token = randomUUID();
    refrescos.set(refresh_token, c.id);
    return json({ access_token: `${cuerpo}.${firmar(cuerpo)}`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token, user: usuario(c) });
  }
  async function crearCuenta(email, clave = null) {
    const c = { id: randomUUID(), email, clave, meta: clave ? { clave_creada_el: new Date().toISOString() } : {}, ingreso: null };
    await db.query('insert into auth.users (id, email) values ($1, $2)', [c.id, email]);
    cuentas.set(c.id, c);
    return c;
  }
  async function auth(req, url, uid) {
    const ruta = url.pathname.replace('/auth/v1', '');
    const cuerpo = ['POST', 'PUT'].includes(req.method) ? await req.json().catch(() => ({})) : {};
    if (ruta === '/token' && url.searchParams.get('grant_type') === 'password') {
      const c = [...cuentas.values()].find((x) => x.email === String(cuerpo.email ?? '').toLowerCase());
      return c?.clave && c.clave === cuerpo.password ? sesion(c) : json({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
    }
    if (ruta === '/token' && url.searchParams.get('grant_type') === 'refresh_token') {
      const id = refrescos.get(cuerpo.refresh_token);
      refrescos.delete(cuerpo.refresh_token);
      return id ? sesion(cuentas.get(id)) : json({ code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }, 400);
    }
    if (ruta === '/verify') {
      const e = enlaces.get(cuerpo.token_hash);
      if (!e || e.tipo !== cuerpo.type) return json({ code: 403, error_code: 'otp_expired', msg: 'Email link is invalid or has expired' }, 403);
      enlaces.delete(cuerpo.token_hash); // sirve una sola vez
      return sesion(cuentas.get(e.id));
    }
    if (ruta === '/signup') return json({ code: 422, error_code: 'signup_disabled', msg: 'Signups not allowed for this instance' }, 422);
    if (ruta === '/logout') return new Response(null, { status: 204 });
    if (ruta === '/user') {
      if (!uid) return json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' }, 403);
      const c = cuentas.get(uid);
      if (req.method === 'PUT') {
        if (cuerpo.password !== undefined) {
          if (String(cuerpo.password).length < 10) return json({ code: 422, error_code: 'weak_password', msg: 'Password should be at least 10 characters.' }, 422);
          c.clave = cuerpo.password;
        }
        Object.assign(c.meta, cuerpo.data ?? {});
      }
      return json(usuario(c));
    }
    return json({ code: 404, msg: `No imitado: ${req.method} ${ruta}` }, 404);
  }

  // ------------------------------------------------------------ archivos
  async function storage(req, url, uid) {
    const ruta = decodeURIComponent(url.pathname.replace('/storage/v1/object/', ''));
    try {
      if (req.method === 'POST' && ruta.startsWith('sign/comprobantes/')) {
        const nombre = ruta.slice('sign/comprobantes/'.length);
        const filas = await conRol(uid, async (tx) => (await tx.query(`select 1 from storage.objects where bucket_id = 'comprobantes' and name = $1`, [nombre])).rows);
        if (!filas.length) return json({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400);
        const token = randomUUID();
        firmados.set(token, nombre);
        return json({ signedURL: `/object/sign/comprobantes/${nombre}?token=${token}` });
      }
      if (req.method === 'GET' && ruta.startsWith('sign/comprobantes/')) {
        const nombre = ruta.slice('sign/comprobantes/'.length);
        const a = firmados.get(url.searchParams.get('token')) === nombre ? archivos.get(nombre) : null;
        return a ? new Response(a.bytes, { headers: { 'content-type': a.tipo } }) : json({ message: 'Enlace inválido' }, 400);
      }
      if (req.method === 'POST' && ruta.startsWith('comprobantes/')) {
        const nombre = ruta.slice('comprobantes/'.length);
        const archivo = [...(await req.formData()).values()].find((x) => typeof x !== 'string');
        const [b] = (await db.query(`select file_size_limit as max, allowed_mime_types as tipos from storage.buckets where id = 'comprobantes'`)).rows;
        if (archivo.size > Number(b.max)) return json({ statusCode: '413', message: 'The object exceeded the maximum allowed size' }, 400);
        if (!b.tipos.includes(archivo.type)) return json({ statusCode: '415', message: `mime type ${archivo.type} is not supported` }, 400);
        await conRol(uid, (tx) => tx.query(`insert into storage.objects (bucket_id, name) values ('comprobantes', $1)`, [nombre]));
        archivos.set(nombre, { bytes: Buffer.from(await archivo.arrayBuffer()), tipo: archivo.type });
        return json({ Key: `comprobantes/${nombre}`, Id: randomUUID() });
      }
    } catch (e) {
      return json({ statusCode: '403', error: 'Unauthorized', message: e.message }, 400);
    }
    return json({ message: `No imitado: ${req.method} ${ruta}` }, 404);
  }

  // ------------------------------------------------------------ funciones web (el código real)
  const crudo = (x) => x;
  const parsers = { [types.TIMESTAMPTZ]: crudo, [types.TIMESTAMP]: crudo, [types.DATE]: crudo };
  const fila = async (sql, params) => (await db.query(sql, params)).rows[0] ?? null;
  const funciones = {
    mcp: crearMcp({
      autenticar: async (clave) => (await fila('select interno.conector_usuario($1) as uid', [clave])).uid,
      conTransaccion: (soloLectura, trabajo) => db.transaction(async (tx) => {
        if (soloLectura) await tx.query('set transaction read only');
        return trabajo(async (texto, params = []) => (await tx.query(texto, params, { parsers })).rows);
      }),
    }),
    'admin-usuarios': crearUsuarios({
      sitios: [origen],
      quienLlama: async (token) => idDeToken(token),
      perfil: (id) => fila(`select p.nombre, p.email, p.rol::text as rol, p.activo, r.administra from public.perfiles p
                            join public.permisos_rol r on r.rol = p.rol where p.id = $1`, [id]),
      perfilPorEmail: (email) => fila('select nombre from public.perfiles where email = $1', [email]),
      roles: async () => (await db.query('select rol::text as rol from public.permisos_rol')).rows.map((r) => r.rol),
      exigirAlcance: async (llamador, rol) => { await db.query('select interno.exigir_alcance($1, $2)', [llamador, rol]); },
      crearPerfil: (llamador, id, email, nombre, rol) => db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: llamador, role: 'authenticated' })]);
        await tx.query('select interno.crear_perfil($1, $2, $3, $4)', [id, email, nombre, rol]);
      }),
      anotarEnlace: async (llamador, id) => { await db.query('select interno.anotar_enlace($1, $2)', [llamador, id]); },
      generarEnlace: async (tipo, email) => {
        let c = [...cuentas.values()].find((x) => x.email === email);
        if (c && tipo === 'invite') return { error: 'A user with this email address has already been registered' };
        if (!c && tipo === 'recovery') return { error: 'User not found' };
        c ??= await crearCuenta(email);
        const hash = randomBytes(28).toString('hex');
        enlaces.set(hash, { id: c.id, tipo });
        return { id: c.id, hash };
      },
      usuarios: async () => [...cuentas.values()].map((c) => ({ id: c.id, ultimo_ingreso: c.ingreso, clave_creada_el: c.meta.clave_creada_el ?? null })),
    }),
    // En la demo no hay Discord: responde «no configurado» sin mandar nada.
    'reporte-dia': crearReporteDia({
      marca: 'Demo', url: () => undefined, quienLlama: async (token) => idDeToken(token),
      leer: async (id, quien) => (await fila('select interno.eod_para_discord($1, $2) as r', [id, quien])).r,
    }),
    calendly: crearCalendly({
      clave: () => claveCalendly,
      registrar: async (evento, payload) => (await fila('select interno.calendly_evento($1, $2::text::jsonb) as r', [evento, JSON.stringify(payload)])).r,
    }),
    ...(crearCalcom ? { calcom: crearCalcom({
      clave: () => claveCalcom,
      registrar: async (evento, payload) => (await fila('select interno.calendly_evento($1, $2::text::jsonb) as r', [evento, JSON.stringify(payload)])).r,
    }) } : {}),
    fathom: crearFathom({
      clave: () => claveFathom,
      registrar: async (payload) => (await fila('select interno.fathom_evento($1::text::jsonb) as r', [JSON.stringify(payload)])).r,
    }),
    manychat: crearManychat({
      secreto: () => secretoManychat,
      registrar: async (e) => (await fila('select interno.manychat_evento($1::text::jsonb) as r', [JSON.stringify(e)])).r,
    }),
    // En la demo no hay Instagram conectado: responde «carga un CSV». Las pruebas le pasan un proveedor de mentira.
    metricas: crearMetricas({
      zona: CLIENTE.zona_horaria, proveedor: () => metricas.proveedor, clave: () => metricas.clave,
      secretoTarea: async () => (await fila(`select interno.leer_del_vault('metricas_tarea') as s`)).s,
      permiso: {
        leer: async (h) => (await fila('select interno.metricas_clave($1) as r', [h])).r,
        renovado: async (h, clave, seg) => { await db.query('select interno.metricas_renovada($1, $2, $3::int)', [h, clave, seg]); },
        fallo: async (h, detalle) => { await db.query('select interno.metricas_no_renovada($1, $2)', [h, detalle]); },
      },
      buscar: metricas.buscar ?? (async () => { throw new Error('El servidor local no sale a internet'); }),
      quienLlama: async (token) => {
        const id = idDeToken(token);
        return id && fila('select p.id, p.activo and r.administra as administra from public.perfiles p join public.permisos_rol r on r.rol = p.rol where p.id = $1', [id]);
      },
      importar: async (fuente, datos, quien) => (await fila('select interno.importar_contenido($1, $2::text::jsonb, $3::uuid) as r', [fuente, JSON.stringify(datos), quien])).r,
      fallo: async (fuente, detalle, quien) => { await db.query('select interno.importacion_fallida($1, $2, $3::uuid)', [fuente, detalle, quien]); },
    }),
  };

  // ------------------------------------------------------------ la web
  function estatico(url) {
    const ruta = normalize(join(web, decodeURIComponent(url.pathname)));
    const destino = ruta.startsWith(normalize(web)) && existsSync(ruta) && statSync(ruta).isFile() ? ruta : join(web, 'index.html');
    return new Response(readFileSync(destino), { headers: { 'content-type': MIME[extname(destino)] ?? 'application/octet-stream', 'cache-control': 'no-store' } });
  }

  async function atender(req) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response('ok');
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (url.pathname.startsWith('/functions/v1/')) {
      const f = funciones[url.pathname.split('/')[3]];
      return f ? f(req) : json({ error: 'Función no encontrada' }, 404);
    }
    const uid = idDeToken(token);
    if (url.pathname.startsWith('/rest/v1/')) return rest(req, url, uid);
    if (url.pathname.startsWith('/auth/v1/')) return auth(req, url, uid);
    if (url.pathname.startsWith('/storage/v1/object/')) return storage(req, url, uid);
    return estatico(url);
  }

  const servidor = createServer(async (entrada, salida) => {
    try {
      const trozos = [];
      for await (const t of entrada) trozos.push(t);
      const conCuerpo = !['GET', 'HEAD', 'OPTIONS'].includes(entrada.method);
      const r = await atender(new Request(origen + entrada.url, {
        method: entrada.method, headers: new Headers(Object.entries(entrada.headers).map(([k, v]) => [k, String(v)])),
        body: conCuerpo ? Buffer.concat(trozos) : undefined,
      }));
      salida.writeHead(r.status, { ...Object.fromEntries(r.headers), ...CABECERAS });
      salida.end(r.body ? Buffer.from(await r.arrayBuffer()) : undefined);
    } catch (e) {
      console.error('[servidor local]', e);
      salida.writeHead(500, { 'content-type': 'application/json', ...CABECERAS });
      salida.end(JSON.stringify({ message: e.message }));
    }
  });

  // Una persona por cada rol que usa el cliente
  const ids = {};
  for (const rol of Object.keys(CLIENTE.roles)) {
    const c = await crearCuenta(correoDemo(rol), CLAVE_DEMO);
    const nombre = { dueno: 'Dora', director: 'Dani', sistemas: 'Sam', closer: 'Ciro', setter: 'Sara', entrega: 'Eli' }[rol];
    await db.query('select interno.crear_perfil($1, $2, $3, $4)', [c.id, c.email, nombre, rol]);
    ids[rol] = c.id;
  }
  if (sembrar) await sembrar({ db, conRol, ids });
  await new Promise((ok, mal) => { servidor.once('error', mal); servidor.listen(puerto, '127.0.0.1', ok); });
  return { origen, cerrar: () => new Promise((r) => servidor.close(r)) };
}
