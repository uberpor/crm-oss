// Imita la parte de la API de datos de Supabase (PostgREST) que usa esta web, sobre Postgres en memoria.
// Todo corre con el rol y los permisos de la persona, igual que en Supabase.
// Si la web empieza a usar algo que aquí no está, responde 400 con el detalle (no inventa un resultado).
const ID = /^[a-z_][a-z0-9_]*$/;
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', ilike: 'ilike', like: 'like' };
export class NoImitado extends Error {}

const q = (n) => {
  if (!ID.test(n)) throw new NoImitado(`Nombre no imitado: ${n}`);
  return `"${n}"`;
};

export function crearRest(db, conRol) {
  const tipos = new Map();
  async function tipo(tabla, columna) {
    const k = `${tabla}.${columna}`;
    if (!tipos.has(k)) {
      const { rows } = await db.query(`select format_type(a.atttypid, a.atttypmod) as t from pg_attribute a
        where a.attrelid = to_regclass($1) and a.attname = $2 and a.attnum > 0`, [`public.${tabla}`, columna]);
      if (!rows[0]) throw Object.assign(new Error(`column ${k} does not exist`), { code: '42703' });
      tipos.set(k, rows[0].t);
    }
    return tipos.get(k);
  }
  async function expresion(tabla, columna) {
    const m = columna.match(/^(\w+)->>(\w+)$/);
    if (m) return { sql: `${q(m[1])}->>'${m[2].replace(/\W/g, '')}'`, tipo: 'text' };
    return { sql: q(columna), tipo: await tipo(tabla, columna) };
  }
  async function condicion(tabla, columna, texto, params) {
    const i = texto.indexOf('.');
    const op = texto.slice(0, i);
    const valor = texto.slice(i + 1);
    const e = await expresion(tabla, columna);
    if (op === 'is' && ['null', 'true', 'false'].includes(valor)) return `${e.sql} is ${valor}`;
    if (op === 'in') {
      params.push(JSON.stringify(valor.replace(/^\(|\)$/g, '').split(',').filter(Boolean).map((x) => x.replace(/^"|"$/g, ''))));
      return `${e.sql} = any (array(select jsonb_array_elements_text($${params.length}::text::jsonb))::${e.tipo}[])`;
    }
    if (!OPS[op]) throw new NoImitado(`Filtro no imitado: ${columna}=${texto}`);
    params.push(valor);
    return op.endsWith('like') ? `${e.sql}::text ${OPS[op]} $${params.length}::text` : `${e.sql} ${OPS[op]} $${params.length}::text::${e.tipo}`;
  }
  async function donde(tabla, consulta, params) {
    const partes = [];
    for (const [k, v] of consulta) {
      if (['select', 'order', 'limit', 'offset', 'columns'].includes(k)) continue;
      if (k === 'or') {
        const opciones = [];
        for (const parte of v.replace(/^\(|\)$/g, '').split(',')) {
          const i = parte.indexOf('.');
          opciones.push(await condicion(tabla, parte.slice(0, i), parte.slice(i + 1), params));
        }
        partes.push(`(${opciones.join(' or ')})`);
      } else partes.push(await condicion(tabla, k, v, params));
    }
    return partes.length ? ` where ${partes.join(' and ')}` : '';
  }

  async function rpc(nombre, args, uid) {
    const { rows } = await db.query(`
      select p.proretset as varias, p.prorettype = 'void'::regtype as vacia,
        coalesce((select jsonb_object_agg(x.n, format_type(x.t, null))
          from unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) as x(n, t)), '{}'::jsonb) as tipos
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [nombre]);
    const f = rows[0];
    const desconocido = f && Object.keys(args).find((k) => !f.tipos[k]);
    if (!f || desconocido) {
      throw Object.assign(new Error(`Could not find the function public.${nombre}(${Object.keys(args).join(', ')})`), { code: 'PGRST202' });
    }
    const params = [];
    const partes = Object.entries(args).map(([k, v]) => {
      params.push(v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
      return `${q(k)} => $${params.length}::text::${f.tipos[k]}`;
    });
    const llamada = `public.${q(nombre)}(${partes.join(', ')})`;
    const sql = f.varias ? `select coalesce(json_agg(t), '[]'::json)::text as j from ${llamada} t` : `select to_json(${llamada})::text as j`;
    const [fila] = await conRol(uid, async (tx) => (await tx.query(sql, params)).rows);
    return f.vacia ? null : fila.j;
  }

  return async function manejar(req, url, uid) {
    const recurso = url.pathname.replace('/rest/v1/', '');
    const json = (texto, estado = 200) => new Response(texto, { status: estado, headers: { 'content-type': 'application/json' } });
    try {
      if (recurso.startsWith('rpc/')) {
        const r = await rpc(recurso.slice(4), req.method === 'POST' ? await req.json().catch(() => ({})) : {}, uid);
        return r === null ? new Response(null, { status: 204 }) : json(r);
      }
      const tabla = recurso;
      const destino = `public.${q(tabla)}`;
      const consulta = [...url.searchParams];
      const params = [];
      if (req.method === 'GET') {
        const pedido = url.searchParams.get('select') ?? '*';
        const columnas = pedido === '*' ? '*' : pedido.split(',').map((c) => q(c.trim())).join(', ');
        let sql = `select ${columnas} from ${destino}${await donde(tabla, consulta, params)}`;
        const orden = url.searchParams.get('order');
        if (orden) {
          sql += ' order by ' + orden.split(',').map((o) => {
            const [c, dir = 'asc'] = o.split('.');
            if (!['asc', 'desc'].includes(dir)) throw new NoImitado(`Orden no imitado: ${o}`);
            return `${q(c)} ${dir}`;
          }).join(', ');
        }
        const limite = url.searchParams.get('limit');
        if (limite) sql += ` limit ${Number.parseInt(limite, 10)}`;
        const [fila] = await conRol(uid, async (tx) => (await tx.query(`select coalesce(json_agg(t), '[]'::json)::text as j from (${sql}) t`, params)).rows);
        return json(fila.j);
      }
      if (req.method === 'POST') {
        const cuerpo = await req.json();
        const filas = Array.isArray(cuerpo) ? cuerpo : [cuerpo];
        const cols = Object.keys(filas[0]).map(q).join(', ');
        await conRol(uid, (tx) => tx.query(
          `insert into ${destino} (${cols}) select ${cols} from jsonb_populate_recordset(null::${destino}, $1::text::jsonb)`, [JSON.stringify(filas)]));
        return new Response(null, { status: 201 });
      }
      if (req.method === 'PATCH' || req.method === 'DELETE') {
        let sql;
        if (req.method === 'PATCH') {
          const cuerpo = await req.json();
          params.push(JSON.stringify(cuerpo));
          const sets = Object.keys(cuerpo).map((c) => `${q(c)} = (jsonb_populate_record(null::${destino}, $1::text::jsonb)).${q(c)}`).join(', ');
          sql = `update ${destino} set ${sets}`;
        } else sql = `delete from ${destino}`;
        const filtro = await donde(tabla, consulta, params);
        if (!filtro) throw new NoImitado('Cambiar o borrar sin filtro no está permitido.');
        await conRol(uid, (tx) => tx.query(sql + filtro, params));
        return new Response(null, { status: 204 });
      }
      throw new NoImitado(`Método no imitado: ${req.method}`);
    } catch (e) {
      if (e instanceof NoImitado) console.error('[servidor local]', e.message);
      const estado = e.code === '42501' ? 403 : ['23505', '23503'].includes(e.code) ? 409 : e.code === 'PGRST202' ? 404 : 400;
      return json(JSON.stringify({ code: e.code ?? 'LOCAL', message: e.message, details: e.detail ?? null, hint: e.hint ?? null }), estado);
    }
  };
}
