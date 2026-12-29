-- =====================================================================
-- 5/5 · Respaldo y restauración
-- El plan gratis de Supabase no hace respaldos: scripts/respaldo.mjs usa esto.
-- Solo las puede llamar el administrador de la base (no la web ni el conector).
-- Una tabla nueva tiene que agregarse aquí (una prueba lo exige), en orden:
-- primero la tabla a la que otras apuntan.
-- =====================================================================
create function interno.tablas_respaldo() returns text[]
language sql immutable set search_path = public, pg_temp
as $$
  select array['perfiles', 'ajustes', 'reglas_comision', 'meses_cerrados', 'contactos', 'contactos_calificacion',
               'eventos_contacto', 'seguimientos', 'llamadas', 'ventas', 'cobros', 'comprobantes', 'reembolsos',
               'reportes_dia', 'calendly_eventos', 'auditoria']
$$;
-- Fuera del respaldo a propósito: permisos_rol (lo crea la migración) y las claves del
-- conector (son secretas: después de restaurar cada persona crea una nueva).

create function interno.exportar() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  t text;
  v_filas jsonb;
  v_tablas jsonb := '{}'::jsonb;
  v_conteo jsonb := '{}'::jsonb;
begin
  foreach t in array interno.tablas_respaldo() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t) into v_filas;
    v_tablas := v_tablas || jsonb_build_object(t, v_filas);
    v_conteo := v_conteo || jsonb_build_object(t, jsonb_array_length(v_filas));
  end loop;
  return jsonb_build_object('version', 1, 'hecho_el', now(), 'conteo', v_conteo, 'tablas', v_tablas);
end $$;

create function interno.restaurar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t text;
  v_n bigint;
  v_faltan text;
  v_conteo jsonb := '{}'::jsonb;
begin
  if coalesce(p ->> 'version', '') <> '1' or jsonb_typeof(p -> 'tablas') is distinct from 'object' then
    raise exception 'Ese archivo no es un respaldo de este CRM.';
  end if;
  foreach t in array interno.tablas_respaldo() loop
    if jsonb_typeof(p -> 'tablas' -> t) is distinct from 'array' then
      raise exception 'Al respaldo le falta la tabla %. No se restauró nada.', t;
    end if;
  end loop;
  if exists (select 1 from public.perfiles) or exists (select 1 from public.contactos) or exists (select 1 from public.ventas) then
    raise exception 'Solo se restaura en una base vacía, para no pisar datos.';
  end if;
  select string_agg(x ->> 'email', ', ') into v_faltan
  from jsonb_array_elements(p -> 'tablas' -> 'perfiles') x
  where not exists (select 1 from auth.users u where u.id = (x ->> 'id')::uuid);
  if v_faltan is not null then
    raise exception 'Primero hay que crear estos usuarios con su mismo id: %.', v_faltan;
  end if;

  -- Sin disparadores propios: el respaldo ya trae la línea de tiempo y el historial.
  foreach t in array interno.tablas_respaldo() loop
    execute format('alter table public.%I disable trigger user', t);
  end loop;
  delete from public.ajustes;
  delete from public.auditoria;
  foreach t in array interno.tablas_respaldo() loop
    execute format('insert into public.%I overriding system value
                    select (jsonb_populate_recordset(null::public.%I, $1)).*', t, t)
      using p -> 'tablas' -> t;
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> jsonb_array_length(p -> 'tablas' -> t) then
      raise exception 'La tabla % quedó con % filas y el respaldo tiene %. No se restauró nada.',
        t, v_n, jsonb_array_length(p -> 'tablas' -> t);
    end if;
    v_conteo := v_conteo || jsonb_build_object(t, v_n);
  end loop;
  foreach t in array array['eventos_contacto', 'calendly_eventos', 'auditoria'] loop
    execute format('select setval(pg_get_serial_sequence(%L, ''id''), greatest((select coalesce(max(id), 0) from public.%I), 1))', 'public.' || t, t);
  end loop;
  -- Revisar ya los enlaces que se comprueban al final (llamadas reagendadas)
  set constraints all immediate;
  foreach t in array interno.tablas_respaldo() loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;
  return v_conteo;
end $$;

revoke all on all functions in schema interno from public, anon, authenticated;
