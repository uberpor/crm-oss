-- =====================================================================
-- Núcleo común · El resultado de la llamada (25/12/2026)
-- «No califica» es que se descalificó antes: no hubo llamada, así que no cuenta como asistencia ni como no-show.
-- Queda cancelada y con calificado = false. Quien llegó y no calificaba es «No compró» con calificado = false: sí asistió.
-- Cada función es la última versión con solo ese cambio. No toca datos guardados: las llamadas viejas con
-- asistio + no_califica siguen contando como asistencia hasta que alguien las corrija.
-- Decisión de Nicolás (25/12): la reserva sigue contando como agenda, y al lado se dice cuántas no calificaron;
-- a quien llegó y no calificaba no se le propone seguimiento. Pruebas: tests/db/22_resultado.test.js.
-- =====================================================================

create or replace function public.fn_resultado_llamada(
  p_llamada_id uuid,
  p_estado public.estado_llamada,
  p_resultado public.resultado_llamada default null,
  p_calificado boolean default null,
  p_objecion_principal text default null,
  p_grabacion_url text default null,
  p_sena numeric default null,
  p_nota text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_l public.llamadas;
  v_etapa public.etapa_contacto;
  v_url text := nullif(trim(p_grabacion_url), '');
  v_motivo text; -- por qué se había descalificado, si esto corrige un «No califica»
  v_nota text;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para cargar resultados de llamadas.');
  select * into v_l from public.llamadas where id = p_llamada_id for update;
  if not found then raise exception 'La llamada no existe.'; end if;
  if p_estado not in ('asistio', 'no_show', 'cancelada') then
    raise exception 'El resultado de una llamada es asistió, no-show o cancelada. Para moverla usa fn_reagendar_llamada.';
  end if;
  if v_l.estado = 'reagendada' then raise exception 'Esta llamada se reagendó: carga el resultado en la nueva.'; end if;
  if exists (select 1 from public.ventas where llamada_id = p_llamada_id and estado <> 'cancelada') then
    raise exception 'Esta llamada ya tiene una venta registrada; no se puede cambiar su resultado.';
  end if;
  if p_estado in ('asistio', 'no_show') and v_l.inicio > now() + interval '30 minutes' then
    raise exception 'La llamada todavía no ocurre (es el %, hora de %).',
      to_char(v_l.inicio at time zone public.zona_horaria(), 'DD/MM/YYYY HH24:MI'), interno.hora_de();
  end if;
  if p_estado = 'asistio' and p_resultado is null then
    raise exception 'Falta el resultado: venta, seguimiento o no compra.';
  end if;
  if p_resultado = 'no_califica' then
    raise exception 'Si se descalificó antes de la llamada, usa fn_descalificar_llamada. Si llegó y no calificaba, el resultado es no_compra con calificado = false. Si estás en la web, recarga la página.';
  end if;
  if p_estado <> 'asistio' and p_resultado is not null then
    raise exception 'Solo una llamada a la que asistió tiene resultado.';
  end if;
  if p_estado <> 'asistio' and coalesce(p_sena, 0) > 0 then
    raise exception 'Solo hay seña si la persona asistió.';
  end if;
  if p_sena is not null then perform interno.validar_monto(p_sena, 'la seña', true); end if;
  if v_url is not null and v_url !~ '^https://[^\s]+$' then
    raise exception 'El link de la grabación tiene que empezar con https://';
  end if;

  v_nota := v_l.nota_resultado;
  if v_l.estado = 'cancelada' and v_l.calificado is false then
    v_motivo := substring(v_l.nota_resultado from 'Descalificada: (.*)$');
    v_nota := nullif(regexp_replace(v_l.nota_resultado, '( · )?Descalificada: .*$', ''), '');
  elsif v_l.resultado = 'no_califica' then
    v_motivo := coalesce(v_l.nota_resultado, v_l.objecion_principal, 'No calificó en la llamada');
  end if;

  update public.llamadas set
    estado = p_estado,
    resultado = p_resultado,
    calificado = case when p_estado <> 'asistio' then null -- cancelada con «false» es solo la descalificada
                      when v_motivo is not null then p_calificado
                      else coalesce(p_calificado, calificado) end,
    objecion_principal = coalesce(nullif(trim(p_objecion_principal), ''), objecion_principal),
    grabacion_url = coalesce(v_url, grabacion_url),
    sena = case when p_estado = 'asistio' then p_sena else null end,
    nota_resultado = coalesce(nullif(trim(p_nota), ''), v_nota),
    resultado_el = now(),
    resultado_por = (select id from public.perfiles where id = auth.uid())
  where id = p_llamada_id;

  perform interno.evento(v_l.contacto_id, 'llamada_resultado', jsonb_build_object(
    'llamada_id', p_llamada_id, 'estado', p_estado, 'resultado', p_resultado,
    'objecion', nullif(trim(p_objecion_principal), ''), 'sena', p_sena), v_l.inicio);

  -- Se corrigió un «No califica»: el contacto deja de estar descalificado, salvo que lo esté por otro motivo
  select etapa into v_etapa from public.contactos where id = v_l.contacto_id;
  if v_etapa = 'no_califica' and v_motivo is not null then
    update public.contactos_calificacion set califica = null, motivo_no_califica = null, actualizado_el = now(),
      actualizado_por = (select id from public.perfiles where id = auth.uid())
    where contacto_id = v_l.contacto_id and califica is false and motivo_no_califica = v_motivo;
    if found then
      perform interno.mover_etapa(v_l.contacto_id, 'agendado', true, jsonb_build_object('motivo', 'Se corrigió el resultado de la llamada'));
    end if;
  end if;
  if p_estado = 'asistio' then
    perform interno.mover_etapa(v_l.contacto_id, 'llamada', false, jsonb_build_object('llamada_id', p_llamada_id), v_l.inicio);
    if p_resultado = 'no_compra' and not interno.tiene_venta_vigente(v_l.contacto_id) then
      perform interno.mover_etapa(v_l.contacto_id, 'perdido', true,
        jsonb_build_object('motivo', coalesce(nullif(trim(p_objecion_principal), ''), 'No compró en la llamada')));
    end if;
  end if;
end $$;
comment on function public.fn_resultado_llamada is 'Carga qué pasó con la llamada: asistio (con resultado venta, seguimiento o no_compra), no_show o cancelada. Quien llegó y no calificaba es no_compra con p_calificado = false. Si se descalificó antes de la llamada, usa fn_descalificar_llamada.';

create or replace function public.fn_descalificar_llamada(p_llamada_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_l public.llamadas;
  v_f public.fups;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para descalificar llamadas.');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe por qué no califica.'; end if;
  select * into v_l from public.llamadas where id = p_llamada_id for update;
  if not found then raise exception 'La llamada no existe.'; end if;
  if v_l.estado = 'reagendada' then raise exception 'Esta llamada se reagendó: descalifica la nueva.'; end if;
  if exists (select 1 from public.ventas where llamada_id = p_llamada_id and estado <> 'cancelada') then
    raise exception 'Esta llamada tiene una venta registrada.';
  end if;

  if exists (select 1 from public.llamadas where contacto_id = v_l.contacto_id and id <> p_llamada_id and estado = 'agendada') then
    raise exception 'Esta persona tiene otra llamada agendada. Descalifica esa, o cancélala primero.';
  end if;

  -- Venga de donde venga, queda cancelada: no hubo llamada. La grabación no se toca; la nota que ya estaba se conserva.
  update public.llamadas set estado = 'cancelada', resultado = null, calificado = false, sena = null,
    nota_resultado = concat_ws(' · ', nullif(regexp_replace(nota_resultado, '( · )?Descalificada: .*$', ''), ''), 'Descalificada: ' || trim(p_motivo)),
    resultado_el = now(), resultado_por = (select id from public.perfiles where id = auth.uid())
  where id = p_llamada_id;

  -- Si por error ya se le hacía seguimiento por esta llamada, se corta
  for v_f in update public.fups set estado = 'perdido', cerrado_el = now(), motivo_cierre = 'No calificaba'
             where llamada_id = p_llamada_id and estado = 'activo' returning * loop
    perform interno.evento(v_l.contacto_id, 'fup_cerrado', jsonb_build_object(
      'fup_id', v_f.id, 'estado', 'perdido', 'enviados', v_f.enviados, 'motivo', 'No calificaba'));
  end loop;

  perform interno.evento(v_l.contacto_id, 'llamada_descalificada',
    jsonb_build_object('llamada_id', p_llamada_id, 'motivo', trim(p_motivo)));
  if not interno.tiene_venta_vigente(v_l.contacto_id) then
    insert into public.contactos_calificacion (contacto_id, califica, motivo_no_califica, actualizado_por)
    values (v_l.contacto_id, false, trim(p_motivo), (select id from public.perfiles where id = auth.uid()))
    on conflict (contacto_id) do update set califica = false, motivo_no_califica = excluded.motivo_no_califica,
      actualizado_el = now(), actualizado_por = excluded.actualizado_por;
    perform interno.mover_etapa(v_l.contacto_id, 'no_califica', true, jsonb_build_object('motivo', trim(p_motivo)));
  end if;
end $$;
comment on function public.fn_descalificar_llamada is 'La persona se descalificó antes de la llamada: queda cancelada con calificado = false y el contacto en no califica. No cuenta como asistencia ni como no-show. Pide motivo. Sirve también para corregir un resultado mal cargado.';

-- De las agendas de esos días (las mismas que cuenta el embudo, sin las reagendas), cuántas terminaron descalificadas antes de
-- la llamada. Si se reagendó, vale en qué quedó la última: la agenda es una sola.
create function interno.agendas_no_califican(p_desde date, p_hasta date) returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  with recursive cadena as (
    select id, reagendada_a, estado, calificado from public.llamadas
    where reagendada_de is null and (agendada_el at time zone public.zona_horaria())::date between p_desde and p_hasta
    union all
    select s.id, s.reagendada_a, s.estado, s.calificado from cadena c join public.llamadas s on s.id = c.reagendada_a
  )
  select count(*)::int from cadena where reagendada_a is null and estado = 'cancelada' and calificado is false
$$;
revoke all on function interno.agendas_no_califican(date, date) from public, anon, authenticated;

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
                    (agendada_el at time zone public.zona_horaria())::date as dia_agenda,
                    estado = 'cancelada' and calificado is false as descalificada from public.llamadas),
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
    'agendas_no_califican', interno.agendas_no_califican(v_desde, v_hasta),
    'reagendas', (select count(*) from l where dia_agenda between v_desde and v_hasta and reagendada_de is not null),
    'llamadas_programadas', (select count(*) from l where dia between v_desde and v_hasta and estado <> 'reagendada' and not descalificada),
    'asistencias', (select count(*) from l where dia between v_desde and v_hasta and estado = 'asistio'),
    'no_show', (select count(*) from l where dia between v_desde and v_hasta and estado = 'no_show'),
    'canceladas', (select count(*) from l where dia between v_desde and v_hasta and estado = 'cancelada' and not descalificada),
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

-- Marketing muestra el mismo número de agendas, con la misma aclaración
create or replace function public.fn_marketing(p_desde date default null, p_hasta date default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_desde date := coalesce(p_desde, date_trunc('week', public.hoy_local())::date);
  v_hasta date := coalesce(p_hasta, v_desde + 6);
  v_zona text := public.zona_horaria();
  v_plata boolean := public.ve_plata();
  v_mc_desde date;
  v_hay_comento boolean;
  v_hay_converso boolean;
  v_embudo jsonb;
  v_contenidos jsonb;
  v_palabras jsonb;
  r jsonb;
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  if v_hasta < v_desde then raise exception 'La fecha final es anterior a la inicial.'; end if;
  if v_hasta - v_desde > 400 then raise exception 'Elige un período de hasta 400 días.'; end if;
  v_embudo := public.fn_embudo(v_desde, v_hasta);
  select (min(ocurrido_el) at time zone v_zona)::date, bool_or(tipo = 'comento'), bool_or(tipo in ('escribio', 'respondio', 'conversacion'))
    into v_mc_desde, v_hay_comento, v_hay_converso from public.manychat_eventos;
  v_hay_comento := coalesce(v_hay_comento, false);
  v_hay_converso := coalesce(v_hay_converso, false);

  with dia as ( -- una foto por pieza y día: si hay dos fuentes, la última medida
    select distinct on (m.contenido_id, m.fecha) m.* from public.contenido_metricas m order by m.contenido_id, m.fecha, m.medido_el desc, m.fuente
  ), ultima as (
    select distinct on (d.contenido_id) d.* from dia d order by d.contenido_id, d.fecha desc
  ), k as (
    select c.*, (c.publicado_el at time zone v_zona)::date as dia_pub, u.fecha as medida_fecha, u.fuente, u.medido_el, u.vistas, u.alcance, u.me_gusta,
      u.comentarios, u.guardados, u.compartidos, u.segundos_promedio, u.tasa_salto, u.fecha - (c.publicado_el at time zone v_zona)::date as edad
    from public.contenidos c left join ultima u on u.contenido_id = c.id
  ), ras as (
    select x.*, (x.toque_el at time zone v_zona)::date between v_desde and v_hasta as en_rango from interno.rastros() x where x.clase = 'reel'
  ), suma as (
    select clave,
      count(*) as personas, count(*) filter (where converso) as conversaron, count(*) filter (where agendo) as agendaron,
      count(*) filter (where asistio) as asistieron, sum(ventas) as ventas, sum(cobrado) filter (where contacto_id is not null) as cobrado,
      count(*) filter (where en_rango) as p_personas, count(*) filter (where en_rango and converso) as p_conversaron,
      count(*) filter (where en_rango and agendo) as p_agendaron, count(*) filter (where en_rango and asistio) as p_asistieron,
      sum(ventas) filter (where en_rango) as p_ventas, sum(cobrado) filter (where en_rango and contacto_id is not null) as p_cobrado
    from ras group by clave
  ), com as (
    select e.codigo, count(distinct e.manychat_id) filter (where e.tipo = 'comento') as comentaron,
      count(distinct e.manychat_id) filter (where e.tipo = 'comento' and (e.ocurrido_el at time zone v_zona)::date between v_desde and v_hasta) as p_comentaron,
      count(distinct e.manychat_id) filter (where e.tipo = 'recurso') as recibieron
    from public.manychat_eventos e where e.codigo is not null group by e.codigo
  ), comparada as (
    select k.id,
      coalesce(a.mediana, b.mediana) as mediana,
      case when a.mediana is not null then 'misma_edad' when b.mediana is not null then 'total' end as base,
      case when a.mediana is not null then a.n when b.mediana is not null then b.n else greatest(a.n, b.n) end as n
    from k
    left join lateral ( -- otras del mismo tipo, de los 90 días anteriores, medidas a la MISMA edad
      select case when count(*) >= 5 then percentile_cont(0.5) within group (order by z.vistas) end as mediana, count(*) as n
      from (select distinct on (o.id) d.vistas
            from k o join dia d on d.contenido_id = o.id
            where o.tipo = k.tipo and o.id <> k.id and o.publicado_el < k.publicado_el and o.publicado_el >= k.publicado_el - interval '90 days'
              and d.vistas is not null and abs((d.fecha - o.dia_pub) - k.edad) <= case when k.edad < 3 then 0 else 1 end
            order by o.id, abs((d.fecha - o.dia_pub) - k.edad), d.fecha) z
    ) a on true
    left join lateral ( -- sin historial por edad: totales, solo entre piezas de 7 días o más
      select case when count(*) >= 5 then percentile_cont(0.5) within group (order by o.vistas) end as mediana, count(*) as n
      from k o where k.edad >= 7 and o.edad >= 7 and o.tipo = k.tipo and o.id <> k.id and o.vistas is not null
        and o.publicado_el < k.publicado_el and o.publicado_el >= k.publicado_el - interval '90 days'
    ) b on true
  )
  select coalesce(jsonb_agg(f.fila order by f.dia_pub desc, f.codigo), '[]'::jsonb) into v_contenidos
  from (
    select k.dia_pub, k.codigo, jsonb_build_object(
      'id', k.id, 'codigo', k.codigo, 'tipo', k.tipo, 'titulo', k.titulo, 'permalink', k.permalink, 'publicado', k.dia_pub, 'palabra_clave', k.palabra_clave,
      'en_rango', k.dia_pub between v_desde and v_hasta,
      'fuente', k.fuente, 'medido_el', k.medido_el, 'edad', k.edad,
      'vistas', k.vistas, 'alcance', k.alcance, 'me_gusta', k.me_gusta, 'comentarios', k.comentarios, 'guardados', k.guardados,
      'compartidos', k.compartidos, 'segundos_promedio', k.segundos_promedio, 'tasa_salto', k.tasa_salto,
      'mediana', round(cp.mediana::numeric), 'base', cp.base, 'comparadas', cp.n,
      'multiplo', case when cp.mediana > 0 and k.vistas is not null then round((k.vistas / cp.mediana)::numeric, 2) end,
      'vistas_periodo', (
        select case when fin.vistas >= ini.vistas then fin.vistas - ini.vistas end
        from (select d.vistas from dia d where d.contenido_id = k.id and d.fecha between v_desde and v_hasta and d.vistas is not null order by d.fecha desc limit 1) fin,
             (select d.vistas from dia d where d.contenido_id = k.id and d.fecha between v_desde - 2 and v_desde and d.vistas is not null order by d.fecha limit 1) ini),
      -- Sin ningún rastro no se sabe si trajo a alguien: SIN DATO, no 0. Si solo lo usó gente que ya había llegado por otra pieza,
      -- sí hay rastro: se ve cuántas comentaron, y lo que vino después cuenta para la primera (0 aquí)
      'total', case when s.clave is not null or co.codigo is not null then jsonb_build_object(
        'comentaron', case when v_hay_comento then coalesce(co.comentaron, 0) end, 'conversaron', case when v_hay_converso then coalesce(s.conversaron, 0) end,
        'agendaron', coalesce(s.agendaron, 0), 'asistieron', coalesce(s.asistieron, 0), 'ventas', coalesce(s.ventas, 0), 'cobrado', case when v_plata then coalesce(s.cobrado, 0) end) end,
      'periodo', case when s.clave is not null or co.codigo is not null then jsonb_build_object(
        'personas', coalesce(s.p_personas, 0), 'comentaron', case when v_hay_comento then coalesce(co.p_comentaron, 0) end, 'conversaron', case when v_hay_converso then coalesce(s.p_conversaron, 0) end,
        'agendaron', coalesce(s.p_agendaron, 0), 'asistieron', coalesce(s.p_asistieron, 0), 'ventas', coalesce(s.p_ventas, 0), 'cobrado', case when v_plata then coalesce(s.p_cobrado, 0) end) end
    ) as fila
    from k left join comparada cp on cp.id = k.id left join suma s on s.clave = k.codigo left join com co on co.codigo = k.codigo
    where k.dia_pub between v_desde and v_hasta or s.p_personas > 0
  ) f;

  with ras as (
    select x.*, (x.toque_el at time zone v_zona)::date between v_desde and v_hasta as en_rango from interno.rastros() x where x.clase = 'palabra'
  ), uso as (
    select e.palabra, count(distinct e.manychat_id) as usaron, count(distinct e.manychat_id) filter (where e.codigo is null) as sin_reel
    from public.manychat_eventos e
    where e.palabra is not null and (e.ocurrido_el at time zone v_zona)::date between v_desde and v_hasta group by e.palabra
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'palabra', u.palabra, 'usaron', u.usaron, 'sin_reel', u.sin_reel,
    'primeras', q.n, 'conversaron', case when v_hay_converso then q.conversaron end, 'agendaron', q.agendaron, 'asistieron', q.asistieron,
    'ventas', q.ventas, 'cobrado', case when v_plata then q.cobrado end,
    'reels', (select count(*) from public.contenidos c where c.palabra_clave = u.palabra)) order by u.usaron desc, u.palabra), '[]'::jsonb) into v_palabras
  from uso u
  cross join lateral (
    select count(*) as n, count(*) filter (where converso) as conversaron, count(*) filter (where agendo) as agendaron, count(*) filter (where asistio) as asistieron,
      coalesce(sum(ventas), 0) as ventas, coalesce(sum(cobrado) filter (where contacto_id is not null), 0) as cobrado
    from ras where ras.clave = u.palabra and ras.en_rango) q;

  with ev as (
    select e.*, (e.ocurrido_el at time zone v_zona)::date as dia from public.manychat_eventos e
    where (e.ocurrido_el at time zone v_zona)::date between v_desde and v_hasta
  ), cuenta as (
    select distinct on (m.fecha) m.* from public.cuenta_metricas m where m.fecha between v_desde and v_hasta order by m.fecha, m.medido_el desc, m.fuente
  ), eod as (
    -- *_completo: todos los setters que cerraron ese día cargaron el dato (si falta uno, ese día no se compara)
    select fecha, sum(conversaciones_nuevas) as conversaciones, sum(agendas_logradas) as agendas,
           bool_and(conversaciones_nuevas is not null) as conversaciones_completo, bool_and(agendas_logradas is not null) as agendas_completo
    from public.reportes_dia where fecha between v_desde and v_hasta group by fecha
  ), ag as (
    select l.contacto_id, (l.agendada_el at time zone v_zona)::date as dia from public.llamadas l where l.reagendada_de is null
  ), con_reel as (
    select distinct contacto_id from interno.rastros() where clase = 'reel' and contacto_id is not null
  )
  select jsonb_build_object(
    'cuenta', jsonb_build_object(
      'vistas', (select sum(vistas) from cuenta), 'dias_vistas', (select count(*) from cuenta where vistas is not null),
      'seguidores', (select seguidores from cuenta where seguidores is not null order by fecha desc limit 1),
      'seguidores_nuevos', (select sum(seguidores_nuevos) from cuenta), 'dias', least(v_hasta, public.hoy_local()) - v_desde + 1,
      'fuentes', (select jsonb_agg(distinct fuente) from cuenta), 'medido_el', (select max(medido_el) from cuenta)),
    'comentaron', case when v_hay_comento and v_mc_desde <= v_hasta then (select count(distinct manychat_id) from ev where tipo = 'comento') end,
    'recibieron', case when exists (select 1 from public.manychat_eventos where tipo = 'recurso') and v_mc_desde <= v_hasta then (select count(distinct manychat_id) from ev where tipo = 'recurso') end,
    'conversaron', case when v_hay_converso and v_mc_desde <= v_hasta then (select count(distinct manychat_id) from ev where tipo in ('escribio', 'respondio', 'conversacion')) end,
    'agendas', v_embudo -> 'agendas', 'agendas_no_califican', v_embudo -> 'agendas_no_califican', 'asistencias', v_embudo -> 'asistencias', 'no_show', v_embudo -> 'no_show', 'ventas', v_embudo -> 'cierres',
    'sin_resultado', v_embudo -> 'sin_resultado',
    'cobrado', case when v_plata then (select coalesce(sum(monto), 0) from public.cobros where estado = 'pagado' and pagado_el between v_desde and v_hasta)
                                    - (select coalesce(sum(monto), 0) from public.reembolsos where fecha between v_desde and v_hasta) end,
    'agendas_con_reel', (select count(*) from ag join con_reel using (contacto_id) where ag.dia between v_desde and v_hasta),
    'ventas_con_reel', (select count(*) from public.ventas v join con_reel using (contacto_id) where v.fecha_cierre between v_desde and v_hasta and v.estado <> 'cancelada'),
    -- Lo que miden dos fuentes: se comparan SOLO los días en que las dos pudieron medir. Nunca se suman.
    'comparacion', jsonb_build_object(
      'conversaciones', (select jsonb_build_object('dias', count(*), 'eod', sum(conversaciones),
          'otra', sum((select count(distinct ev.manychat_id) from ev where ev.dia = eod.fecha and ev.tipo = 'conversacion')))
        from eod where conversaciones_completo and fecha >= v_mc_desde
          and exists (select 1 from public.manychat_eventos where tipo = 'conversacion')),
      'agendas', (select jsonb_build_object('dias', count(*), 'eod', sum(agendas), 'otra', sum((select count(*) from ag where ag.dia = eod.fecha)))
        from eod where agendas_completo)),
    'eod', jsonb_build_object('dias', (select count(*) from eod), 'conversaciones', (select sum(conversaciones) from eod),
      'dias_conversaciones', (select count(*) from eod where conversaciones is not null),
      'calendarios', v_embudo -> 'calendarios_enviados', 'agendas', (select sum(agendas) from eod))
  ) into r;

  return jsonb_build_object('desde', v_desde, 'hasta', v_hasta, 'embudo', r, 'contenidos', v_contenidos, 'palabras', v_palabras,
    'fuentes', jsonb_build_object(
      'contenido', (select jsonb_build_object('fuente', fuente, 'hecha_el', hecha_el, 'piezas', piezas, 'detalle', detalle,
        -- De cuándo son los números (un CSV viejo cargado hoy sigue siendo viejo)
        'medido_el', greatest((select max(medido_el) from public.contenido_metricas), (select max(medido_el) from public.cuenta_metricas))) from public.importaciones_contenido where estado = 'ok' order by hecha_el desc limit 1),
      'error', (select jsonb_build_object('fuente', i.fuente, 'hecha_el', i.hecha_el, 'detalle', i.detalle) from public.importaciones_contenido i
                where i.estado = 'error' and i.hecha_el > coalesce((select max(hecha_el) from public.importaciones_contenido where estado = 'ok'), '-infinity') order by i.hecha_el desc limit 1),
      'manychat_desde', v_mc_desde, 'manychat_ultimo', (select max(ocurrido_el) from public.manychat_eventos),
      'eod_ultimo', (select max(fecha) from public.reportes_dia),
      'reels_sin_cargar', (select count(distinct e.codigo) from public.manychat_eventos e where e.codigo is not null
                           and not exists (select 1 from public.contenidos c where c.codigo = e.codigo))));
end $$;

-- El reporte del día en Discord, también
create or replace function interno.eod_para_discord(p_id uuid, p_llamador uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'eod', (select coalesce(jsonb_object_agg(q.campo, to_jsonb(r) -> q.campo), '{}'::jsonb) from interno.preguntas_cierre q)
      || jsonb_build_object('fecha', r.fecha, 'setter_id', r.setter_id, 'setter_nombre', p.nombre,
        'respuestas', (select coalesce(jsonb_agg(jsonb_build_object('campo', q.campo, 'etiqueta', q.etiqueta, 'tipo', q.tipo, 'valor', to_jsonb(r) -> q.campo)
                         order by q.orden, q.campo), '[]'::jsonb) from interno.preguntas_cierre q where q.activa)),
    'agendas_crm', (select count(*)::int from public.llamadas l
                    where l.reagendada_de is null and (l.agendada_el at time zone public.zona_horaria())::date = r.fecha),
    'agendas_no_califican', interno.agendas_no_califican(r.fecha, r.fecha))
  from public.reportes_dia r
  join public.perfiles p on p.id = r.setter_id
  join public.perfiles yo on yo.id = p_llamador and yo.activo
  join public.permisos_rol pr on pr.rol = yo.rol
  where r.id = p_id and (r.setter_id = p_llamador or pr.administra)
$$;

-- La lista para empezar seguimiento. Los que ya están activos siguen.
create or replace function public.fn_fups_hoy()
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
        and not (l.resultado = 'no_compra' and l.calificado is false) -- llegó y no calificaba
        and (l.inicio at time zone public.zona_horaria())::date >= v_hoy - 14
        and not interno.tiene_venta_vigente(l.contacto_id)
        and not exists (select 1 from public.fups f where f.contacto_id = l.contacto_id
                        and (f.estado = 'activo' or f.llamada_id = l.id))
        and not exists (select 1 from public.llamadas l2 where l2.contacto_id = l.contacto_id
                        and l2.inicio > l.inicio and l2.estado in ('agendada', 'asistio'))), '[]'::jsonb),
    'activos', (select count(*) from public.fups where estado = 'activo')
  );
end $$;
