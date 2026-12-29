-- =====================================================================
-- 8 · EOD del setter (decidido por Nicolás el 11/12/2026)
-- El cierre del día pregunta: calendarios enviados, agendas logradas, qué objeción escuchó más y qué podemos hacer
-- para que agende más calls. Las conversaciones nuevas ya no las carga el setter: van a salir de la trazabilidad de
-- ManyChat. Hasta entonces quedan vacías (SIN DATO en el embudo, nunca cero). fn_guardar_dia sigue funcionando para
-- los cierres viejos y el conector.
-- =====================================================================

alter table public.reportes_dia
  alter column conversaciones_nuevas drop not null, alter column conversaciones_nuevas drop default,
  alter column follow_ups drop not null, alter column follow_ups drop default,
  add column agendas_logradas integer check (agendas_logradas between 0 and 10000),
  add column objecion_mas_escuchada text check (length(objecion_mas_escuchada) <= 200),
  add column idea_mas_agendas text check (length(idea_mas_agendas) <= 1000);
comment on table public.reportes_dia is 'EOD del setter: calendarios enviados, agendas logradas, objeción que más escuchó y qué hacer para agendar más (fn_guardar_eod). Conversaciones nuevas y follow-ups quedan de los cierres viejos: las conversaciones van a salir de la trazabilidad de ManyChat.';
comment on column public.reportes_dia.agendas_logradas is 'Agendas que logró ese setter ese día (el CRM sabe cuántas hubo en total, pero no de qué setter vino cada una).';

drop view public.v_reportes_dia;
create view public.v_reportes_dia with (security_invoker = true) as
select r.*, p.nombre as setter_nombre
from public.reportes_dia r join public.perfiles p on p.id = r.setter_id;
comment on view public.v_reportes_dia is 'Cierres del día (EOD) con el nombre del setter.';
grant select on public.v_reportes_dia to authenticated;

create function public.fn_guardar_eod(
  p_fecha date,
  p_calendarios_enviados integer,
  p_agendas_logradas integer,
  p_objecion_mas_escuchada text,
  p_idea_mas_agendas text,
  p_setter_id uuid default null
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
  if p_calendarios_enviados < 0 or p_agendas_logradas < 0 then raise exception 'Los números del día van de 0 para arriba.'; end if;
  if greatest(p_calendarios_enviados, p_agendas_logradas) > 10000 then raise exception 'Revisa los números: hay uno mayor que 10.000.'; end if;
  if p_agendas_logradas > p_calendarios_enviados then raise exception 'Las agendas logradas no pueden ser más que los calendarios enviados.'; end if;
  if nullif(trim(p_objecion_mas_escuchada), '') is null then raise exception 'Falta la objeción que más escuchaste (si no hubo, escribe «ninguna»).'; end if;
  if nullif(trim(p_idea_mas_agendas), '') is null then raise exception 'Falta qué podemos hacer para que agende más calls.'; end if;
  if length(trim(p_objecion_mas_escuchada)) > 200 then raise exception 'La objeción va en una frase corta (hasta 200 caracteres).'; end if;
  if length(trim(p_idea_mas_agendas)) > 1000 then raise exception 'La idea para agendar más va en hasta 1.000 caracteres.'; end if;

  insert into public.reportes_dia (fecha, setter_id, calendarios_enviados, agendas_logradas, objecion_mas_escuchada,
                                   idea_mas_agendas, guardado_por)
  values (p_fecha, v_setter, p_calendarios_enviados, p_agendas_logradas, trim(p_objecion_mas_escuchada),
          trim(p_idea_mas_agendas), auth.uid())
  on conflict (fecha, setter_id) do update set
    calendarios_enviados = excluded.calendarios_enviados, agendas_logradas = excluded.agendas_logradas,
    objecion_mas_escuchada = excluded.objecion_mas_escuchada, idea_mas_agendas = excluded.idea_mas_agendas,
    guardado_por = excluded.guardado_por, guardado_el = now()
  returning id into v_id;
  return v_id;
end $$;
comment on function public.fn_guardar_eod is 'Guarda (o corrige) el EOD del setter: calendarios enviados, agendas logradas, la objeción que más escuchó y qué hacer para que agende más calls.';

-- Para el aviso en Discord (función reporte-dia): el EOD solo si quien lo pide es ese setter o administra.
create function interno.eod_para_discord(p_id uuid, p_llamador uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'eod', jsonb_build_object('fecha', r.fecha, 'setter_id', r.setter_id, 'setter_nombre', p.nombre,
      'calendarios_enviados', r.calendarios_enviados, 'agendas_logradas', r.agendas_logradas,
      'objecion_mas_escuchada', r.objecion_mas_escuchada, 'idea_mas_agendas', r.idea_mas_agendas),
    'agendas_crm', (select count(*)::int from public.llamadas l
                    where l.reagendada_de is null and (l.agendada_el at time zone public.zona_horaria())::date = r.fecha))
  from public.reportes_dia r
  join public.perfiles p on p.id = r.setter_id
  join public.perfiles yo on yo.id = p_llamador and yo.activo
  join public.permisos_rol pr on pr.rol = yo.rol
  where r.id = p_id and (r.setter_id = p_llamador or pr.administra)
$$;

revoke all on function public.fn_guardar_eod(date, integer, integer, text, text, uuid) from public, anon;
grant execute on function public.fn_guardar_eod(date, integer, integer, text, text, uuid) to authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
