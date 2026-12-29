-- =====================================================================
-- Métricas de Instagram solas, una vez al día, y el permiso de Meta que se renueva antes de vencer
-- · Es opcional: no corre nada hasta que alguien llama a interno.metricas_programar (scripts/conectar-metricas.mjs).
-- · La tarea se fija CADA HORA si toca. Así sirve para cualquier zona horaria, también con cambio de hora, y reintenta sola:
--   desde las 6 de la mañana del negocio, y si falla, 1, 3 y 6 horas después. Con una que salga bien, ese día no repite.
-- · El permiso de Meta dura 60 días y cada renovación da una clave NUEVA. Se guarda en el Vault de Supabase (cifrada), nunca
--   en una tabla: no sale en la web, en el respaldo ni en el historial. Aquí solo quedan las fechas y el último error.
-- =====================================================================

-- 1) Estado. En «interno»: nadie lo lee directo y no va al respaldo (en otro proyecto no serviría).
create table interno.metricas_tarea (
  unica        boolean primary key default true check (unica),
  programada_el timestamptz not null default now(),
  dia          date,
  intentos     integer not null default 0,
  ultimo_el    timestamptz
);
comment on table interno.metricas_tarea is 'La actualización diaria de métricas: una fila si está encendida. dia e intentos: cuántas veces se probó hoy.';

create table interno.metricas_conexion (
  fuente       text primary key check (fuente in ('meta')),
  huella       text not null,
  conectada_el timestamptz not null default now(),
  vence_el     timestamptz,
  renovada_el  timestamptz,
  intento_el   timestamptz,
  error        text check (length(error) <= 500),
  error_el     timestamptz
);
comment on table interno.metricas_conexion is 'Fechas del permiso de Meta. huella: sha-256 de la clave que se pegó, para saber si pegaron otra. La clave renovada está en el Vault (metricas_meta).';
alter table interno.metricas_tarea enable row level security;
alter table interno.metricas_conexion enable row level security;

-- 2) El Vault
create function interno.guardar_en_vault(p_nombre text, p_valor text, p_para text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  select id into v_id from vault.secrets where name = p_nombre;
  if v_id is null then perform vault.create_secret(p_valor, p_nombre, p_para);
  else perform vault.update_secret(v_id, p_valor); end if;
end $$;

create function interno.leer_del_vault(p_nombre text) returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select decrypted_secret from vault.decrypted_secrets where name = p_nombre $$;

-- 3) El permiso de Meta. p_huella es la de la clave pegada en los secretos: si cambia, manda la nueva y se olvida la renovada.
create function interno.metricas_clave(p_huella text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c interno.metricas_conexion;
  v_renovar boolean;
begin
  insert into interno.metricas_conexion (fuente, huella) values ('meta', p_huella) on conflict (fuente) do nothing;
  select * into c from interno.metricas_conexion where fuente = 'meta' for update;
  if c.huella <> p_huella then
    delete from vault.secrets where name = 'metricas_meta';
    update interno.metricas_conexion set huella = p_huella, conectada_el = now(), vence_el = null, renovada_el = null, intento_el = null, error = null, error_el = null
      where fuente = 'meta' returning * into c;
  end if;
  -- Se renueva con 30 días de margen (o si no se sabe cuándo vence), una vez por día. Marcarlo aquí evita dos a la vez.
  v_renovar := (c.vence_el is null or c.vence_el < now() + interval '30 days') and (c.intento_el is null or c.intento_el < now() - interval '20 hours');
  if v_renovar then update interno.metricas_conexion set intento_el = now() where fuente = 'meta'; end if;
  return jsonb_build_object('clave', interno.leer_del_vault('metricas_meta'), 'renovar', v_renovar);
end $$;
comment on function interno.metricas_clave is 'La clave de Meta que vale hoy (vacía = la que se pegó) y si toca renovarla. Solo para la función web metricas.';

create function interno.metricas_renovada(p_huella text, p_clave text, p_segundos integer) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update interno.metricas_conexion set renovada_el = now(), vence_el = now() + make_interval(secs => p_segundos), error = null, error_el = null
    where fuente = 'meta' and huella = p_huella;
  if found then perform interno.guardar_en_vault('metricas_meta', p_clave, 'Permiso de Instagram renovado por el CRM'); end if;
end $$;

create function interno.metricas_no_renovada(p_huella text, p_detalle text) returns void
language sql security definer set search_path = public, pg_temp
as $$ update interno.metricas_conexion set error = left(p_detalle, 500), error_el = now() where fuente = 'meta' and huella = p_huella $$;

-- 4) La tarea diaria
create function interno.metricas_toca(p_ahora timestamptz default now()) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare t interno.metricas_tarea;
  v_local timestamp := p_ahora at time zone public.zona_horaria();
begin
  select * into t from interno.metricas_tarea;
  if not found or v_local::time < time '06:00' then return false; end if;
  if exists (select 1 from public.importaciones_contenido where estado = 'ok' and fuente <> 'csv'
             and (hecha_el at time zone public.zona_horaria())::date = v_local::date) then return false; end if;
  if t.dia is distinct from v_local::date then return true; end if;
  return t.intentos < 4 and t.ultimo_el <= p_ahora - make_interval(hours => (array[1, 3, 6])[t.intentos]) + interval '10 minutes';
end $$;

create function interno.metricas_disparar(p_ahora timestamptz default now()) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_dia date := (p_ahora at time zone public.zona_horaria())::date;
begin
  perform 1 from interno.metricas_tarea for update;
  if not interno.metricas_toca(p_ahora) then return false; end if;
  update interno.metricas_tarea set intentos = case when dia = v_dia then intentos + 1 else 1 end, dia = v_dia, ultimo_el = p_ahora;
  perform net.http_post(
    url := interno.leer_del_vault('metricas_url'),
    headers := jsonb_build_object('content-type', 'application/json', 'x-crm-secreto', interno.leer_del_vault('metricas_tarea')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
  return true;
end $$;
comment on function interno.metricas_disparar is 'La corre pg_cron cada hora. Si hoy toca, llama a la función web metricas con el secreto de la tarea.';

create function interno.metricas_programar(p_url text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_url is null or p_url !~ '^https://[a-z0-9.-]+/functions/v1/metricas$' then raise exception 'La dirección de la función metricas no es válida.'; end if;
  -- Solo si faltan, y en el esquema que pide la guía de Supabase para cada una
  if exists (select 1 from pg_available_extensions where name = 'pg_cron' and installed_version is null) then create extension pg_cron with schema pg_catalog; end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net' and installed_version is null) then create extension pg_net with schema extensions; end if;
  -- El secreto nace aquí y no sale de la base: la función web lo compara leyéndolo del Vault
  perform interno.guardar_en_vault('metricas_tarea', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'Secreto de la tarea diaria de métricas');
  perform interno.guardar_en_vault('metricas_url', p_url, 'Función web que trae las métricas');
  insert into interno.metricas_tarea (unica) values (true)
  on conflict (unica) do update set programada_el = now(), dia = null, intentos = 0; -- con una clave nueva se vuelve a probar en la próxima hora
  perform cron.schedule('metricas-diarias', '17 * * * *', 'select interno.metricas_disparar()');
end $$;
comment on function interno.metricas_programar is 'Enciende la actualización diaria de métricas. Repetirla no crea otra tarea: cambia el secreto.';

create function interno.metricas_apagar() returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from interno.metricas_tarea) then perform cron.unschedule('metricas-diarias'); end if;
  delete from interno.metricas_tarea;
  delete from vault.secrets where name in ('metricas_tarea', 'metricas_url');
end $$;

-- 5) Lo que ve la página Marketing: fechas y errores, nunca una clave
create function public.fn_metricas_estado() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_ok timestamptz;
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  select max(hecha_el) into v_ok from public.importaciones_contenido where estado = 'ok' and fuente <> 'csv';
  return jsonb_build_object(
    'ultima_ok', v_ok,
    'fallo', (select jsonb_build_object('fuente', fuente, 'hecha_el', hecha_el, 'detalle', detalle) from public.importaciones_contenido
              where estado = 'error' and hecha_el > coalesce(v_ok, '-infinity') order by hecha_el desc limit 1),
    'diaria', (select jsonb_build_object('programada_el', t.programada_el, 'ultimo_el', t.ultimo_el,
                 -- Se llamó y no quedó ni un éxito ni un error: la función no contestó
                 'sin_respuesta', t.ultimo_el is not null and not exists (select 1 from public.importaciones_contenido i where i.fuente <> 'csv' and i.hecha_el >= t.ultimo_el))
               from interno.metricas_tarea t),
    'permiso', (select jsonb_build_object('conectada_el', conectada_el, 'vence_el', vence_el, 'renovada_el', renovada_el, 'error', error, 'error_el', error_el)
                from interno.metricas_conexion));
end $$;
comment on function public.fn_metricas_estado is 'Cómo va la conexión con Instagram: última actualización, último fallo, si la diaria está encendida y cuándo vence el permiso de Meta. vence_el vacío = todavía no se sabe. Nunca devuelve claves.';

-- 6) Permisos (lección 31)
revoke all on function public.fn_metricas_estado() from public, anon;
grant execute on function public.fn_metricas_estado() to authenticated;
revoke all on interno.metricas_tarea, interno.metricas_conexion from public, anon, authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_read_only_user') then
    grant execute on function interno.exportar() to supabase_read_only_user;
  end if;
end $$;
