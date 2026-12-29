-- =====================================================================
-- Núcleo común · 2 de 2: las funciones compartidas usan los lugares de …001000 (guía: NUCLEO.md)
-- Son las mismas de siempre; lo que cambiaba entre un CRM y otro ahora se lee de ahí. No borra ni cambia datos.
-- Las funciones viejas del cierre (fn_guardar_eod, fn_guardar_dia) quedan: sirven si se vuelve a la web anterior.
-- =====================================================================

-- 1) El cierre del día: una sola función para cualquier lista de preguntas
create function public.fn_preguntas_cierre() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  return (select coalesce(jsonb_agg(jsonb_build_object('campo', campo, 'etiqueta', etiqueta, 'corta', corta, 'tipo', tipo, 'ayuda', ayuda,
    'puede_faltar', puede_faltar, 'maximo', maximo, 'se_suma', se_suma, 'en_embudo', en_embudo) order by orden, campo), '[]'::jsonb)
    from interno.preguntas_cierre where activa);
end $$;
comment on function public.fn_preguntas_cierre is 'Las preguntas del cierre del día de este CRM, en orden.';

create function public.fn_guardar_cierre(p_fecha date, p_datos jsonb, p_setter_id uuid default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_setter uuid := coalesce(p_setter_id, auth.uid());
  v_actual jsonb;
  v_datos jsonb := '{}'::jsonb;
  v_sobra text;
  v_t text;
  v_id uuid;
  q interno.preguntas_cierre;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para guardar el cierre del día.');
  if v_setter <> auth.uid() and not public.es_admin() then raise exception 'Solo puedes guardar tu propio cierre del día.'; end if;
  if not interno.perfil_activo(v_setter) then raise exception 'El setter elegido no es un usuario activo.'; end if;
  if p_fecha is null then raise exception 'Falta la fecha.'; end if;
  if p_fecha > public.hoy_local() then raise exception 'No se guarda un día que todavía no pasa.'; end if;
  if p_fecha < public.hoy_local() - 60 then raise exception 'Solo se corrigen cierres de los últimos 60 días.'; end if;
  if jsonb_typeof(p_datos) is distinct from 'object' then raise exception 'Faltan los datos del cierre.'; end if;
  select string_agg(k, ', ') into v_sobra from jsonb_object_keys(p_datos) k
    where not exists (select 1 from interno.preguntas_cierre x where x.campo = k and x.activa);
  if v_sobra is not null then raise exception 'El cierre del día de este CRM no pregunta: %. Vuelve a cargar la página.', v_sobra; end if;
  select to_jsonb(r) into v_actual from public.reportes_dia r where r.fecha = p_fecha and r.setter_id = v_setter;

  for q in select * from interno.preguntas_cierre where activa order by orden, campo loop
    v_t := nullif(trim(p_datos ->> q.campo), '');
    if v_t is null then
      -- Un cierre de cuando no se preguntaba se puede corregir sin inventar el número: sigue en SIN DATO.
      if not (q.puede_faltar and v_actual is not null and v_actual ->> q.campo is null) then
        raise exception 'Falta «%»%.', q.etiqueta, case when q.tipo = 'numero' then ' (si fue 0, pon 0)' else '' end;
      end if;
    elsif q.tipo = 'numero' then
      if v_t !~ '^-?[0-9]{1,15}$' then raise exception '«%» va con un número entero.', q.etiqueta; end if;
      if v_t::bigint < 0 then raise exception 'Los números del día van de 0 para arriba.'; end if;
      if v_t::bigint > q.maximo then raise exception 'Revisa «%»: es mayor que %.', q.etiqueta, replace(to_char(q.maximo, 'FM9,999,999'), ',', '.'); end if;
    elsif length(v_t) > q.maximo then raise exception '«%» va en hasta % caracteres.', q.etiqueta, q.maximo;
    end if;
    v_datos := v_datos || jsonb_build_object(q.campo, v_t);
  end loop;
  if v_datos = '{}'::jsonb then raise exception 'Este CRM no tiene preguntas para el cierre del día.'; end if;
  if (v_datos ->> 'agendas_logradas')::int > (v_datos ->> 'calendarios_enviados')::int then
    raise exception 'Las agendas logradas no pueden ser más que los calendarios enviados.';
  end if;

  -- Los nombres de columna salen de la lista de preguntas, nunca de lo que manda la web
  execute (select format('insert into public.reportes_dia as r (fecha, setter_id, guardado_por, %s) values ($1, $2, $3, %s)
      on conflict (fecha, setter_id) do update set %s, guardado_por = excluded.guardado_por, guardado_el = now() returning r.id',
      string_agg(format('%I', campo), ', ' order by orden, campo),
      string_agg(format(case when tipo = 'numero' then '($4 ->> %L)::integer' else '$4 ->> %L' end, campo), ', ' order by orden, campo),
      string_agg(format('%1$I = excluded.%1$I', campo), ', ' order by orden, campo))
    from interno.preguntas_cierre where activa)
    into v_id using p_fecha, v_setter, auth.uid(), v_datos;
  return v_id;
end $$;
comment on function public.fn_guardar_cierre is 'Guarda (o corrige) el cierre del día. p_datos: un objeto con el campo de cada pregunta de fn_preguntas_cierre. Las columnas que este CRM ya no pregunta no se tocan.';

-- Suma de cada número del cierre entre dos fechas (también de las preguntas que ya no se hacen). Vacío = SIN DATO.
create function interno.sumas_cierre(p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(q.campo, (select sum((to_jsonb(r) ->> q.campo)::bigint) from public.reportes_dia r where r.fecha between p_desde and p_hasta)), '{}'::jsonb)
  from interno.preguntas_cierre q where q.tipo = 'numero'
$$;

-- Para el aviso en Discord: las respuestas en orden, y también sueltas por si la función publicada es la anterior.
create or replace function interno.eod_para_discord(p_id uuid, p_llamador uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'eod', (select coalesce(jsonb_object_agg(q.campo, to_jsonb(r) -> q.campo), '{}'::jsonb) from interno.preguntas_cierre q)
      || jsonb_build_object('fecha', r.fecha, 'setter_id', r.setter_id, 'setter_nombre', p.nombre,
        'respuestas', (select coalesce(jsonb_agg(jsonb_build_object('campo', q.campo, 'etiqueta', q.etiqueta, 'tipo', q.tipo, 'valor', to_jsonb(r) -> q.campo)
                         order by q.orden, q.campo), '[]'::jsonb) from interno.preguntas_cierre q where q.activa)),
    'agendas_crm', (select count(*)::int from public.llamadas l
                    where l.reagendada_de is null and (l.agendada_el at time zone public.zona_horaria())::date = r.fecha))
  from public.reportes_dia r
  join public.perfiles p on p.id = r.setter_id
  join public.perfiles yo on yo.id = p_llamador and yo.activo
  join public.permisos_rol pr on pr.rol = yo.rol
  where r.id = p_id and (r.setter_id = p_llamador or pr.administra)
$$;

-- 2) El embudo: los números de siempre, más los del cierre y los propios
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
    'dias_con_conversaciones', (select count(*) from (select fecha from d group by fecha having bool_and(conversaciones_nuevas is not null)) c),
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
  -- Lo propio solo agrega: si repite el nombre de un número del núcleo, vale el del núcleo
  return jsonb_build_object('conversaciones', r -> 'conversaciones_nuevas') || interno.sumas_cierre(v_desde, v_hasta)
    || coalesce(propio.embudo(v_desde, v_hasta), '{}'::jsonb) || r;
end $$;
comment on function public.fn_embudo is 'El embudo entre dos fechas: la suma de cada número del cierre del día, agendas, asistencias, no-show, canceladas, cierres, show-rate y cierre sobre asistencias. conversaciones es la base de las metas. dias_con_conversaciones dice en cuántos de los días reportados todos cargaron ese dato. Un valor vacío es SIN DATO, no cero.';

-- 3) La comisión: cada CRM puede decir sobre cuánto de cada cobro se calcula
create or replace function public.fn_comision(p_desde date default null, p_hasta date default null)
returns table (beneficiario_id uuid, nombre text, sobre public.base_comision, pct_vigente numeric, descuenta_reembolsos boolean,
               cobrado numeric, reembolsado numeric, comision_cobros numeric, comision_descontada numeric, comision numeric)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_desde date := coalesce(p_desde, date_trunc('month', public.hoy_local())::date);
  v_hasta date := coalesce(p_hasta, (date_trunc('month', public.hoy_local()) + interval '1 month - 1 day')::date);
  v_todas boolean := public.ve_plata();
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  if v_hasta < v_desde then raise exception 'La fecha final es anterior a la inicial.'; end if;
  return query
  with b as (
    -- Quien no ve la plata solo ve SU comisión
    select distinct r.beneficiario_id as id, r.sobre as base from public.reglas_comision r
    where v_todas or r.beneficiario_id = auth.uid()
  ),
  mov as (
    select b.id, b.base, 'cobro' as tipo, propio.monto_comisionable(v.id, c.monto) as monto, x.pct, x.descuenta
    from b
    join public.cobros c on c.estado = 'pagado' and c.pagado_el between v_desde and v_hasta
    join public.ventas v on v.id = c.venta_id
      and (b.base = 'todo' or (b.base = 'closer' and v.closer_id = b.id) or (b.base = 'setter' and v.setter_id = b.id))
    cross join lateral interno.pct_comision(b.id, b.base, c.pagado_el) x
    union all
    select b.id, b.base, 'reembolso', propio.monto_comisionable(v.id, r.monto), x.pct, x.descuenta
    from b
    join public.reembolsos r on r.fecha between v_desde and v_hasta
    join public.ventas v on v.id = r.venta_id
      and (b.base = 'todo' or (b.base = 'closer' and v.closer_id = b.id) or (b.base = 'setter' and v.setter_id = b.id))
    cross join lateral interno.pct_comision(b.id, b.base, r.fecha) x
  ),
  suma as (
    select b.id, b.base,
      round(coalesce(sum(m.monto) filter (where m.tipo = 'cobro'), 0), interno.decimales()) as cob,
      round(coalesce(sum(m.monto) filter (where m.tipo = 'reembolso'), 0), interno.decimales()) as ree,
      round(coalesce(sum(m.monto * coalesce(m.pct, 0) / 100) filter (where m.tipo = 'cobro'), 0), interno.decimales()) as com_cob,
      round(coalesce(sum(m.monto * coalesce(m.pct, 0) / 100) filter (where m.tipo = 'reembolso' and m.descuenta), 0), interno.decimales()) as com_ree
    from b left join mov m on m.id = b.id and m.base = b.base
    group by b.id, b.base
  )
  select p.id, p.nombre, su.base, vig.pct, vig.descuenta, su.cob, su.ree, su.com_cob, su.com_ree, su.com_cob - su.com_ree
  from suma su
  join public.perfiles p on p.id = su.id
  cross join lateral interno.pct_comision(su.id, su.base, v_hasta) vig
  order by p.nombre, su.base;
end $$;
comment on function public.fn_comision is 'Comisión por persona entre dos fechas (por defecto el mes actual): % de lo cobrado (todo, o solo sus ventas como closer o setter) menos el mismo % de lo reembolsado si la regla lo descuenta. Si este CRM comisiona sobre menos que el total (propio.monto_comisionable), «cobrado» y «reembolsado» ya vienen así. Quien no ve la plata solo ve la suya.';

-- 4) Las reservas: el mismo camino para cualquier agenda
create function interno.nombre_agenda(p jsonb) returns text
language sql immutable set search_path = public, pg_temp
as $$ select case when p ->> 'uri' like 'https://cal.com/%' then 'Cal.com' else 'Calendly' end $$;
comment on function interno.nombre_agenda is 'De qué agenda viene una reserva, para escribirlo en las notas.';

create or replace function interno.calendly_procesar(p_evento text, p jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_invitado text := p ->> 'uri';
  v_evento_uri text := coalesce(p #>> '{scheduled_event,uri}', p ->> 'event');
  v_inicio timestamptz := (p #>> '{scheduled_event,start_time}')::timestamptz;
  v_fin timestamptz := (p #>> '{scheduled_event,end_time}')::timestamptz;
  v_email text := interno.normalizar_email(p ->> 'email');
  v_nombre text := coalesce(nullif(trim(p ->> 'name'), ''),
                            nullif(trim(concat_ws(' ', p ->> 'first_name', p ->> 'last_name')), ''), v_email, 'Sin nombre');
  v_ig text := interno.normalizar_ig(interno.calendly_respuesta(p, 'instagram'));
  v_tel text := interno.normalizar_telefono(coalesce(nullif(p ->> 'text_reminder_number', ''),
                  interno.calendly_respuesta(p, 'whats|tel[eé]fono|celular|n[uú]mero')));
  v_src text := left(nullif(trim(p #>> '{tracking,utm_source}'), ''), 300);
  v_med text := left(nullif(trim(p #>> '{tracking,utm_medium}'), ''), 300);
  v_cam text := left(nullif(trim(p #>> '{tracking,utm_campaign}'), ''), 300);
  v_con text := left(nullif(trim(p #>> '{tracking,utm_content}'), ''), 300);
  v_ter text := left(nullif(trim(p #>> '{tracking,utm_term}'), ''), 300);
  v_origen text;
  v_contacto uuid;
  v_l public.llamadas;
  v_nueva uuid;
  v_dur integer;
  v_agenda text := interno.nombre_agenda(p);
begin
  if v_ig is not null and v_ig !~ '^[a-z0-9._]{1,30}$' then v_ig := null; end if;
  if v_tel is not null and v_tel !~ '^\+?[0-9]{6,15}$' then v_tel := null; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
  if jsonb_typeof(p -> 'tracking') is distinct from 'object' then
    v_src := null; v_med := null; v_cam := null; v_con := null; v_ter := null;
  end if;
  v_origen := interno.origen_utm(v_src, v_med, v_cam, v_con, v_ter);

  if p_evento = 'invitee.created' then
    if v_invitado is null or v_inicio is null then return 'ignorado: faltan datos de la reserva'; end if;
    if exists (select 1 from public.llamadas where calendly_invitado_uri = v_invitado) then
      return 'ya estaba registrada';
    end if;
    v_dur := greatest(5, least(480, coalesce(round(extract(epoch from (v_fin - v_inicio)) / 60)::int, 45)));

    -- ¿Es una reprogramación de una reserva anterior?
    if p ->> 'old_invitee' is not null then
      select * into v_l from public.llamadas where calendly_invitado_uri = p ->> 'old_invitee';
      if found and v_l.reagendada_a is null and v_l.estado in ('agendada', 'no_show', 'cancelada') then
        v_nueva := interno.reagendar(v_l.id, v_inicio, 'Reprogramada en ' || v_agenda, v_evento_uri, v_invitado,
                                     (p ->> 'created_at')::timestamptz);
        return 'reagendada: ' || v_nueva;
      end if;
    end if;

    select id into v_contacto from public.contactos
     where (v_email is not null and email = v_email) or (v_ig is not null and instagram = v_ig)
     order by (email = v_email) desc nulls last limit 1;
    if v_contacto is null then
      insert into public.contactos (nombre, instagram, telefono, email, fuente, notas,
                                    origen, utm_source, utm_medium, utm_campaign, utm_content, utm_term)
      values (v_nombre, v_ig, v_tel, v_email, case when v_origen = 'pagado' then 'anuncio' else 'calendly' end::public.fuente_contacto,
              'Creado por una reserva de ' || v_agenda, v_origen, v_src, v_med, v_cam, v_con, v_ter)
      returning id into v_contacto;
    else
      -- Primer toque: los UTM solo se llenan si el contacto no tenía ninguno
      update public.contactos set
        telefono = coalesce(telefono, v_tel), instagram = coalesce(instagram, v_ig), email = coalesce(email, v_email),
        origen = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then coalesce(origen, v_origen) else origen end,
        utm_source = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_src else utm_source end,
        utm_medium = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_med else utm_medium end,
        utm_campaign = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_cam else utm_campaign end,
        utm_content = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_con else utm_content end,
        utm_term = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_ter else utm_term end
      where id = v_contacto;
    end if;

    v_nueva := interno.agendar(v_contacto, v_inicio,
      nullif(concat_ws(' · ', p #>> '{scheduled_event,name}',
        (select string_agg((q ->> 'question') || ': ' || (q ->> 'answer'), ' · ')
           from jsonb_array_elements(coalesce(p -> 'questions_and_answers', '[]'::jsonb)) q)), ''),
      v_dur, null, null, least(coalesce((p ->> 'created_at')::timestamptz, now()), v_inicio, now()),
      'calendly', v_evento_uri, v_invitado, null);

    -- La aplicación y su nivel. Nada de esto puede tirar la reserva.
    begin
      perform interno.guardar_aplicacion(v_contacto,
        (select coalesce(jsonb_agg(jsonb_build_object('pregunta', q ->> 'question', 'respuesta', q ->> 'answer')
                                   order by (q ->> 'position')::int nulls last), '[]'::jsonb)
           from jsonb_array_elements(case when jsonb_typeof(p -> 'questions_and_answers') = 'array'
                                          then p -> 'questions_and_answers' else '[]'::jsonb end) q),
        'calendly', least(coalesce((p ->> 'created_at')::timestamptz, now()), now()));
    exception when others then
      null;
    end;
    return 'agendada: ' || v_nueva;

  elsif p_evento = 'invitee.canceled' then
    if coalesce((p ->> 'rescheduled')::boolean, false) then
      return 'ignorado: es una reprogramación (llega como reserva nueva)';
    end if;
    select * into v_l from public.llamadas where calendly_invitado_uri = v_invitado for update;
    if not found then return 'ignorado: no encontré esa reserva'; end if;
    if v_l.estado <> 'agendada' then return 'ignorado: la llamada ya estaba ' || v_l.estado; end if;
    update public.llamadas set estado = 'cancelada', resultado_el = now(),
      nota_resultado = coalesce('Cancelada en ' || v_agenda || ': ' || nullif(trim(p #>> '{cancellation,reason}'), ''), 'Cancelada en ' || v_agenda)
    where id = v_l.id;
    perform interno.evento(v_l.contacto_id, 'llamada_resultado', jsonb_build_object(
      'llamada_id', v_l.id, 'estado', 'cancelada', 'origen', 'calendly'));
    return 'cancelada: ' || v_l.id;
  end if;
  return 'ignorado: evento ' || coalesce(p_evento, '?');
end $$;

-- 5) El respaldo: las tablas del núcleo y las propias
create or replace function interno.tablas_respaldo() returns text[]
language sql stable set search_path = public, pg_temp
as $$
  select array['perfiles', 'ajustes', 'reglas_leads', 'reglas_comision', 'meses_cerrados', 'contactos', 'contactos_calificacion',
               'aplicaciones', 'eventos_contacto', 'seguimientos', 'llamadas', 'grabaciones_fathom', 'fups', 'auditorias_llamada', 'ventas', 'cobros',
               'comprobantes', 'reembolsos', 'reportes_dia', 'calendly_eventos', 'contenidos', 'contenido_metricas', 'cuenta_metricas',
               'importaciones_contenido', 'manychat_personas', 'manychat_eventos']
    || coalesce((select array_agg(tabla order by orden, tabla) from interno.tablas_propias), '{}'::text[])
    || array['auditoria']
$$;

-- Un CRM que ya tenía tablas suyas las conserva en el respaldo: se anotan aquí, primero aquella a la que otras apuntan.
-- (Fuera del respaldo quedan a propósito solo permisos_rol, que sale de cliente.json, y claves_conector.)
do $$
declare
  v_tabla text;
  v_orden integer := 100;
begin
  loop
    select c.relname into v_tabla from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> all (interno.tablas_respaldo() || array['permisos_rol', 'claves_conector'])
      and not exists (select 1 from pg_constraint f join pg_class d on d.oid = f.confrelid where f.conrelid = c.oid and f.contype = 'f' and d.oid <> c.oid
                      and d.relnamespace = 'public'::regnamespace and d.relname <> all (interno.tablas_respaldo() || array['permisos_rol', 'claves_conector']))
    order by c.relname limit 1;
    exit when v_tabla is null;
    v_orden := v_orden + 10;
    insert into interno.tablas_propias (tabla, orden, de) values (v_tabla, v_orden, 'de antes del núcleo');
  end loop;
  select string_agg(c.relname, ', ') into v_tabla from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> all (interno.tablas_respaldo() || array['permisos_rol', 'claves_conector']);
  if v_tabla is not null then raise exception 'No sé en qué orden respaldar estas tablas, porque se apuntan entre sí: %.', v_tabla; end if;
end $$;

-- Un respaldo de antes de una actualización también se puede restaurar: lo que entonces no existía queda vacío
-- (una tabla) o con su valor de fábrica (una columna). Lo que trae el respaldo y aquí no existe frena todo.
create or replace function interno.restaurar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t text;
  v_n bigint;
  v_faltan text;
  v_columnas text;
  v_sobran text;
  v_filas jsonb;
  v_conteo jsonb := '{}'::jsonb;
begin
  if coalesce(p ->> 'version', '') <> '1' or jsonb_typeof(p -> 'tablas') is distinct from 'object' then
    raise exception 'Ese archivo no es un respaldo de este CRM.';
  end if;
  foreach t in array interno.tablas_respaldo() loop
    -- Si el conteo la nombra (o no hay conteo), el archivo está incompleto; si no, esa tabla todavía no existía
    if jsonb_typeof(p -> 'tablas' -> t) is distinct from 'array' and (jsonb_typeof(p -> 'conteo') is distinct from 'object' or p -> 'conteo' ? t or p -> 'tablas' ? t) then
      raise exception 'Al respaldo le falta la tabla %. No se restauró nada.', t;
    end if;
  end loop;
  select string_agg(k, ', ') into v_sobran from jsonb_object_keys(p -> 'tablas') k where k <> all (interno.tablas_respaldo());
  if v_sobran is not null then raise exception 'El respaldo trae tablas que este CRM no tiene: %. No se restauró nada.', v_sobran; end if;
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
  delete from public.reglas_leads;
  delete from public.auditoria;
  foreach t in array interno.tablas_respaldo() loop
    v_filas := coalesce(p -> 'tablas' -> t, '[]'::jsonb);
    if jsonb_array_length(v_filas) > 0 then
      -- Solo las columnas que trae el respaldo: las que se agregaron después toman su valor de fábrica
      select string_agg(format('%I', a.attname), ', ' order by a.attnum) into v_columnas
      from pg_attribute a where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
        and v_filas -> 0 ? a.attname;
      select string_agg(k, ', ') into v_sobran from jsonb_object_keys(v_filas -> 0) k
        where not exists (select 1 from pg_attribute a where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped and a.attname = k);
      if v_sobran is not null then raise exception 'El respaldo trae datos que la tabla % ya no tiene: %. No se restauró nada.', t, v_sobran; end if;
      execute format('insert into public.%1$I (%2$s) overriding system value
                      select %2$s from jsonb_populate_recordset(null::public.%1$I, $1)', t, v_columnas) using v_filas;
    end if;
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> jsonb_array_length(v_filas) then
      raise exception 'La tabla % quedó con % filas y el respaldo tiene %. No se restauró nada.', t, v_n, jsonb_array_length(v_filas);
    end if;
    if p -> 'tablas' ? t then v_conteo := v_conteo || jsonb_build_object(t, v_n); end if;
  end loop;
  -- Los contadores de cada tabla (también de las propias) siguen desde el último número
  for t, v_columnas in
    select c.relname, a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = any (interno.tablas_respaldo()) and a.attidentity <> '' and not a.attisdropped
  loop
    execute format('select setval(pg_get_serial_sequence(%L, %L), greatest((select coalesce(max(%I), 0) from public.%I), 1))', 'public.' || quote_ident(t), v_columnas, v_columnas, t);
  end loop;
  -- Revisar ya los enlaces que se comprueban al final (llamadas reagendadas)
  set constraints all immediate;
  foreach t in array interno.tablas_respaldo() loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;
  return v_conteo;
end $$;

-- 6) Permisos
revoke all on function public.fn_preguntas_cierre() from public, anon;
revoke all on function public.fn_guardar_cierre(date, jsonb, uuid) from public, anon;
grant execute on function public.fn_preguntas_cierre() to authenticated;
grant execute on function public.fn_guardar_cierre(date, jsonb, uuid) to authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_read_only_user') then
    grant execute on function interno.exportar() to supabase_read_only_user;
  end if;
end $$;
