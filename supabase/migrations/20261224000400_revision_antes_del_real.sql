-- =====================================================================
-- Revisión antes del CRM real (24/12/2026). Dos cálculos; no cambia tablas ni datos.
-- 1) fn_embudo: un día cuenta «con conversaciones» solo si TODOS los que cerraron ese día cargaron el dato. Antes bastaba uno,
--    y los calendarios de todos se dividían por las conversaciones de algunos (salía, por ejemplo, 450 %).
-- 2) fn_marketing: una pieza que solo usó gente que ya venía de otra tiene rastro. Antes decía que no lo tenía.
-- Las dos funciones son copia de …000050 y …000100 con ese único cambio en cada una.
-- =====================================================================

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
  return r;
end $$;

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
    'agendas', v_embudo -> 'agendas', 'asistencias', v_embudo -> 'asistencias', 'no_show', v_embudo -> 'no_show', 'ventas', v_embudo -> 'cierres',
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
