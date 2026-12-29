-- =====================================================================
-- Rendimiento: «Hoy», Caja y Llamadas no se vuelven lentas al acumular ventas y comprobantes (Nicolás, 27/12/2026)
-- No cambia ningún dato ni ningún número: solo cómo se buscan.
-- =====================================================================

-- 1) Cada cuota cuenta sus comprobantes y cada llamada mira si tiene venta: sin índice, recorrían la tabla entera por fila
create index if not exists comprobantes_cobro on public.comprobantes (cobro_id);
create index if not exists ventas_llamada on public.ventas (llamada_id);

-- 2) «Ventas sin registrar» se resuelve en una sola consulta, no preguntando por cada llamada ganada.
--    Es la misma regla de llamada_tiene_venta; quién puede entrar ya lo revisa la primera línea.
create or replace function public.fn_vence_hoy()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_hoy date := public.hoy_local();
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  return jsonb_build_object(
    'hoy', v_hoy,
    'cuotas_hoy', case when public.ve_plata() then coalesce((select jsonb_agg(to_jsonb(c) order by c.contacto_nombre) from public.v_cobros c
                             where c.estado = 'pendiente' and c.venta_estado = 'activa' and c.vence_el = v_hoy), '[]'::jsonb) end,
    'cuotas_en_mora', case when public.ve_plata() then coalesce((select jsonb_agg(to_jsonb(c) order by c.vence_el) from public.v_cobros c
                             where c.estado = 'pendiente' and c.venta_estado = 'activa' and c.vence_el < v_hoy), '[]'::jsonb) end,
    'llamadas_hoy', coalesce((select jsonb_agg(to_jsonb(l) order by l.inicio) from public.v_llamadas l
                             where l.dia_local = v_hoy and l.estado <> 'reagendada'), '[]'::jsonb),
    'llamadas_sin_resultado', coalesce((select jsonb_agg(to_jsonb(l) order by l.inicio) from public.v_llamadas l
                             where l.estado = 'agendada' and l.inicio < now() and l.dia_local < v_hoy), '[]'::jsonb),
    'ventas_sin_registrar', coalesce((select jsonb_agg(to_jsonb(l) order by l.inicio) from public.v_llamadas l
                             where l.resultado = 'venta' and not exists (
                               select 1 from public.ventas v where v.llamada_id = l.id and v.estado <> 'cancelada')), '[]'::jsonb),
    'seguimientos', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'contacto_id', s.contacto_id,
                             'contacto_nombre', c.nombre, 'telefono', c.telefono, 'para_el', s.para_el, 'nota', s.nota) order by s.para_el)
                             from public.seguimientos s join public.contactos c on c.id = s.contacto_id
                             where not s.hecho and s.para_el <= v_hoy), '[]'::jsonb)
  );
end $$;
