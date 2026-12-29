-- =====================================================================
-- Conversaciones nuevas en el EOD (decidido por Nicolás el 24/12/2026, para todos los CRM)
-- El setter vuelve a cargarlas en el cierre del día. Cambia lo del 11/12 (…800_eod_setter.sql), que las dejaba para
-- ManyChat. Los cierres guardados entre esas fechas quedan en SIN DATO: no se rellenan con cero.
-- No depende de Marketing: se puede llevar sola a un CRM.
-- =====================================================================

comment on table public.reportes_dia is 'EOD del setter: conversaciones nuevas, calendarios enviados, agendas logradas, objeción que más escuchó y qué hacer para agendar más (fn_guardar_eod). Follow-ups y nota quedan de los cierres viejos.';
comment on column public.reportes_dia.conversaciones_nuevas is 'Personas con las que ese setter empezó a hablar ese día, contadas por él. Vacío es SIN DATO: el cierre es de cuando no se preguntaba.';

drop function public.fn_guardar_eod(date, integer, integer, text, text, uuid);
create function public.fn_guardar_eod(
  p_fecha date,
  p_calendarios_enviados integer,
  p_agendas_logradas integer,
  p_objecion_mas_escuchada text,
  p_idea_mas_agendas text,
  p_setter_id uuid default null,
  p_conversaciones_nuevas integer default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_setter uuid := coalesce(p_setter_id, auth.uid());
  v_id uuid;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para guardar el cierre del día.');
  if v_setter <> auth.uid() and not public.es_admin() then raise exception 'Solo puedes guardar tu propio cierre del día.'; end if;
  if not interno.perfil_activo(v_setter) then raise exception 'El setter elegido no es un usuario activo.'; end if;
  if p_fecha is null then raise exception 'Falta la fecha.'; end if;
  if p_fecha > public.hoy_local() then raise exception 'No se guarda un día que todavía no pasa.'; end if;
  if p_fecha < public.hoy_local() - 60 then raise exception 'Solo se corrigen cierres de los últimos 60 días.'; end if;
  if p_calendarios_enviados is null or p_agendas_logradas is null then raise exception 'Faltan los calendarios enviados o las agendas logradas (si fue 0, pon 0).'; end if;
  -- Un cierre de cuando no se preguntaba se puede corregir sin inventar el número: sigue en SIN DATO.
  if p_conversaciones_nuevas is null and not exists (select 1 from public.reportes_dia
      where fecha = p_fecha and setter_id = v_setter and conversaciones_nuevas is null) then
    raise exception 'Faltan las conversaciones nuevas (si fue 0, pon 0).';
  end if;
  if least(p_calendarios_enviados, p_agendas_logradas, p_conversaciones_nuevas) < 0 then raise exception 'Los números del día van de 0 para arriba.'; end if;
  if greatest(p_calendarios_enviados, p_agendas_logradas, p_conversaciones_nuevas) > 10000 then raise exception 'Revisa los números: hay uno mayor que 10.000.'; end if;
  if p_agendas_logradas > p_calendarios_enviados then raise exception 'Las agendas logradas no pueden ser más que los calendarios enviados.'; end if;
  if nullif(trim(p_objecion_mas_escuchada), '') is null then raise exception 'Falta la objeción que más escuchaste (si no hubo, escribe «ninguna»).'; end if;
  if nullif(trim(p_idea_mas_agendas), '') is null then raise exception 'Falta qué podemos hacer para que agende más calls.'; end if;
  if length(trim(p_objecion_mas_escuchada)) > 200 then raise exception 'La objeción va en una frase corta (hasta 200 caracteres).'; end if;
  if length(trim(p_idea_mas_agendas)) > 1000 then raise exception 'La idea para agendar más va en hasta 1.000 caracteres.'; end if;

  insert into public.reportes_dia (fecha, setter_id, calendarios_enviados, agendas_logradas, objecion_mas_escuchada,
                                   idea_mas_agendas, conversaciones_nuevas, guardado_por)
  values (p_fecha, v_setter, p_calendarios_enviados, p_agendas_logradas, trim(p_objecion_mas_escuchada),
          trim(p_idea_mas_agendas), p_conversaciones_nuevas, auth.uid())
  on conflict (fecha, setter_id) do update set
    calendarios_enviados = excluded.calendarios_enviados, agendas_logradas = excluded.agendas_logradas,
    objecion_mas_escuchada = excluded.objecion_mas_escuchada, idea_mas_agendas = excluded.idea_mas_agendas,
    conversaciones_nuevas = excluded.conversaciones_nuevas,
    guardado_por = excluded.guardado_por, guardado_el = now()
  returning id into v_id;
  return v_id;
end $$;
comment on function public.fn_guardar_eod is 'Guarda (o corrige) el EOD del setter: conversaciones nuevas, calendarios enviados, agendas logradas, la objeción que más escuchó y qué hacer para que agende más calls. Las conversaciones solo pueden faltar al corregir un cierre que ya no las tenía.';
revoke all on function public.fn_guardar_eod(date, integer, integer, text, text, uuid, integer) from public, anon;
grant execute on function public.fn_guardar_eod(date, integer, integer, text, text, uuid, integer) to authenticated;

create or replace function interno.eod_para_discord(p_id uuid, p_llamador uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'eod', jsonb_build_object('fecha', r.fecha, 'setter_id', r.setter_id, 'setter_nombre', p.nombre,
      'conversaciones_nuevas', r.conversaciones_nuevas, 'calendarios_enviados', r.calendarios_enviados, 'agendas_logradas', r.agendas_logradas,
      'objecion_mas_escuchada', r.objecion_mas_escuchada, 'idea_mas_agendas', r.idea_mas_agendas),
    'agendas_crm', (select count(*)::int from public.llamadas l
                    where l.reagendada_de is null and (l.agendada_el at time zone public.zona_horaria())::date = r.fecha))
  from public.reportes_dia r
  join public.perfiles p on p.id = r.setter_id
  join public.perfiles yo on yo.id = p_llamador and yo.activo
  join public.permisos_rol pr on pr.rol = yo.rol
  where r.id = p_id and (r.setter_id = p_llamador or pr.administra)
$$;

-- El embudo dice en cuántos días hay conversaciones: si faltan días, el total no se lee como si fuera el del mes entero.
create or replace function public.fn_embudo(p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_desde date := coalesce(p_desde, date_trunc('month', public.hoy_local())::date);
  v_hasta date := coalesce(p_hasta, (date_trunc('month', public.hoy_local()) + interval '1 month - 1 day')::date);
  r jsonb;
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  if v_hasta < v_desde then raise exception 'La fecha final es anterior a la inicial.'; end if;
  with l as (select *, (inicio at time zone public.zona_horaria())::date as dia,
                    (agendada_el at time zone public.zona_horaria())::date as dia_agenda from public.llamadas),
       d as (select * from public.reportes_dia where fecha between v_desde and v_hasta)
  select jsonb_build_object(
    'desde', v_desde, 'hasta', v_hasta,
    'dias_reportados', (select count(distinct fecha) from d),
    'conversaciones_nuevas', (select sum(conversaciones_nuevas) from d),
    'dias_con_conversaciones', (select count(distinct fecha) from d where conversaciones_nuevas is not null),
    'follow_ups', (select sum(follow_ups) from d),
    'calendarios_enviados', (select sum(calendarios_enviados) from d),
    'contactos_nuevos', (select count(*) from public.contactos where (creado_el at time zone public.zona_horaria())::date between v_desde and v_hasta),
    'agendas', (select count(*) from l where dia_agenda between v_desde and v_hasta and reagendada_de is null),
    'reagendas', (select count(*) from l where dia_agenda between v_desde and v_hasta and reagendada_de is not null),
    'llamadas_programadas', (select count(*) from l where dia between v_desde and v_hasta and estado <> 'reagendada'),
    'asistencias', (select count(*) from l where dia between v_desde and v_hasta and estado = 'asistio'),
    'no_show', (select count(*) from l where dia between v_desde and v_hasta and estado = 'no_show'),
    'canceladas', (select count(*) from l where dia between v_desde and v_hasta and estado = 'cancelada'),
    'sin_resultado', (select count(*) from l where dia between v_desde and v_hasta and estado = 'agendada' and inicio < now()),
    'calificadas', (select count(*) from l where dia between v_desde and v_hasta and estado = 'asistio' and calificado),
    'cierres', (select count(*) from public.ventas where fecha_cierre between v_desde and v_hasta and estado <> 'cancelada')
  ) into r;
  r := r || jsonb_build_object(
    'show_rate', case when (r ->> 'asistencias')::int + (r ->> 'no_show')::int > 0
                      then round((r ->> 'asistencias')::numeric / ((r ->> 'asistencias')::int + (r ->> 'no_show')::int), 4) end,
    'cierre_sobre_asistencias', case when (r ->> 'asistencias')::int > 0
                      then round((r ->> 'cierres')::numeric / (r ->> 'asistencias')::int, 4) end);
  return r;
end $$;
comment on function public.fn_embudo is 'El embudo entre dos fechas: conversaciones, follow-ups y calendarios del cierre del día; agendas, asistencias, no-show, canceladas, cierres, show-rate y cierre sobre asistencias. dias_con_conversaciones dice cuántos de los días reportados traen ese dato. Un valor vacío es SIN DATO, no cero.';
