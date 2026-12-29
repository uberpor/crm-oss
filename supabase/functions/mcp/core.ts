// Servidor MCP del CRM (lógica pura; lo del cliente sale de _shared/cliente.ts).
// Lo usa la función web `mcp` (Deno, Supabase) y las pruebas locales (Node + PGlite).
//
// Cada pedido de Claude Code trae una clave personal. Con ella se sabe QUIÉN es,
// y todo se ejecuta dentro de una transacción con el rol `authenticated` y su id:
// la base aplica exactamente los mismos permisos (RLS) que esa persona tiene en la web.

import { CLIENTE } from '../_shared/cliente.ts';

export type Fila = Record<string, unknown>;
export type Consulta = (texto: string, parametros?: unknown[]) => Promise<Fila[]>;
export type ConTransaccion = <T>(soloLectura: boolean, trabajo: (consulta: Consulta) => Promise<T>) => Promise<T>;

export interface Dependencias {
  /** Devuelve el id de la persona dueña de la clave, o null si la clave no sirve. */
  autenticar: (clave: string) => Promise<string | null>;
  /** Abre una transacción (de solo lectura si se pide) y corre el trabajo. */
  conTransaccion: ConTransaccion;
  version?: string;
}

const NOMBRE = CLIENTE.servidor;
const LARGO_PREFIJO = CLIENTE.prefijo_clave.length + 8;
const FORMATO_CLAVE = new RegExp(`^${CLIENTE.prefijo_clave}_[0-9a-f]{64}$`);
const VERSIONES = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const LIMITE_FILAS = 500;
const LIMITE_TEXTO = 120_000;

const INSTRUCCIONES = `Conector del CRM de ventas de ${CLIENTE.marca}.
Actúas COMO la persona dueña de la clave: ves y cambias exactamente lo que ella ve y cambia en la web; la base aplica sus permisos.
Empieza con crm_quien_soy y, ante una tabla o función que no conoces, crm_esquema con 'buscar'.
Plata y estados (ventas, cobros, cuotas, reembolsos, llamadas, etapas de contacto, cierre del día) se cambian SOLO con las funciones fn_ por crm_ejecutar: ellas aplican las reglas y los candados de meses cerrados. Las tablas no dejan editarlos a mano.
Fechas y días en hora de ${CLIENTE.hora_de} (${CLIENTE.zona_horaria}); las fechas-hora ya vienen así. Montos en ${CLIENTE.moneda}.
Antes de cambiar o borrar, lee las filas exactas con crm_leer y dile a la persona qué vas a cambiar. Un dato que no existe es SIN DATO, nunca cero.`;

const HERRAMIENTAS = [
  {
    name: 'crm_quien_soy',
    description: 'Quién eres en el CRM (nombre, rol, permisos), la clave que estás usando y la fecha de hoy del negocio. Úsala primero.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'crm_esquema',
    description: 'Tablas, vistas (v_…), columnas y funciones fn_ que puedes usar, con su explicación. Las funciones dicen si son de consulta (crm_consultar) o de cambio (crm_ejecutar) y qué argumentos llevan.',
    inputSchema: {
      type: 'object',
      properties: { buscar: { type: 'string', description: 'Filtra por palabra (por ejemplo "cobro", "llamada", "plata").' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'crm_leer',
    description: 'Lee filas de una tabla o vista. Las vistas v_contactos, v_llamadas, v_ventas y v_cobros traen nombres y totales listos. Filtros: {"columna": valor} o {"columna": {"gte": "2026-11-01"}}; operadores eq, neq, gt, gte, lt, lte, like, ilike, in (lista), is (null, true o false).',
    inputSchema: {
      type: 'object',
      properties: {
        tabla: { type: 'string', description: 'Nombre de la tabla o vista, por ejemplo v_llamadas.' },
        columnas: { type: 'array', items: { type: 'string' }, description: 'Columnas a traer (por defecto todas).' },
        filtros: { type: 'object', description: 'Condiciones que deben cumplirse todas.' },
        orden: { type: 'string', description: 'Columna para ordenar; con "-" adelante es descendente (por ejemplo "-inicio").' },
        limite: { type: 'integer', minimum: 1, maximum: LIMITE_FILAS, description: 'Máximo de filas (50 por defecto).' },
        desde: { type: 'integer', minimum: 0, description: 'Saltar las primeras N filas (para paginar).' },
      },
      required: ['tabla'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'crm_consultar',
    description: 'Llama una función fn_ de SOLO LECTURA (por ejemplo fn_plata, fn_embudo, fn_comision, fn_vence_hoy). Corre en una transacción de solo lectura.',
    inputSchema: {
      type: 'object',
      properties: {
        funcion: { type: 'string', description: 'Nombre de la función, por ejemplo fn_plata.' },
        argumentos: { type: 'object', description: 'Argumentos por nombre, por ejemplo {"p_desde": "2026-11-01", "p_hasta": "2026-11-30"}.' },
      },
      required: ['funcion'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'crm_ejecutar',
    description: 'Llama una función fn_ que CAMBIA datos (agendar, cargar resultado, crear venta, registrar pago, reembolso, cierre del día…). Es la única forma de mover plata y estados. Pide permiso a la persona antes.',
    inputSchema: {
      type: 'object',
      properties: {
        funcion: { type: 'string', description: 'Nombre de la función, por ejemplo fn_registrar_pago.' },
        argumentos: { type: 'object', description: 'Argumentos por nombre, por ejemplo {"p_cobro_id": "…", "p_medio": "transferencia"}.' },
      },
      required: ['funcion'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'crm_insertar',
    description: 'Inserta UNA fila en una tabla que lo permite (por ejemplo seguimientos o contactos con sus datos básicos). Devuelve la fila creada.',
    inputSchema: {
      type: 'object',
      properties: { tabla: { type: 'string' }, fila: { type: 'object', description: 'Columnas y valores.' } },
      required: ['tabla', 'fila'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'crm_actualizar',
    description: 'Cambia columnas sueltas de UNA fila por su id (datos de contacto, notas, link de Fathom…). Plata y estados no se cambian así: usa crm_ejecutar.',
    inputSchema: {
      type: 'object',
      properties: {
        tabla: { type: 'string' },
        id: { type: 'string', description: 'id de la fila.' },
        cambios: { type: 'object', description: 'Columnas y nuevos valores.' },
      },
      required: ['tabla', 'id', 'cambios'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: 'crm_borrar',
    description: 'Borra UNA fila por su id, si tu rol lo permite (por ejemplo un seguimiento). Lee la fila antes y confirma con la persona.',
    inputSchema: {
      type: 'object',
      properties: { tabla: { type: 'string' }, id: { type: 'string' } },
      required: ['tabla', 'id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
];

class ErrorUsuario extends Error {}

// ---------------------------------------------------------------------
// Catálogo (se lee como la persona: solo aparece lo que puede usar)
// ---------------------------------------------------------------------
interface Columna {
  tabla: string; tipo_relacion: string; columna: string; tipo: string; obligatoria: boolean;
  descripcion: string | null; leer: boolean; insertar: boolean; actualizar: boolean;
}
interface Argumento { nombre: string; tipo: string; opcional: boolean }
interface Funcion {
  nombre: string; clase: 'consulta' | 'cambio'; argumentos: Argumento[]; devuelve: string; descripcion: string | null;
}

async function columnas(c: Consulta): Promise<Columna[]> {
  const filas = await c(`
    select cl.relname as tabla, case cl.relkind when 'v' then 'vista' else 'tabla' end as tipo_relacion,
           a.attname as columna, format_type(a.atttypid, a.atttypmod) as tipo, a.attnotnull as obligatoria,
           col_description(cl.oid, a.attnum) as descripcion,
           has_column_privilege(cl.oid, a.attnum, 'SELECT') as leer,
           has_column_privilege(cl.oid, a.attnum, 'INSERT') as insertar,
           has_column_privilege(cl.oid, a.attnum, 'UPDATE') as actualizar
    from pg_class cl
    join pg_namespace n on n.oid = cl.relnamespace
    join pg_attribute a on a.attrelid = cl.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname = 'public' and cl.relkind in ('r', 'v')
      and has_table_privilege(cl.oid, 'SELECT')
    order by cl.relname, a.attnum`);
  return filas as unknown as Columna[];
}

async function funciones(c: Consulta): Promise<Funcion[]> {
  const filas = await c(`
    select p.proname as nombre,
           case when p.provolatile = 'v' then 'cambio' else 'consulta' end as clase,
           coalesce((
             select json_agg(json_build_object('nombre', x.nombre, 'tipo', format_type(x.tipo, null),
                                               'opcional', x.pos > p.pronargs - p.pronargdefaults) order by x.pos)
             from unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) with ordinality as x(nombre, tipo, pos)
           ), '[]'::json) as argumentos,
           pg_get_function_result(p.oid) as devuelve,
           obj_description(p.oid, 'pg_proc') as descripcion
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'fn\\_%' and has_function_privilege(p.oid, 'EXECUTE')
    order by p.proname`);
  return filas.map((f) => ({
    ...(f as unknown as Funcion),
    argumentos: typeof f.argumentos === 'string' ? JSON.parse(f.argumentos as string) : (f.argumentos as Argumento[]),
  }));
}

const comillas = (id: string) => '"' + id.replace(/"/g, '""') + '"';

function valorParametro(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'object') return JSON.stringify(valor);
  return String(valor);
}

function columnasDe(catalogo: Columna[], tabla: unknown): Map<string, Columna> {
  if (typeof tabla !== 'string' || !tabla) throw new ErrorUsuario('Falta "tabla".');
  const cols = catalogo.filter((c) => c.tabla === tabla);
  if (!cols.length) {
    const nombres = [...new Set(catalogo.map((c) => c.tabla))].join(', ');
    throw new ErrorUsuario(`No existe la tabla o vista "${tabla}" (o tu rol no la ve). Puedes usar: ${nombres}.`);
  }
  return new Map(cols.map((c) => [c.columna, c]));
}

function exigirColumna(cols: Map<string, Columna>, nombre: string, tabla: string): Columna {
  const c = cols.get(nombre);
  if (!c) throw new ErrorUsuario(`La tabla ${tabla} no tiene la columna "${nombre}". Columnas: ${[...cols.keys()].join(', ')}.`);
  return c;
}

const OPERADORES: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' };

function armarFiltros(cols: Map<string, Columna>, tabla: string, filtros: unknown, params: unknown[]): string[] {
  if (filtros === undefined || filtros === null) return [];
  if (typeof filtros !== 'object' || Array.isArray(filtros)) throw new ErrorUsuario('"filtros" es un objeto {"columna": valor}.');
  const partes: string[] = [];
  for (const [nombre, cond] of Object.entries(filtros as Record<string, unknown>)) {
    const col = exigirColumna(cols, nombre, tabla);
    const pares: [string, unknown][] =
      cond !== null && typeof cond === 'object' && !Array.isArray(cond) ? Object.entries(cond as Record<string, unknown>) : [['eq', cond]];
    for (const [op, valor] of pares) {
      const izq = comillas(nombre);
      if (op === 'is') {
        if (valor === null || valor === 'null') partes.push(`${izq} is null`);
        else if (valor === true || valor === 'true') partes.push(`${izq} is true`);
        else if (valor === false || valor === 'false') partes.push(`${izq} is false`);
        else if (valor === 'not null') partes.push(`${izq} is not null`);
        else throw new ErrorUsuario('El operador "is" acepta null, "not null", true o false.');
      } else if (op === 'in') {
        if (!Array.isArray(valor) || !valor.length) throw new ErrorUsuario('El operador "in" lleva una lista con valores.');
        params.push(JSON.stringify(valor.map(valorParametro)));
        partes.push(`${izq} = any (array(select jsonb_array_elements_text($${params.length}::jsonb))::${col.tipo}[])`);
      } else if (OPERADORES[op]) {
        if (valor === null) {
          if (op === 'eq') { partes.push(`${izq} is null`); continue; }
          if (op === 'neq') { partes.push(`${izq} is not null`); continue; }
          throw new ErrorUsuario(`"${op}" no acepta null.`);
        }
        params.push(valorParametro(valor));
        const der = op === 'like' || op === 'ilike' ? `$${params.length}::text` : `$${params.length}::${col.tipo}`;
        const izqTexto = op === 'like' || op === 'ilike' ? `${izq}::text` : izq;
        partes.push(`${izqTexto} ${OPERADORES[op]} ${der}`);
      } else {
        throw new ErrorUsuario(`Operador desconocido "${op}". Usa: ${[...Object.keys(OPERADORES), 'in', 'is'].join(', ')}.`);
      }
    }
  }
  return partes;
}

function recortar(datos: unknown): string {
  const texto = JSON.stringify(datos, null, 1);
  if (texto.length <= LIMITE_TEXTO) return texto;
  return texto.slice(0, LIMITE_TEXTO) + '\n… (resultado recortado: pide menos filas o columnas)';
}

// ---------------------------------------------------------------------
// Herramientas
// ---------------------------------------------------------------------
async function prepararSesion(c: Consulta, uid: string) {
  await c(
    `select set_config('role', 'authenticated', true),
            set_config('request.jwt.claims', $1, true),
            set_config('request.jwt.claim.sub', $2, true),
            set_config('app.via', 'conector', true),
            set_config('timezone', $3, true)`,
    [JSON.stringify({ sub: uid, role: 'authenticated', aud: 'authenticated' }), uid, CLIENTE.zona_horaria],
  );
}

async function llamarFuncion(c: Consulta, clase: 'consulta' | 'cambio', args: Record<string, unknown>) {
  const nombre = args.funcion;
  if (typeof nombre !== 'string' || !nombre) throw new ErrorUsuario('Falta "funcion".');
  const lista = await funciones(c);
  const f = lista.find((x) => x.nombre === nombre);
  if (!f) {
    throw new ErrorUsuario(`No existe la función "${nombre}" (o tu rol no puede usarla). Funciones de ${clase}: ${
      lista.filter((x) => x.clase === clase).map((x) => x.nombre).join(', ')}.`);
  }
  if (f.clase !== clase) {
    throw new ErrorUsuario(clase === 'consulta'
      ? `${nombre} cambia datos: úsala con crm_ejecutar (y pide permiso antes).`
      : `${nombre} es de solo lectura: úsala con crm_consultar.`);
  }
  const valores = (args.argumentos ?? {}) as Record<string, unknown>;
  if (typeof valores !== 'object' || Array.isArray(valores)) throw new ErrorUsuario('"argumentos" es un objeto {"p_nombre": valor}.');
  const params: unknown[] = [];
  const partes: string[] = [];
  for (const [k, val] of Object.entries(valores)) {
    const a = f.argumentos.find((x) => x.nombre === k);
    if (!a) throw new ErrorUsuario(`${nombre} no tiene el argumento "${k}". Lleva: ${f.argumentos.map((x) => x.nombre).join(', ') || 'ninguno'}.`);
    params.push(valorParametro(val));
    partes.push(`${comillas(k)} => $${params.length}::${a.tipo}`);
  }
  const faltan = f.argumentos.filter((a) => !a.opcional && !(a.nombre in valores));
  if (faltan.length) throw new ErrorUsuario(`A ${nombre} le falta: ${faltan.map((a) => a.nombre).join(', ')}.`);
  const filas = await c(`select * from public.${comillas(nombre)}(${partes.join(', ')})`, params);
  if (/^TABLE\(|^SETOF/.test(f.devuelve)) return filas;
  const valor = filas[0] ? Object.values(filas[0])[0] : null;
  if (f.devuelve === 'void') return { ok: true };
  return valor;
}

async function herramienta(nombre: string, args: Record<string, unknown>, uid: string, clave: string, deps: Dependencias) {
  const soloLectura = ['crm_quien_soy', 'crm_esquema', 'crm_leer', 'crm_consultar'].includes(nombre);
  if (!HERRAMIENTAS.some((h) => h.name === nombre)) throw new ErrorUsuario(`Herramienta desconocida: ${nombre}`);
  return deps.conTransaccion(soloLectura, async (c) => {
    await prepararSesion(c, uid);
    switch (nombre) {
      case 'crm_quien_soy': {
        const [yo] = await c(`
          select p.nombre, p.email, p.rol, public.ve_plata() as ve_la_plata, public.puede_operar() as puede_operar,
                 public.puede_cobrar() as puede_cobrar, public.es_admin() as es_admin, public.hoy_local() as hoy_local,
                 to_char(now() at time zone public.zona_horaria(), 'YYYY-MM-DD HH24:MI') as ahora_local,
                 (select nombre_marca from public.ajustes) as marca,
                 (select json_build_object('nombre', k.nombre, 'prefijo', k.prefijo, 'vence_el', k.vence_el)
                    from public.claves_conector k where k.perfil_id = p.id and k.prefijo = $2 and k.revocada_el is null
                    order by k.creada_el desc limit 1) as clave
          from public.perfiles p where p.id = $1`, [uid, clave.slice(0, LARGO_PREFIJO)]);
        if (!yo) throw new ErrorUsuario('Tu usuario no tiene perfil activo en el CRM.');
        return {
          ...yo,
          zona_horaria: CLIENTE.zona_horaria,
          moneda: CLIENTE.moneda,
          reglas: [
            'Plata y estados solo con crm_ejecutar y funciones fn_.',
            'Lee antes de cambiar y di qué vas a cambiar.',
            'Un dato que no existe es SIN DATO, nunca cero.',
          ],
        };
      }
      case 'crm_esquema': {
        const buscar = typeof args.buscar === 'string' ? args.buscar.toLowerCase().trim() : '';
        const cols = await columnas(c);
        const fns = await funciones(c);
        const [{ tipos }] = await c(`
          select json_object_agg(t.typname, (select json_agg(e.enumlabel order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)) as tipos
          from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public' and t.typtype = 'e'`);
        const tablas: Record<string, { tipo: string; descripcion: string | null; columnas: unknown[] }> = {};
        const [{ descripciones }] = await c(`
          select json_object_agg(cl.relname, obj_description(cl.oid, 'pg_class')) as descripciones
          from pg_class cl join pg_namespace n on n.oid = cl.relnamespace where n.nspname = 'public' and cl.relkind in ('r', 'v')`);
        const desc = (typeof descripciones === 'string' ? JSON.parse(descripciones) : descripciones) as Record<string, string | null>;
        for (const col of cols) {
          const t = (tablas[col.tabla] ??= { tipo: col.tipo_relacion, descripcion: desc[col.tabla] ?? null, columnas: [] });
          t.columnas.push({
            columna: col.columna, tipo: col.tipo, ...(col.descripcion ? { descripcion: col.descripcion } : {}),
            ...(col.insertar || col.actualizar ? { editable_directo: [col.insertar && 'insertar', col.actualizar && 'actualizar'].filter(Boolean) } : {}),
          });
        }
        const coincide = (texto: string) => !buscar || texto.toLowerCase().includes(buscar);
        return {
          como_usar: 'Tablas y vistas → crm_leer. Funciones "consulta" → crm_consultar. Funciones "cambio" → crm_ejecutar. Solo las columnas con editable_directo se tocan con crm_insertar/crm_actualizar.',
          tablas: Object.fromEntries(Object.entries(tablas).filter(([n, t]) => coincide(n + ' ' + (t.descripcion ?? '') + ' ' + JSON.stringify(t.columnas)))),
          funciones: fns.filter((f) => coincide(f.nombre + ' ' + (f.descripcion ?? ''))),
          valores_posibles: typeof tipos === 'string' ? JSON.parse(tipos) : tipos,
        };
      }
      case 'crm_leer': {
        const cat = await columnas(c);
        const tabla = String(args.tabla ?? '');
        const cols = columnasDe(cat, tabla);
        const elegidas = Array.isArray(args.columnas) && args.columnas.length
          ? (args.columnas as unknown[]).map((x) => exigirColumna(cols, String(x), tabla).columna)
          : [...cols.values()].filter((x) => x.leer).map((x) => x.columna);
        const params: unknown[] = [];
        const donde = armarFiltros(cols, tabla, args.filtros, params);
        let orden = '';
        if (typeof args.orden === 'string' && args.orden.trim()) {
          let o = args.orden.trim();
          let dir = 'asc';
          if (o.startsWith('-')) { dir = 'desc'; o = o.slice(1); }
          const m = o.match(/^(.+)\.(asc|desc)$/);
          if (m) { o = m[1]; dir = m[2]; }
          exigirColumna(cols, o, tabla);
          orden = ` order by ${comillas(o)} ${dir} nulls last`;
        }
        const limite = Math.min(Math.max(Number(args.limite ?? 50) || 50, 1), LIMITE_FILAS);
        const desde = Math.max(Number(args.desde ?? 0) || 0, 0);
        const filas = await c(
          `select ${elegidas.map(comillas).join(', ')} from public.${comillas(tabla)}` +
          (donde.length ? ` where ${donde.join(' and ')}` : '') + orden + ` limit ${limite + 1} offset ${desde}`,
          params,
        );
        const hayMas = filas.length > limite;
        return { tabla, filas: filas.slice(0, limite), cantidad: Math.min(filas.length, limite), hay_mas: hayMas, ...(hayMas ? { siguiente_desde: desde + limite } : {}) };
      }
      case 'crm_consultar':
        return llamarFuncion(c, 'consulta', args);
      case 'crm_ejecutar':
        return llamarFuncion(c, 'cambio', args);
      case 'crm_insertar': {
        const cat = await columnas(c);
        const tabla = String(args.tabla ?? '');
        const cols = columnasDe(cat, tabla);
        const fila = args.fila as Record<string, unknown>;
        if (!fila || typeof fila !== 'object' || Array.isArray(fila) || !Object.keys(fila).length) throw new ErrorUsuario('"fila" es un objeto con columnas y valores.');
        const nombres: string[] = [];
        const valores: string[] = [];
        const params: unknown[] = [];
        for (const [k, val] of Object.entries(fila)) {
          const col = exigirColumna(cols, k, tabla);
          if (!col.insertar) throw new ErrorUsuario(`La columna ${tabla}.${k} no se carga directo. Si es plata o estado, usa crm_ejecutar con la función fn_ que corresponde.`);
          params.push(valorParametro(val));
          nombres.push(comillas(k));
          valores.push(`$${params.length}::${col.tipo}`);
        }
        const [creada] = await c(`insert into public.${comillas(tabla)} (${nombres.join(', ')}) values (${valores.join(', ')}) returning *`, params);
        return { creada };
      }
      case 'crm_actualizar': {
        const cat = await columnas(c);
        const tabla = String(args.tabla ?? '');
        const cols = columnasDe(cat, tabla);
        if (!cols.has('id')) throw new ErrorUsuario(`${tabla} no se actualiza por id.`);
        if (typeof args.id !== 'string' || !args.id) throw new ErrorUsuario('Falta "id".');
        const cambios = args.cambios as Record<string, unknown>;
        if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios) || !Object.keys(cambios).length) throw new ErrorUsuario('"cambios" es un objeto con columnas y valores nuevos.');
        const params: unknown[] = [args.id];
        const sets: string[] = [];
        for (const [k, val] of Object.entries(cambios)) {
          const col = exigirColumna(cols, k, tabla);
          if (!col.actualizar) throw new ErrorUsuario(`La columna ${tabla}.${k} no se cambia directo. Si es plata o estado, usa crm_ejecutar con la función fn_ que corresponde (crm_esquema te las lista).`);
          params.push(valorParametro(val));
          sets.push(`${comillas(k)} = $${params.length}::${col.tipo}`);
        }
        const filas = await c(`update public.${comillas(tabla)} set ${sets.join(', ')} where id = $1::${cols.get('id')!.tipo} returning *`, params);
        if (!filas.length) throw new ErrorUsuario('No encontré esa fila o tu rol no puede cambiarla.');
        return { actualizada: filas[0] };
      }
      case 'crm_borrar': {
        const cat = await columnas(c);
        const tabla = String(args.tabla ?? '');
        const cols = columnasDe(cat, tabla);
        if (!cols.has('id')) throw new ErrorUsuario(`${tabla} no se borra por id.`);
        if (typeof args.id !== 'string' || !args.id) throw new ErrorUsuario('Falta "id".');
        const filas = await c(`delete from public.${comillas(tabla)} where id = $1::${cols.get('id')!.tipo} returning *`, [args.id]);
        if (!filas.length) throw new ErrorUsuario('No encontré esa fila o tu rol no puede borrarla.');
        return { borrada: filas[0] };
      }
    }
    throw new ErrorUsuario(`Herramienta desconocida: ${nombre}`);
  });
}

function explicarError(e: unknown): string {
  const err = e as { message?: string; code?: string };
  const msg = err?.message ?? String(e);
  if (err?.code === '42501' && /permission denied/.test(msg)) {
    return `${msg}. Tu rol no puede hacer eso directo: si es plata o estado, usa crm_ejecutar con la función fn_ que corresponde (crm_esquema te las lista).`;
  }
  if (/row-level security/.test(msg)) return `${msg}. Los permisos de tu rol no lo permiten.`;
  if (err?.code === '22P02' || err?.code === '22007' || err?.code === '22008') return `Dato mal escrito: ${msg}`;
  if (err?.code === '23505') return `Ya existe: ${msg}`;
  if (err?.code === '23503') return `Está enlazado con otros datos (no se puede): ${msg}`;
  if (err?.code === '25006') return 'Esta consulta intentó cambiar datos: usa crm_ejecutar.';
  return msg;
}

// ---------------------------------------------------------------------
// JSON-RPC sobre HTTP (MCP "Streamable HTTP" sin sesión, respuestas JSON)
// ---------------------------------------------------------------------
interface Mensaje { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }

function json(cuerpo: unknown, estado = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json', ...extra } });
}

async function responder(m: Mensaje, uid: string, clave: string, deps: Dependencias) {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
  const falla = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
  switch (m.method) {
    case 'initialize': {
      const pedida = String(m.params?.protocolVersion ?? '');
      const version = /^\d{4}-\d{2}-\d{2}$/.test(pedida) && pedida >= '2025-03-26' ? pedida : VERSIONES[1];
      return ok({
        protocolVersion: VERSIONES.includes(pedida) ? pedida : version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: NOMBRE, title: `CRM ${CLIENTE.marca}`, version: deps.version ?? '1.0.0' },
        instructions: INSTRUCCIONES,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: HERRAMIENTAS });
    case 'tools/call': {
      const nombre = String(m.params?.name ?? '');
      const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const resultado = await herramienta(nombre, args, uid, clave, deps);
        return ok({ content: [{ type: 'text', text: recortar(resultado) }] });
      } catch (e) {
        return ok({ content: [{ type: 'text', text: 'Error: ' + (e instanceof ErrorUsuario ? e.message : explicarError(e)) }], isError: true });
      }
    }
    case 'resources/list':
      return ok({ resources: [] });
    case 'prompts/list':
      return ok({ prompts: [] });
    default:
      return falla(-32601, `Método no soportado: ${m.method}`);
  }
}

export function crearManejador(deps: Dependencias) {
  return async function manejar(req: Request): Promise<Response> {
    if (req.method === 'GET' || req.method === 'DELETE') {
      return new Response(null, { status: 405, headers: { allow: 'POST' } });
    }
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });

    const auth = req.headers.get('authorization') ?? '';
    const clave = auth.replace(/^Bearer\s+/i, '').trim();
    if (!FORMATO_CLAVE.test(clave)) {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Falta la clave del CRM o está mal copiada. Créala en Ajustes → Claude Code y guárdala con CONECTAR-CRM.' } }, 401);
    }
    let uid: string | null;
    try {
      uid = await deps.autenticar(clave);
    } catch (e) {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'No pude revisar la clave: ' + explicarError(e) } }, 500);
    }
    if (!uid) {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'La clave no sirve: venció, la revocaron o tu usuario está desactivado. Crea otra en Ajustes → Claude Code.' } }, 401);
    }

    let cuerpo: unknown;
    try {
      cuerpo = await req.json();
    } catch {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }, 400);
    }
    const lote = Array.isArray(cuerpo);
    const mensajes = (lote ? cuerpo : [cuerpo]) as Mensaje[];
    const respuestas: unknown[] = [];
    for (const m of mensajes) {
      if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
        respuestas.push({ jsonrpc: '2.0', id: (m as Mensaje)?.id ?? null, error: { code: -32600, message: 'Pedido inválido' } });
        continue;
      }
      if (m.id === undefined || m.id === null) continue; // notificación: no lleva respuesta
      respuestas.push(await responder(m, uid, clave, deps));
    }
    if (!respuestas.length) return new Response(null, { status: 202 });
    return json(lote ? respuestas : respuestas[0]);
  };
}
