-- =====================================================================
-- 6 · Seguimientos post-call
-- Para quien fue a la llamada y no compró: cada día el CRM dice a quién escribirle y con qué mensaje base,
-- siguiendo el calendario del hub de closers, hasta que responda, compre o se dé por perdido.
--
-- Calendario (mensaje: días desde el anterior; el 1, desde la llamada):
--   1 chequeo (1) · 2 valor (1) · 3 testimonio (1) · 4 chequeo (2) · 5 agenda (3) · 6 valor (2) · 7 testimonio (3)
--   · 8 despedida (2). Sin respuesta 3 días después de la despedida: se da por perdido.
-- Reglas: solo con la objeción real escrita; nunca dos mensajes el mismo día; si compra, se cierra solo.
-- Los estados cambian solo con las funciones fn_ de este archivo.
-- =====================================================================

create table public.fups (
  id             uuid primary key default gen_random_uuid(),
  contacto_id    uuid not null references public.contactos (id) on delete cascade,
  llamada_id     uuid not null references public.llamadas (id),
  objecion       text not null check (length(trim(objecion)) > 0),
  estado         text not null default 'activo'
                 check (estado in ('activo', 'respondio', 'compro', 'no_quiere', 'perdido')),
  enviados       integer not null default 0 check (enviados between 0 and 8),
  ultimo_envio   date,
  proximo_el     date not null,
  cerrado_el     timestamptz,
  motivo_cierre  text,
  responsable_id uuid references public.perfiles (id),
  autor_id       uuid references public.perfiles (id) default auth.uid(),
  creado_el      timestamptz not null default now(),
  check ((estado = 'activo') = (cerrado_el is null))
);
create unique index fups_uno_activo on public.fups (contacto_id) where estado = 'activo';
create index fups_proximos on public.fups (proximo_el) where estado = 'activo';
comment on table public.fups is 'Seguimiento post-call de quien fue a la llamada y no compró. enviados = cuántos mensajes van (8 = ya se mandó la despedida); proximo_el = cuándo toca el siguiente. Se cambia solo con fn_iniciar_fup, fn_fup_enviado y fn_cerrar_fup.';

-- ---------------------------------------------------------------------
-- Calendario y mensajes base
-- ---------------------------------------------------------------------
create function interno.fup_variante(p_n integer) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select (array['chequeo', 'valor', 'testimonio', 'chequeo', 'agenda', 'valor', 'testimonio', 'despedida'])[p_n]
$$;

create function interno.fup_dias(p_n integer) returns integer
language sql immutable set search_path = public, pg_temp
as $$ select (array[1, 1, 1, 2, 3, 2, 3, 2])[p_n] $$;

create function interno.fup_mensaje(p_n integer, p_nombre text, p_objecion text) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select case p_n
    when 1 then format('¿Pudiste pensarlo después de la llamada, %s?', p_nombre)
    when 2 then format('Estaba pensando en lo que te frenaba (%s). Justo hay un video que habla de eso: [video]. ¿Qué te parece?', p_objecion)
    when 3 then 'Te dejo este caso que me recordó a ti: [caso: qué logró y qué problemas tenía al empezar].'
    when 4 then format('%s, ¿cómo vas con lo que te frenaba (%s)?', p_nombre, p_objecion)
    when 5 then format('%s, te vimos con muchas ganas en la llamada. Si quieres, reagendamos para resolver tus dudas. ¿Te queda bien mañana o pasado?', p_nombre)
    when 6 then format('Me acordé de ti y de lo que hablamos (%s). Te paso esto que te puede servir: [video].', p_objecion)
    when 7 then 'Mira este caso: [caso: alguien en tu misma situación y lo que logró].'
    when 8 then format('%s, no te escribo más para no molestarte. Si en algún momento quieres retomarlo, aquí estoy.', p_nombre)
  end
$$;

-- ---------------------------------------------------------------------
-- Funciones
-- ---------------------------------------------------------------------
create function public.fn_iniciar_fup(p_llamada_id uuid, p_objecion text default null, p_responsable_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_l public.llamadas;
  v_objecion text;
  v_dia date;
  v_id uuid;
  v_resp uuid;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para hacer seguimientos.');
  select * into v_l from public.llamadas where id = p_llamada_id;
  if not found then raise exception 'La llamada no existe.'; end if;
  if v_l.estado <> 'asistio' or v_l.resultado not in ('seguimiento', 'no_compra') then
    raise exception 'El seguimiento post-call es para quien fue a la llamada y no compró (resultado seguimiento o no compra).';
  end if;
  perform 1 from public.contactos where id = v_l.contacto_id for update;
  if interno.tiene_venta_vigente(v_l.contacto_id) then
    raise exception 'Esta persona ya compró: no lleva seguimiento post-call.';
  end if;
  v_objecion := coalesce(nullif(trim(p_objecion), ''), nullif(trim(v_l.objecion_principal), ''));
  if v_objecion is null then
    raise exception 'Escribe la objeción real (por ejemplo, «lo tiene que hablar con su pareja»): sin ella no se hace seguimiento.';
  end if;
  if exists (select 1 from public.fups where contacto_id = v_l.contacto_id and estado = 'activo') then
    raise exception 'Esta persona ya tiene un seguimiento activo.';
  end if;
  v_resp := coalesce(p_responsable_id, v_l.closer_id, (select id from public.perfiles where id = auth.uid()));
  if v_resp is not null and not interno.perfil_activo(v_resp) then
    raise exception 'El responsable no es parte del equipo activo.';
  end if;
  v_dia := (v_l.inicio at time zone public.zona_horaria())::date;
  insert into public.fups (contacto_id, llamada_id, objecion, proximo_el, responsable_id)
  values (v_l.contacto_id, p_llamada_id, v_objecion, greatest(v_dia + 1, public.hoy_local()), v_resp)
  returning id into v_id;
  perform interno.evento(v_l.contacto_id, 'fup_iniciado',
    jsonb_build_object('fup_id', v_id, 'llamada_id', p_llamada_id, 'objecion', v_objecion));
  return v_id;
end $$;
comment on function public.fn_iniciar_fup is 'Empieza el seguimiento post-call de una llamada a la que la persona asistió y no compró. Pide la objeción real (si no se pasa, usa la de la llamada). El primer mensaje toca al día siguiente de la llamada.';

create function public.fn_fup_enviado(p_fup_id uuid, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_f public.fups;
  v_hoy date := public.hoy_local();
  v_n integer;
  v_proximo date;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para hacer seguimientos.');
  select * into v_f from public.fups where id = p_fup_id for update;
  if not found then raise exception 'El seguimiento no existe.'; end if;
  if v_f.estado <> 'activo' then raise exception 'Este seguimiento ya está cerrado.'; end if;
  if v_f.enviados >= 8 then
    raise exception 'Ya se mandó la despedida. Si no respondió, ciérralo como perdido.';
  end if;
  if v_f.ultimo_envio = v_hoy then
    raise exception 'Ya le escribiste hoy. Dos mensajes el mismo día suenan a desesperación y pueden marcar el número como spam.';
  end if;
  v_n := v_f.enviados + 1;
  v_proximo := v_hoy + case when v_n = 8 then 3 else interno.fup_dias(v_n + 1) end;
  update public.fups set enviados = v_n, ultimo_envio = v_hoy, proximo_el = v_proximo where id = p_fup_id;
  perform interno.evento(v_f.contacto_id, 'fup_enviado', jsonb_build_object(
    'fup_id', p_fup_id, 'mensaje', v_n, 'variante', interno.fup_variante(v_n), 'nota', nullif(trim(p_nota), '')));
  return jsonb_build_object('mensaje', v_n, 'variante', interno.fup_variante(v_n), 'proximo_el', v_proximo,
                            'siguiente', case when v_n < 8 then interno.fup_variante(v_n + 1) end);
end $$;
comment on function public.fn_fup_enviado is 'Anota que hoy se mandó el siguiente mensaje del seguimiento y calcula cuándo toca el próximo. No deja anotar dos el mismo día.';

create function public.fn_cerrar_fup(p_fup_id uuid, p_estado text, p_motivo text default null)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_f public.fups;
  v_motivo text := nullif(trim(p_motivo), '');
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para hacer seguimientos.');
  if p_estado not in ('respondio', 'no_quiere', 'perdido') then
    raise exception 'Un seguimiento se cierra como respondio, no_quiere o perdido. Si compró, se cierra solo al registrar la venta.';
  end if;
  select * into v_f from public.fups where id = p_fup_id for update;
  if not found then raise exception 'El seguimiento no existe.'; end if;
  if v_f.estado <> 'activo' then raise exception 'Este seguimiento ya está cerrado.'; end if;
  if p_estado = 'no_quiere' and v_motivo is null then
    raise exception 'Escribe qué dijo: queda como motivo de pérdida en el contacto.';
  end if;
  if p_estado = 'perdido' and v_f.enviados < 8 and v_motivo is null then
    raise exception 'Antes de darlo por perdido va la despedida. Si hay otro motivo, escríbelo.';
  end if;
  update public.fups set estado = p_estado, cerrado_el = now(),
    motivo_cierre = coalesce(v_motivo, case p_estado when 'respondio' then 'Respondió'
                                                     when 'perdido' then 'Sin respuesta después de la despedida' end)
  where id = p_fup_id;
  perform interno.evento(v_f.contacto_id, 'fup_cerrado', jsonb_build_object(
    'fup_id', p_fup_id, 'estado', p_estado, 'motivo', v_motivo, 'enviados', v_f.enviados));
  if p_estado in ('no_quiere', 'perdido') then
    perform interno.contacto_sin_venta(v_f.contacto_id,
      coalesce(v_motivo, 'Sin respuesta al seguimiento post-call'));
  end if;
end $$;
comment on function public.fn_cerrar_fup is 'Cierra el seguimiento: respondio (se retoma la conversación), no_quiere (pide motivo; el contacto pasa a perdido) o perdido (después de la despedida, o con motivo). Si la persona compra, se cierra solo.';

create function public.fn_fups_hoy()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_hoy date := public.hoy_local();
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  return jsonb_build_object(
    'hoy', v_hoy,
    'para_enviar', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'contacto_id', f.contacto_id, 'contacto_nombre', c.nombre, 'telefono', c.telefono,
        'instagram', c.instagram, 'responsable', p.nombre, 'responsable_id', f.responsable_id, 'objecion', f.objecion,
        'mensaje_n', f.enviados + 1, 'variante', interno.fup_variante(f.enviados + 1),
        'mensaje', interno.fup_mensaje(f.enviados + 1, split_part(trim(c.nombre), ' ', 1), f.objecion),
        'atraso', v_hoy - f.proximo_el,
        'dias_desde_llamada', v_hoy - (l.inicio at time zone public.zona_horaria())::date)
        order by f.proximo_el, c.nombre)
      from public.fups f
      join public.contactos c on c.id = f.contacto_id
      join public.llamadas l on l.id = f.llamada_id
      left join public.perfiles p on p.id = f.responsable_id
      where f.estado = 'activo' and f.enviados < 8 and f.proximo_el <= v_hoy), '[]'::jsonb),
    'despedidas_sin_respuesta', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'contacto_id', f.contacto_id, 'contacto_nombre', c.nombre,
        'despedida_el', f.ultimo_envio, 'objecion', f.objecion) order by f.ultimo_envio)
      from public.fups f join public.contactos c on c.id = f.contacto_id
      where f.estado = 'activo' and f.enviados = 8 and f.proximo_el <= v_hoy), '[]'::jsonb),
    'para_iniciar', coalesce((
      select jsonb_agg(jsonb_build_object('llamada_id', l.id, 'contacto_id', l.contacto_id, 'contacto_nombre', c.nombre,
        'dia', (l.inicio at time zone public.zona_horaria())::date, 'resultado', l.resultado,
        'objecion', l.objecion_principal, 'closer_id', l.closer_id) order by l.inicio desc)
      from public.llamadas l join public.contactos c on c.id = l.contacto_id
      where l.estado = 'asistio' and l.resultado in ('seguimiento', 'no_compra')
        and (l.inicio at time zone public.zona_horaria())::date >= v_hoy - 14
        and not interno.tiene_venta_vigente(l.contacto_id)
        and not exists (select 1 from public.fups f where f.contacto_id = l.contacto_id
                        and (f.estado = 'activo' or f.llamada_id = l.id))
        and not exists (select 1 from public.llamadas l2 where l2.contacto_id = l.contacto_id
                        and l2.inicio > l.inicio and l2.estado in ('agendada', 'asistio'))), '[]'::jsonb),
    'activos', (select count(*) from public.fups where estado = 'activo')
  );
end $$;
comment on function public.fn_fups_hoy is 'La cola de seguimiento post-call de hoy: a quién escribirle y con qué mensaje base (para_enviar), despedidas sin respuesta para cerrar como perdido, y llamadas de los últimos 14 días que no compraron y todavía no tienen seguimiento (para_iniciar).';

-- Si la persona compra, su seguimiento se cierra solo.
create function interno.fup_compro() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_f record;
begin
  if new.estado in ('activa', 'pagada') then
    for v_f in update public.fups set estado = 'compro', cerrado_el = now(), motivo_cierre = 'Compró'
               where contacto_id = new.contacto_id and estado = 'activo' returning id, enviados loop
      perform interno.evento(new.contacto_id, 'fup_cerrado', jsonb_build_object(
        'fup_id', v_f.id, 'estado', 'compro', 'enviados', v_f.enviados, 'venta_id', new.id));
    end loop;
  end if;
  return null;
end $$;
create trigger fup_compro after insert on public.ventas for each row execute function interno.fup_compro();

-- ---------------------------------------------------------------------
-- Permisos, auditoría, línea de tiempo y respaldo
-- ---------------------------------------------------------------------
alter table public.fups enable row level security;
grant select on public.fups to authenticated;
create policy miembros_leen on public.fups for select to authenticated using ((select public.es_miembro()));

create trigger auditar after insert or update or delete on public.fups
  for each row execute function interno.auditar();

-- Los eventos del seguimiento los ve todo el equipo (no son plata).
drop policy miembros_leen on public.eventos_contacto;
create policy miembros_leen on public.eventos_contacto for select to authenticated
  using ((select public.es_miembro()) and ((select public.ve_plata()) or tipo in
    ('creado', 'calificacion', 'llamada_agendada', 'llamada_reagendada', 'llamada_resultado', 'llamada_descalificada', 'etapa',
     'fup_iniciado', 'fup_enviado', 'fup_cerrado')));

create or replace function interno.tablas_respaldo() returns text[]
language sql immutable set search_path = public, pg_temp
as $$
  select array['perfiles', 'ajustes', 'reglas_comision', 'meses_cerrados', 'contactos', 'contactos_calificacion',
               'eventos_contacto', 'seguimientos', 'llamadas', 'fups', 'ventas', 'cobros', 'comprobantes', 'reembolsos',
               'reportes_dia', 'calendly_eventos', 'auditoria']
$$;

revoke all on function public.fn_iniciar_fup(uuid, text, uuid) from public, anon;
revoke all on function public.fn_fup_enviado(uuid, text) from public, anon;
revoke all on function public.fn_cerrar_fup(uuid, text, text) from public, anon;
revoke all on function public.fn_fups_hoy() from public, anon;
grant execute on function public.fn_iniciar_fup(uuid, text, uuid) to authenticated;
grant execute on function public.fn_fup_enviado(uuid, text) to authenticated;
grant execute on function public.fn_cerrar_fup(uuid, text, text) to authenticated;
grant execute on function public.fn_fups_hoy() to authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
