// La lista de «Hoy», Caja y Llamadas no se vuelven lentas a medida que se acumulan ventas y comprobantes.
// No mide tiempos (dependen de la computadora): revisa que existan los índices y que no se consulte venta por venta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admin, baseNueva, como, hoyLocal, ID, sumarDias, v } from './ayuda.js';

const db = await baseNueva();
let n = 0;
/** Una llamada de hace dos días que terminó en venta (todavía sin registrar la venta). */
async function ganada() {
  const c = await v(db, ID.dueno, 'select fn_crear_contacto(p_nombre => $1)', [`Persona ${++n}`]);
  const l = await v(db, ID.dueno, `select fn_agendar_llamada($1, now() - interval '2 days', p_agendada_el => now() - interval '3 days', p_closer_id => $2)`, [c, ID.closer]);
  await v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'venta', true)`, [l]);
  return { c, l };
}
const vender = ({ c, l }) => {
  const dia = sumarDias(hoyLocal(), -2);
  return v(db, ID.dueno, 'select fn_crear_venta($1, $2, $3::text::numeric, $4::text::jsonb, $5::date, $6)',
    [c, 'Servicio', '100', JSON.stringify([{ monto: 100, vence_el: dia }]), dia, l]);
};
const sinRegistrar = async (uid = ID.dueno) => (await v(db, uid, 'select fn_vence_hoy()')).ventas_sin_registrar.map((x) => x.id).sort();

for (const [tabla, columna] of [['comprobantes', 'cobro_id'], ['ventas', 'llamada_id']]) {
  test(`${tabla}.${columna} tiene índice`, async () => {
    const filas = await admin(db, `select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
      where i.indrelid = $1::regclass and a.attname = $2 and i.indisvalid and i.indpred is null`, [`public.${tabla}`, columna]);
    assert.ok(filas.length, `Falta el índice: cada fila que se muestra recorrería toda la tabla ${tabla}.`);
  });
}

test('«Ventas sin registrar» muestra las mismas llamadas de siempre, a cada rol', async () => {
  const sinVenta = await ganada();
  const conVenta = await ganada();
  const cancelada = await ganada();
  await vender(conVenta);
  const venta = await vender(cancelada);
  await v(db, ID.dueno, 'select fn_cancelar_venta($1, $2)', [venta, 'Se arrepintió']);
  const esperado = [sinVenta.l, cancelada.l].sort();
  // El closer no ve la plata, pero la lista le sale igual: no puede aparecerle como pendiente una venta que ya está
  for (const uid of [ID.dueno, ID.closer, ID.setter]) assert.deepEqual(await sinRegistrar(uid), esperado);
  await assert.rejects(sinRegistrar(ID.extrano), /acceso/);
});

test('«Hoy» no pregunta por la venta llamada por llamada', async () => {
  const antes = await sinRegistrar();
  const { l } = await ganada();
  await vender({ c: (await admin(db, 'select contacto_id from llamadas where id = $1', [l]))[0].contacto_id, l });
  // Si se consultara la función por una llamada que no va en la lista, esto falla
  await db.exec(`create or replace function public.llamada_tiene_venta(p_llamada_id uuid) returns boolean
    language plpgsql stable security definer set search_path = public, pg_temp as $$
    begin
      if p_llamada_id = '${l}' then raise exception 'consultó una llamada que ya tiene su venta'; end if;
      return false;
    end $$`);
  const r = await como(db, ID.dueno, async (tx) => (await tx.query('select fn_vence_hoy() as r')).rows[0].r);
  assert.deepEqual(r.ventas_sin_registrar.map((x) => x.id).sort(), antes);
});
