// Ayudas para las pruebas de la base de datos (PGlite = Postgres real en memoria).
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const migraciones = join(aqui, '..', '..', 'supabase', 'migrations');

/** La configuración del cliente: las pruebas valen para cualquier país, zona horaria y moneda. */
export const CLIENTE = JSON.parse(readFileSync(join(aqui, '..', '..', 'cliente.json'), 'utf8'));
export const ZONA = CLIENTE.zona_horaria;
/** El celular del ejemplo sin código de país («987 654 321») y completo («+51987654321»). */
export const TEL = (() => {
  const completo = CLIENTE.telefono.ejemplo.replace(/[^0-9+]/g, '');
  return { completo, local: completo.slice(CLIENTE.telefono.prefijo.length) };
})();
/** Un monto como lo escriben los mensajes de la base, listo para buscarlo con una expresión regular. */
export function montoRe(n) {
  const cifra = new Intl.NumberFormat('en-US', { minimumFractionDigits: CLIENTE.decimales, maximumFractionDigits: CLIENTE.decimales }).format(n);
  return new RegExp(`${CLIENTE.simbolo} ${cifra}`.replace(/[$.*+?^()[\]{}|/]/g, '\\$&'));
}

// Permisos fijos para probar la lógica (los del cliente se prueban aparte, en 08_roles.test.js):
// la directora puede todo; closer y setter operan sin ver la plata; entrega ve la plata pero no toca nada;
// sistemas administra y opera, pero no vende ni cobra.
const PERMISOS_PRUEBA = {
  dueno: [true, true, true, true], director: [true, true, true, true],
  closer: [false, true, false, false], setter: [false, true, false, false],
  sistemas: [true, true, false, true], entrega: [true, false, false, false],
};

export const ID = {
  dueno: '00000000-0000-4000-8000-000000000001',
  director: '00000000-0000-4000-8000-000000000002',
  entrega: '00000000-0000-4000-8000-000000000003',
  closer: '00000000-0000-4000-8000-000000000004',
  setter: '00000000-0000-4000-8000-000000000005',
  sistemas: '00000000-0000-4000-8000-000000000006',
  extrano: '00000000-0000-4000-8000-000000000009',
};

// Las pruebas del núcleo valen para cualquier CRM: corren con el cierre del día y la comisión de fábrica, aunque este tenga
// módulos o reglas propias. Lo propio se prueba aparte (tests/modulos y tests/propio), con baseNueva({ propio: 'cliente' }).
const DE_FABRICA = `
  update interno.preguntas_cierre set activa = campo in ('conversaciones_nuevas', 'calendarios_enviados', 'agendas_logradas', 'objecion_mas_escuchada', 'idea_mas_agendas');
  create or replace function propio.monto_comisionable(p_venta_id uuid, p_monto numeric) returns numeric
    language sql stable set search_path = public, pg_temp as 'select p_monto';
  create or replace function propio.embudo(p_desde date, p_hasta date) returns jsonb
    language sql stable set search_path = public, pg_temp as $$ select '{}'::jsonb $$;`;

/** Base nueva con las migraciones (y, si se pide, los usuarios de prueba y un extraño sin perfil). */
export async function baseNueva({ usuarios = true, permisos = 'prueba', propio = 'fabrica' } = {}) {
  const db = new PGlite();
  await db.exec(readFileSync(join(aqui, 'shim-supabase.sql'), 'utf8'));
  for (const f of readdirSync(migraciones).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await db.exec(readFileSync(join(migraciones, f), 'utf8'));
    } catch (e) {
      throw new Error(`Migración ${f}: ${e.message}`);
    }
  }
  if (propio === 'fabrica') await db.exec(DE_FABRICA);
  if (permisos === 'prueba') {
    for (const [rol, v] of Object.entries(PERMISOS_PRUEBA)) {
      await db.query(`insert into public.permisos_rol (rol, ve_plata, opera, cobra, administra) values ($1, $2, $3, $4, $5)
        on conflict (rol) do update set ve_plata = excluded.ve_plata, opera = excluded.opera, cobra = excluded.cobra,
          administra = excluded.administra`, [rol, ...v]);
    }
  }
  if (usuarios) {
    const gente = [['dueno', 'Dora Dueña'], ['director', 'Dani Directora'], ['entrega', 'Eli Entrega'], ['closer', 'Ciro Closer'], ['setter', 'Sara Setter'], ['sistemas', 'Sam Sistemas']];
    for (const [rol, nombre] of gente) {
      await db.query('insert into auth.users (id, email) values ($1, $2)', [ID[rol], `${rol}@ejemplo.com`]);
      await db.query('select interno.crear_perfil($1, $2, $3, $4)', [ID[rol], `${rol}@ejemplo.com`, nombre, rol]);
    }
    await db.query(`insert into auth.users (id, email) values ($1, 'extrano@ejemplo.com')`, [ID.extrano]);
    await db.query(`insert into public.reglas_comision (beneficiario_id, pct, descuenta_reembolsos, vigente_desde)
                    values ($1, 20, true, '2020-01-01')`, [ID.director]);
  }
  return db;
}

/** Corre fn(tx) como si fuera esa persona con sesión en la web (rol authenticated + RLS). */
export async function como(db, uid, fn, { via } = {}) {
  return db.transaction(async (tx) => {
    await tx.query(
      `select set_config('role', 'authenticated', true), set_config('request.jwt.claims', $1, true),
              set_config('app.via', $2, true)`,
      [JSON.stringify({ sub: uid, role: 'authenticated' }), via ?? ''],
    );
    return fn(tx);
  });
}

/** Una sola consulta como esa persona; devuelve las filas. */
export async function q(db, uid, sql, params = []) {
  return como(db, uid, async (tx) => (await tx.query(sql, params)).rows);
}

/** Una sola consulta como esa persona; devuelve el primer valor de la primera fila. */
export async function v(db, uid, sql, params = []) {
  const filas = await q(db, uid, sql, params);
  const f = filas[0];
  return f ? Object.values(f)[0] : undefined;
}

/** Consulta como administrador de la base (sin RLS), para revisar resultados. */
/** Guarda el cierre del día con las preguntas de fábrica, como lo hace la web. */
export const guardarEod = (db, uid, fecha, calendarios_enviados, agendas_logradas, objecion_mas_escuchada, idea_mas_agendas, setter, conversaciones_nuevas) =>
  v(db, uid, 'select fn_guardar_cierre($1::date, $2::text::jsonb, $3)',
    [fecha, JSON.stringify({ calendarios_enviados, agendas_logradas, objecion_mas_escuchada, idea_mas_agendas, conversaciones_nuevas }), setter]);

export async function admin(db, sql, params = []) {
  return (await db.query(sql, params)).rows;
}

export function hoyLocal() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date());
}

export function sumarDias(fecha, dias) {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Fecha-hora ISO a N horas desde ahora. */
export function enHoras(horas) {
  return new Date(Date.now() + horas * 3600e3).toISOString();
}
