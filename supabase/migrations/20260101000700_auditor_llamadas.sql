-- =====================================================================
-- 7 · Auditor de llamadas
-- El closer pega el link de Fathom al cargar el resultado de la llamada. El agente fathom-insights (Claude Code, con
-- la clave del conector de un administrador) analiza la call y guarda aquí su feedback: cada punto con el minuto
-- exacto donde había que corregir, qué pasó y qué decir la próxima vez.
-- Quién ve qué: el closer, solo las auditorías de sus llamadas; quien administra, todas. El resto, nada.
-- Se guarda y se marca como vista solo con las funciones fn_ de este archivo.
-- =====================================================================

create table public.auditorias_llamada (
  id            uuid primary key default gen_random_uuid(),
  llamada_id    uuid not null unique references public.llamadas (id) on delete cascade,
  closer_id     uuid references public.perfiles (id),
  puntaje       numeric(5, 1) check (puntaje between 0 and 100),
  resumen       text check (length(resumen) <= 1000),
  feedback      text check (length(feedback) <= 4000),
  hallazgos     jsonb not null default '[]'::jsonb check (jsonb_typeof(hallazgos) = 'array'),
  analizado_el  date not null,
  visto_el      timestamptz,
  autor_id      uuid references public.perfiles (id) default auth.uid(),
  creado_el     timestamptz not null default now(),
  actualizado_el timestamptz not null default now()
);
create index auditorias_closer on public.auditorias_llamada (closer_id, analizado_el desc);
comment on table public.auditorias_llamada is 'Feedback del agente auditor (fathom-insights) sobre una llamada con grabación. hallazgos = [{minuto "mm:ss", segundos, etiqueta, que_paso, costo, que_decir, regla}]. puntaje = adherencia al guion de 0 a 100 (vacío si no hay guion). Se guarda con fn_guardar_auditoria.';

create function public.fn_guardar_auditoria(
  p_llamada_id uuid,
  p_hallazgos jsonb,
  p_puntaje numeric default null,
  p_resumen text default null,
  p_feedback text default null,
  p_analizado_el date default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_l public.llamadas;
  v_h jsonb;
  v_limpios jsonb := '[]'::jsonb;
  v_min text;
  v_seg integer;
  v_partes int[];
  v_id uuid;
begin
  if not public.es_admin() then raise exception 'Solo quien administra el CRM guarda auditorías (la clave del agente auditor).'; end if;
  select * into v_l from public.llamadas where id = p_llamada_id;
  if not found then raise exception 'No existe esa llamada.'; end if;
  if v_l.estado <> 'asistio' then raise exception 'Solo se auditan llamadas a las que la persona asistió.'; end if;
  if v_l.grabacion_url is null then raise exception 'La llamada no tiene el link de la grabación: el closer tiene que pegarlo primero.'; end if;
  if p_puntaje is not null and (p_puntaje < 0 or p_puntaje > 100) then raise exception 'El puntaje va de 0 a 100.'; end if;
  if jsonb_typeof(coalesce(p_hallazgos, 'null'::jsonb)) <> 'array' then raise exception 'Los hallazgos van como una lista.'; end if;
  if jsonb_array_length(p_hallazgos) > 30 then raise exception 'Como mucho 30 hallazgos por llamada.'; end if;

  for v_h in select * from jsonb_array_elements(p_hallazgos) loop
    v_min := trim(v_h ->> 'minuto');
    if v_min is null or v_min !~ '^([0-9]{1,2}:)?[0-9]{1,3}:[0-5][0-9]$' then
      raise exception 'Cada hallazgo lleva el minuto exacto (mm:ss): falta o está mal en «%».', coalesce(v_h ->> 'etiqueta', '?');
    end if;
    v_partes := string_to_array(v_min, ':')::int[];
    v_seg := case array_length(v_partes, 1) when 3 then v_partes[1] * 3600 + v_partes[2] * 60 + v_partes[3]
                                            else v_partes[1] * 60 + v_partes[2] end;
    if nullif(trim(v_h ->> 'que_paso'), '') is null then raise exception 'Cada hallazgo dice qué pasó (minuto %).', v_min; end if;
    v_limpios := v_limpios || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'minuto', v_min, 'segundos', v_seg,
      'etiqueta', left(nullif(trim(v_h ->> 'etiqueta'), ''), 120),
      'que_paso', left(trim(v_h ->> 'que_paso'), 600),
      'costo', left(nullif(trim(v_h ->> 'costo'), ''), 400),
      'que_decir', left(nullif(trim(v_h ->> 'que_decir'), ''), 600),
      'regla', left(nullif(trim(v_h ->> 'regla'), ''), 40))));
  end loop;
  -- en el orden de la llamada
  v_limpios := coalesce((select jsonb_agg(e order by (e ->> 'segundos')::int) from jsonb_array_elements(v_limpios) e), '[]'::jsonb);

  insert into public.auditorias_llamada (llamada_id, closer_id, puntaje, resumen, feedback, hallazgos, analizado_el)
  values (p_llamada_id, v_l.closer_id, round(p_puntaje, 1), left(nullif(trim(p_resumen), ''), 1000),
          left(nullif(trim(p_feedback), ''), 4000), v_limpios, coalesce(p_analizado_el, (now() at time zone public.zona_horaria())::date))
  on conflict (llamada_id) do update set
    closer_id = excluded.closer_id, puntaje = excluded.puntaje, resumen = excluded.resumen, feedback = excluded.feedback,
    hallazgos = excluded.hallazgos, analizado_el = excluded.analizado_el, visto_el = null, actualizado_el = now()
  returning id into v_id;
  return v_id;
end $$;
comment on function public.fn_guardar_auditoria is 'Guarda (o reemplaza) el feedback del agente auditor de una llamada con grabación: hallazgos [{minuto "mm:ss", etiqueta, que_paso, costo, que_decir, regla}], puntaje del guion (0-100), resumen y el mensaje de feedback. Solo administradores. Al reemplazarla vuelve a «sin ver».';

create function public.fn_auditoria_vista(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_a public.auditorias_llamada;
begin
  select * into v_a from public.auditorias_llamada where id = p_id;
  if not found then raise exception 'No existe esa auditoría.'; end if;
  if not (public.es_admin() or v_a.closer_id = auth.uid()) then raise exception 'Solo el closer de esa llamada o quien administra la marca como vista.'; end if;
  update public.auditorias_llamada set visto_el = coalesce(visto_el, now()) where id = p_id;
end $$;
comment on function public.fn_auditoria_vista is 'El closer marca que ya leyó el feedback de su llamada.';

create view public.v_auditorias with (security_invoker = true) as
  select a.id, a.llamada_id, a.closer_id, pc.nombre as closer_nombre, a.puntaje, a.resumen, a.feedback, a.hallazgos,
         jsonb_array_length(a.hallazgos) as n_hallazgos, a.analizado_el, a.visto_el, a.creado_el, a.actualizado_el,
         l.inicio, l.resultado, l.grabacion_url, l.contacto_id, c.nombre as contacto_nombre
  from public.auditorias_llamada a
  join public.llamadas l on l.id = a.llamada_id
  join public.contactos c on c.id = l.contacto_id
  left join public.perfiles pc on pc.id = a.closer_id;
comment on view public.v_auditorias is 'Auditorías con la llamada, el lead y el closer. Cada uno ve solo lo que le dejan los permisos de auditorias_llamada.';

-- Llamadas con grabación que el agente todavía no revisó (para el aviso de pendientes).
create function public.fn_auditorias_pendientes() returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when public.es_admin() then
    (select count(*)::int from public.llamadas l
      where l.estado = 'asistio' and l.grabacion_url is not null
        and not exists (select 1 from public.auditorias_llamada a where a.llamada_id = l.id))
  end
$$;
comment on function public.fn_auditorias_pendientes is 'Cuántas llamadas con link de grabación esperan al agente auditor (vacío si no administras).';

-- ---------------------------------------------------------------------
-- Permisos, auditoría y respaldo
-- ---------------------------------------------------------------------
alter table public.auditorias_llamada enable row level security;
grant select on public.auditorias_llamada to authenticated;
create policy closer_o_admin_leen on public.auditorias_llamada for select to authenticated
  using ((select public.es_admin()) or ((select public.es_miembro()) and closer_id = (select auth.uid())));
grant select on public.v_auditorias to authenticated;

create trigger auditar after insert or update or delete on public.auditorias_llamada
  for each row execute function interno.auditar();

create or replace function interno.tablas_respaldo() returns text[]
language sql immutable set search_path = public, pg_temp
as $$
  select array['perfiles', 'ajustes', 'reglas_comision', 'meses_cerrados', 'contactos', 'contactos_calificacion',
               'eventos_contacto', 'seguimientos', 'llamadas', 'fups', 'auditorias_llamada', 'ventas', 'cobros',
               'comprobantes', 'reembolsos', 'reportes_dia', 'calendly_eventos', 'auditoria']
$$;

revoke all on function public.fn_guardar_auditoria(uuid, jsonb, numeric, text, text, date) from public, anon;
revoke all on function public.fn_auditoria_vista(uuid) from public, anon;
revoke all on function public.fn_auditorias_pendientes() from public, anon;
grant execute on function public.fn_guardar_auditoria(uuid, jsonb, numeric, text, text, date) to authenticated;
grant execute on function public.fn_auditoria_vista(uuid) to authenticated;
grant execute on function public.fn_auditorias_pendientes() to authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
