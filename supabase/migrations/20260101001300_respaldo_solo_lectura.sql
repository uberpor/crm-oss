-- 13 · El respaldo corre con el usuario de solo lectura de Supabase (17/12/2026).
-- respaldo.mjs llama a interno.exportar() con `supabase db query --read-only`, que entra como
-- supabase_read_only_user. Ese usuario ya lee todas las tablas (pg_read_all_data), pero no podía ejecutar
-- exportar() porque las funciones de «interno» no se le dan a nadie. Esto le da solo esa función:
-- no ve nada que no pudiera leer ya, y la transacción es de solo lectura.
-- En una base sin ese usuario (por ejemplo, otra que no sea Supabase) no hace nada.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_read_only_user') then
    grant execute on function interno.exportar() to supabase_read_only_user;
  end if;
end $$;
