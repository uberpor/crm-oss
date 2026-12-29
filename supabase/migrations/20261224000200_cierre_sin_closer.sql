-- =====================================================================
-- El closer consulta el cierre del día, pero no lo carga (decidido por Nicolás el 24/12/2026: el closer nunca settea)
-- La pantalla ya no le muestra el formulario; esto lo impide también en la base. Va en la tabla, y no en una función,
-- para que valga por cualquier camino (fn_guardar_eod, la vieja fn_guardar_dia o una futura).
-- Los cierres que un closer cargó antes no cambian, y quien administra los puede corregir.
-- =====================================================================

create function interno.cierre_sin_closer() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform interno.exigir(public.mi_rol() is distinct from 'closer', 'El cierre del día lo carga quien agenda: el closer solo lo consulta.');
  return new;
end $$;
comment on function interno.cierre_sin_closer is 'Impide que un closer cargue o corrija el cierre del día.';
revoke all on function interno.cierre_sin_closer() from public, anon, authenticated;

create trigger cierre_sin_closer before insert or update on public.reportes_dia
  for each row execute function interno.cierre_sin_closer();
