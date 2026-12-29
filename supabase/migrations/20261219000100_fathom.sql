-- =====================================================================
-- Fathom: la grabación entra sola a su llamada
-- La función web "fathom" verifica la firma y llama a interno.fathom_evento. Fathom avisa de TODAS las reuniones de quien
-- conecta su cuenta, también las personales: de las que no tienen que ver con una llamada del CRM se guarda solo el
-- número (para no procesarla dos veces), nunca el título, el link ni los invitados. La transcripción no se pide ni se guarda.
-- Se asigna sola únicamente si el correo de un invitado es el de un contacto con UNA llamada cerca de esa hora. Si hay
-- dudas queda «sin asignar» y decide una persona que administra.
-- =====================================================================
create table public.grabaciones_fathom (
  id             bigint primary key,
  estado         text not null check (estado in ('asignada', 'sin_asignar', 'descartada', 'ignorada')),
  llamada_id     uuid references public.llamadas (id) on delete cascade,
  sugerida_id    uuid references public.llamadas (id) on delete set null,
  titulo         text check (length(titulo) <= 300),
  url            text check (url ~ '^https://[^\s]+$'),
  inicio         timestamptz,
  invitados      text[] not null default '{}',
  detalle        text,
  recibida_el    timestamptz not null default now(),
  resuelta_por   uuid references public.perfiles (id),
  resuelta_el    timestamptz,
  check ((estado = 'asignada') = (llamada_id is not null)),
  check (estado in ('asignada', 'sin_asignar') or (titulo is null and url is null and invitados = '{}'))
);
comment on table public.grabaciones_fathom is 'Grabaciones que avisó Fathom (id = recording_id). asignada: su link quedó en la llamada. sin_asignar: la resuelve quien administra con fn_asignar_grabacion o fn_descartar_grabacion. ignorada: no es de una llamada del CRM (no se guarda nada de ella).';

create function interno.fathom_procesar(p jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id bigint := (p ->> 'recording_id')::bigint;
  v_url text := nullif(trim(coalesce(p ->> 'share_url', p ->> 'url')), '');
  v_inicio timestamptz := coalesce(p ->> 'scheduled_start_time', p ->> 'recording_start_time')::timestamptz;
  v_real timestamptz := coalesce(p ->> 'recording_start_time', p ->> 'scheduled_start_time')::timestamptz;
  v_titulo text := left(coalesce(nullif(trim(p ->> 'meeting_title'), ''), nullif(trim(p ->> 'title'), '')), 300);
  v_correos text[];
  v_l public.llamadas;
  v_n integer;
  v_detalle text;
  v_sugerida uuid;
begin
  if v_id is null then return 'ignorada: el aviso no trae la grabación'; end if;
  -- Un aviso repetido (Fathom reintenta) no cambia nada
  perform pg_advisory_xact_lock(v_id);
  if exists (select 1 from public.grabaciones_fathom where id = v_id) then return 'repetida: ya se procesó'; end if;
  if v_url is null or v_url !~ '^https://([a-z0-9-]+\.)?fathom\.video/[^\s]+$' or v_inicio is null then
    insert into public.grabaciones_fathom (id, estado, detalle) values (v_id, 'ignorada', 'Sin link o sin hora');
    return 'ignorada: sin link o sin hora';
  end if;

  select coalesce(array_agg(distinct interno.normalizar_email(x ->> 'email')), '{}') into v_correos
  from jsonb_array_elements(case when jsonb_typeof(p -> 'calendar_invitees') = 'array' then p -> 'calendar_invitees' else '[]'::jsonb end) x
  where interno.normalizar_email(x ->> 'email') is not null
    and interno.normalizar_email(x ->> 'email') is distinct from interno.normalizar_email(p #>> '{recorded_by,email}');

  -- 1) Por el correo de la persona, hasta 3 horas antes o después
  select count(*) into v_n
  from public.llamadas l join public.contactos c on c.id = l.contacto_id
  where c.email = any (v_correos) and l.estado in ('agendada', 'asistio', 'no_show')
    and least(abs(extract(epoch from l.inicio - v_inicio)), abs(extract(epoch from l.inicio - v_real))) <= 3 * 3600;
  if v_n > 0 then
    select l.* into v_l
    from public.llamadas l join public.contactos c on c.id = l.contacto_id
    where c.email = any (v_correos) and l.estado in ('agendada', 'asistio', 'no_show')
      and least(abs(extract(epoch from l.inicio - v_inicio)), abs(extract(epoch from l.inicio - v_real))) <= 3 * 3600
    order by abs(extract(epoch from l.inicio - v_inicio)), l.id limit 1 for update of l;
    if v_n = 1 and v_l.grabacion_url is null then
      update public.llamadas set grabacion_url = v_url where id = v_l.id;
      insert into public.grabaciones_fathom (id, estado, llamada_id, titulo, url, inicio, detalle, resuelta_el)
      values (v_id, 'asignada', v_l.id, v_titulo, v_url, v_inicio, 'Automática: coinciden el correo y la hora', now());
      return 'asignada: ' || v_l.id;
    end if;
    v_sugerida := v_l.id;
    v_detalle := case when v_n > 1 then 'Hay más de una llamada posible a esa hora' else 'Esa llamada ya tenía otra grabación' end;
  else
    -- 2) Por la hora (20 minutos): solo se sugiere, porque el correo no coincide
    select count(*), (array_agg(l.id order by l.inicio))[1] into v_n, v_sugerida
    from public.llamadas l
    where l.estado in ('agendada', 'asistio', 'no_show') and l.grabacion_url is null
      and abs(extract(epoch from l.inicio - v_inicio)) <= 20 * 60;
    if v_n > 0 then
      if v_n > 1 then v_sugerida := null; end if;
      v_detalle := 'Coincide la hora, pero no el correo';
    elsif exists (select 1 from public.contactos where email = any (v_correos)) then
      v_detalle := 'Es de un contacto del CRM, pero no tiene una llamada cerca de esa hora';
    else
      insert into public.grabaciones_fathom (id, estado, detalle) values (v_id, 'ignorada', 'No es de una llamada del CRM');
      return 'ignorada: no es de una llamada del CRM';
    end if;
  end if;
  insert into public.grabaciones_fathom (id, estado, sugerida_id, titulo, url, inicio, invitados, detalle)
  values (v_id, 'sin_asignar', v_sugerida, v_titulo, v_url, v_inicio, v_correos, v_detalle);
  return 'sin asignar: ' || v_detalle;
end $$;

create function interno.fathom_evento(p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform set_config('app.via', 'webhook', true);
  return jsonb_build_object('ok', true, 'resultado', interno.fathom_procesar(p_payload));
end $$;

create function public.fn_asignar_grabacion(p_id bigint, p_llamada_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_g public.grabaciones_fathom;
  v_l public.llamadas;
begin
  if not public.es_admin() then raise exception 'Solo quien administra el CRM asigna grabaciones.'; end if;
  select * into v_g from public.grabaciones_fathom where id = p_id for update;
  if not found or v_g.estado <> 'sin_asignar' then raise exception 'Esa grabación ya no está pendiente de asignar.'; end if;
  select * into v_l from public.llamadas where id = p_llamada_id for update;
  if not found then raise exception 'No existe esa llamada.'; end if;
  if v_l.grabacion_url is not null then raise exception 'Esa llamada ya tiene una grabación.'; end if;
  update public.llamadas set grabacion_url = v_g.url where id = v_l.id;
  update public.grabaciones_fathom set estado = 'asignada', llamada_id = v_l.id, invitados = '{}',
    resuelta_por = auth.uid(), resuelta_el = now() where id = p_id;
end $$;
comment on function public.fn_asignar_grabacion is 'Pone el link de una grabación de Fathom sin asignar en la llamada elegida. Solo administradores.';

create function public.fn_descartar_grabacion(p_id bigint) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not public.es_admin() then raise exception 'Solo quien administra el CRM descarta grabaciones.'; end if;
  update public.grabaciones_fathom set estado = 'descartada', titulo = null, url = null, invitados = '{}', sugerida_id = null,
    resuelta_por = auth.uid(), resuelta_el = now()
  where id = p_id and estado = 'sin_asignar';
  if not found then raise exception 'Esa grabación ya no está pendiente de asignar.'; end if;
end $$;
comment on function public.fn_descartar_grabacion is 'Descarta una grabación de Fathom que no es de una llamada de ventas: borra su título, link e invitados. Solo administradores.';

alter table public.grabaciones_fathom enable row level security;
revoke all on public.grabaciones_fathom from anon, authenticated;
grant select on public.grabaciones_fathom to authenticated;
create policy admin_lee on public.grabaciones_fathom for select to authenticated using ((select public.es_admin()));
create trigger auditar after insert or update or delete on public.grabaciones_fathom
  for each row execute function interno.auditar();

create or replace function interno.tablas_respaldo() returns text[]
language sql immutable set search_path = public, pg_temp
as $$
  select array['perfiles', 'ajustes', 'reglas_leads', 'reglas_comision', 'meses_cerrados', 'contactos', 'contactos_calificacion',
               'aplicaciones', 'eventos_contacto', 'seguimientos', 'llamadas', 'grabaciones_fathom', 'fups', 'auditorias_llamada', 'ventas', 'cobros',
               'comprobantes', 'reembolsos', 'reportes_dia', 'calendly_eventos', 'auditoria']
$$;

revoke all on function public.fn_asignar_grabacion(bigint, uuid) from public, anon;
revoke all on function public.fn_descartar_grabacion(bigint) from public, anon;
grant execute on function public.fn_asignar_grabacion(bigint, uuid) to authenticated;
grant execute on function public.fn_descartar_grabacion(bigint) to authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
-- El respaldo corre con el usuario de solo lectura de Supabase (lección 39)
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_read_only_user') then
    grant execute on function interno.exportar() to supabase_read_only_user;
  end if;
end $$;
