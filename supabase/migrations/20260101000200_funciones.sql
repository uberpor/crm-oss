-- =====================================================================
-- 2/5 · Funciones: la única forma de mover plata y estados
-- Todas validan permisos y reglas, y dejan rastro (eventos + auditoría).
-- Los mensajes de error están en español para mostrarlos tal cual.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Ayudantes internos
-- ---------------------------------------------------------------------
-- Monto para mostrar en los mensajes: «US$ 1,234.50» (o sin centavos)
create function interno.plata(p_monto numeric) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select interno.simbolo() || ' ' ||
    to_char(p_monto, case when interno.decimales() = 0 then 'FM999,999,999,990' else 'FM999,999,999,990.00' end)
$$;

create function interno.validar_monto(p_monto numeric, p_campo text, p_permite_cero boolean default false)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if p_monto is null then raise exception 'Falta %.', p_campo; end if;
  if p_monto < 0 or (p_monto = 0 and not p_permite_cero) then
    raise exception '% tiene que ser mayor que cero.', initcap(p_campo);
  end if;
  if p_monto <> round(p_monto, interno.decimales()) then
    if interno.decimales() = 0 then raise exception '% va sin decimales.', initcap(p_campo); end if;
    raise exception '% admite como máximo % decimales.', initcap(p_campo), interno.decimales();
  end if;
  if p_monto > interno.monto_maximo() then
    raise exception '% es demasiado grande (más de %).', initcap(p_campo), interno.plata(interno.monto_maximo());
  end if;
end $$;

create function interno.exigir_mes_abierto(p_fecha date) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.meses_cerrados where mes = interno.mes_de(p_fecha)) then
    raise exception 'El mes % está cerrado: no se puede registrar ni cambiar plata con esa fecha. Pide que lo reabran en Ajustes.',
      to_char(p_fecha, 'MM/YYYY');
  end if;
end $$;

create function interno.rango_etapa(p public.etapa_contacto) returns integer
language sql immutable set search_path = public, pg_temp
as $$
  select case p when 'nuevo' then 1 when 'conversacion' then 2 when 'agendado' then 3
                when 'llamada' then 4 when 'cliente' then 5 else 0 end
$$;

create function interno.perfil_activo(p uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from public.perfiles where id = p and activo) $$;

create function interno.dueno_principal() returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$ select id from public.perfiles where rol = 'dueno' and activo order by creado_el limit 1 $$;

create function interno.tiene_venta_vigente(p_contacto uuid, p_excepto uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public.ventas
                 where contacto_id = p_contacto and estado in ('activa', 'pagada')
                   and id is distinct from p_excepto)
$$;

-- Mueve la etapa: por defecto solo avanza; con p_forzar puede ir a cualquier etapa.
create function interno.mover_etapa(p_contacto uuid, p_etapa public.etapa_contacto,
                                    p_forzar boolean default false, p_detalle jsonb default '{}'::jsonb,
                                    p_ocurrido timestamptz default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_actual public.etapa_contacto;
begin
  select etapa into v_actual from public.contactos where id = p_contacto for update;
  if not found then raise exception 'El contacto no existe.'; end if;
  if v_actual = p_etapa then return false; end if;
  if not p_forzar and interno.rango_etapa(p_etapa) <= interno.rango_etapa(v_actual) then return false; end if;
  update public.contactos set etapa = p_etapa, etapa_cambiada_el = now() where id = p_contacto;
  perform interno.evento(p_contacto, 'etapa',
    jsonb_build_object('de', v_actual, 'a', p_etapa) || coalesce(p_detalle, '{}'::jsonb), p_ocurrido);
  return true;
end $$;

-- Si el contacto ya no tiene ventas vigentes, vuelve a "perdido".
create function interno.contacto_sin_venta(p_contacto uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not interno.tiene_venta_vigente(p_contacto) then
    perform interno.mover_etapa(p_contacto, 'perdido', true, jsonb_build_object('motivo', p_motivo));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Contactos
-- ---------------------------------------------------------------------
create function interno.validar_datos_contacto(p_instagram text, p_telefono text, p_email text) returns void
language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if p_instagram is not null and interno.normalizar_ig(p_instagram) !~ '^[a-z0-9._]{1,30}$' then
    raise exception 'El Instagram «%» no es válido (solo letras, números, punto y guion bajo).', p_instagram;
  end if;
  if p_telefono is not null and trim(p_telefono) <> '' and interno.normalizar_telefono(p_telefono) !~ '^\+?[0-9]{6,15}$' then
    raise exception 'El teléfono «%» no es válido. Escríbelo con código de país, por ejemplo %.', p_telefono, interno.telefono_ejemplo();
  end if;
  if p_email is not null and trim(p_email) <> '' and interno.normalizar_email(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'El correo «%» no es válido.', p_email;
  end if;
end $$;

create function public.fn_crear_contacto(
  p_nombre text,
  p_instagram text default null,
  p_telefono text default null,
  p_email text default null,
  p_interes text default null,
  p_fuente public.fuente_contacto default null,
  p_etapa public.etapa_contacto default 'nuevo',
  p_notas text default null,
  p_responsable_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_ig text := interno.normalizar_ig(p_instagram);
  v_email text := interno.normalizar_email(p_email);
  v_otro text;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para crear contactos.');
  if coalesce(trim(p_nombre), '') = '' then raise exception 'Falta el nombre del contacto.'; end if;
  if p_etapa not in ('nuevo', 'conversacion') then
    raise exception 'Un contacto nuevo empieza en «nuevo» o «conversación». Para agendarlo usa fn_agendar_llamada.';
  end if;
  perform interno.validar_datos_contacto(p_instagram, p_telefono, p_email);
  select nombre into v_otro from public.contactos
   where (v_ig is not null and instagram = v_ig) or (v_email is not null and email = v_email) limit 1;
  if found then
    raise exception 'Ya existe un contacto con ese Instagram o correo: %.', v_otro using errcode = '23505';
  end if;
  if p_responsable_id is not null and not interno.perfil_activo(p_responsable_id) then
    raise exception 'El responsable elegido no es un usuario activo.';
  end if;

  insert into public.contactos (nombre, instagram, telefono, email, interes, fuente, notas, responsable_id)
  values (p_nombre, v_ig, p_telefono, v_email, nullif(trim(p_interes), ''), coalesce(p_fuente, interno.fuente_principal()::public.fuente_contacto),
          nullif(trim(p_notas), ''), p_responsable_id)
  returning id into v_id;

  if p_etapa = 'conversacion' then perform interno.mover_etapa(v_id, 'conversacion'); end if;
  return v_id;
end $$;
comment on function public.fn_crear_contacto is 'Crea un contacto (etapa nuevo o conversacion). Rechaza duplicados por Instagram o correo.';

create function public.fn_marcar_contacto(p_contacto_id uuid, p_etapa public.etapa_contacto, p_nota text default null)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_c public.contactos;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para cambiar la etapa de un contacto.');
  select * into v_c from public.contactos where id = p_contacto_id for update;
  if not found then raise exception 'El contacto no existe.'; end if;
  if p_etapa not in ('nuevo', 'conversacion', 'perdido', 'no_califica') then
    raise exception 'Esa etapa se marca sola: «agendado» al agendar una llamada, «tuvo llamada» al cargar su resultado y «cliente» al registrar la venta.';
  end if;
  if v_c.etapa = p_etapa then return; end if;
  if interno.tiene_venta_vigente(p_contacto_id) then
    raise exception '% tiene una venta vigente. Para sacarlo de «cliente», cancela o reembolsa la venta.', v_c.nombre;
  end if;
  if p_etapa in ('perdido', 'no_califica') then
    if coalesce(trim(p_nota), '') = '' then raise exception 'Escribe el motivo.'; end if;
    if exists (select 1 from public.llamadas where contacto_id = p_contacto_id and estado = 'agendada') then
      raise exception '% tiene una llamada agendada. Primero cárgala como cancelada.', v_c.nombre;
    end if;
  end if;
  perform interno.mover_etapa(p_contacto_id, p_etapa, true, jsonb_build_object('nota', nullif(trim(p_nota), '')));
  if p_etapa = 'no_califica' then
    insert into public.contactos_calificacion (contacto_id, califica, motivo_no_califica, actualizado_por)
    values (p_contacto_id, false, trim(p_nota), auth.uid())
    on conflict (contacto_id) do update
      set califica = false, motivo_no_califica = excluded.motivo_no_califica,
          actualizado_por = excluded.actualizado_por, actualizado_el = now();
  end if;
end $$;
comment on function public.fn_marcar_contacto is 'Mueve a mano la etapa de un contacto a nuevo, conversacion, perdido o no_califica (con motivo).';

create function public.fn_calificar_contacto(
  p_contacto_id uuid,
  p_capital_declarado numeric default null,
  p_califica boolean default null,
  p_motivo_no_califica text default null,
  p_puntaje integer default null,
  p_notas text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_c public.contactos;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para calificar contactos.');
  select * into v_c from public.contactos where id = p_contacto_id for update;
  if not found then raise exception 'El contacto no existe.'; end if;
  if p_capital_declarado is not null then
    perform interno.validar_monto(p_capital_declarado, 'el capital declarado', true);
  end if;
  if p_puntaje is not null and (p_puntaje < 0 or p_puntaje > 10) then
    raise exception 'El puntaje va de 0 a 10.';
  end if;
  if p_califica = false and coalesce(trim(p_motivo_no_califica), '') = '' then
    raise exception 'Escribe por qué no califica.';
  end if;

  insert into public.contactos_calificacion
    (contacto_id, capital_declarado, califica, motivo_no_califica, puntaje, notas, actualizado_por)
  values (p_contacto_id, p_capital_declarado, p_califica,
          case when p_califica = false then trim(p_motivo_no_califica) end,
          p_puntaje, nullif(trim(p_notas), ''), auth.uid())
  on conflict (contacto_id) do update set
    capital_declarado = excluded.capital_declarado,
    califica = excluded.califica,
    motivo_no_califica = excluded.motivo_no_califica,
    puntaje = excluded.puntaje,
    notas = excluded.notas,
    actualizado_por = excluded.actualizado_por,
    actualizado_el = now();

  perform interno.evento(p_contacto_id, 'calificacion', jsonb_build_object(
    'capital_declarado', p_capital_declarado, 'califica', p_califica,
    'motivo_no_califica', p_motivo_no_califica, 'puntaje', p_puntaje));

  if p_califica = false and v_c.etapa <> 'cliente' then
    perform interno.mover_etapa(p_contacto_id, 'no_califica', true, jsonb_build_object('motivo', trim(p_motivo_no_califica)));
  elsif p_califica = true and v_c.etapa = 'no_califica' then
    perform interno.mover_etapa(p_contacto_id, 'conversacion', true, jsonb_build_object('motivo', 'Volvió a calificar'));
  end if;
end $$;
comment on function public.fn_calificar_contacto is 'Guarda la calificación: capital declarado, si califica, motivo de no califica, puntaje 0-10 y notas.';

-- ---------------------------------------------------------------------
-- Llamadas
-- ---------------------------------------------------------------------
create function interno.agendar(
  p_contacto uuid, p_inicio timestamptz, p_nota text, p_duracion integer, p_closer uuid, p_setter uuid,
  p_agendada_el timestamptz, p_fuente public.fuente_llamada, p_cal_evento text, p_cal_invitado text,
  p_reagendada_de uuid, p_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid := coalesce(p_id, gen_random_uuid());
  v_agendada timestamptz := coalesce(p_agendada_el, now());
  v_closer uuid := coalesce(p_closer, interno.dueno_principal());
  v_otra timestamptz;
begin
  perform 1 from public.contactos where id = p_contacto for update;
  if not found then raise exception 'El contacto no existe.'; end if;
  if p_inicio is null then raise exception 'Falta la fecha y hora de la llamada.'; end if;
  if p_inicio > now() + interval '1 year' then raise exception 'La llamada no puede ser a más de un año.'; end if;
  if p_inicio < now() - interval '90 days' then raise exception 'La llamada no puede ser de hace más de 90 días.'; end if;
  if coalesce(p_duracion, 45) not between 5 and 480 then raise exception 'La duración va de 5 a 480 minutos.'; end if;
  if v_agendada > now() + interval '5 minutes' then raise exception 'La fecha en que agendó no puede ser futura.'; end if;
  if v_agendada > p_inicio then raise exception 'La reserva no puede ser posterior a la llamada.'; end if;
  if v_closer is not null and not interno.perfil_activo(v_closer) then raise exception 'El closer elegido no es un usuario activo.'; end if;
  if p_setter is not null and not interno.perfil_activo(p_setter) then raise exception 'El setter elegido no es un usuario activo.'; end if;

  select inicio into v_otra from public.llamadas
   where contacto_id = p_contacto and estado = 'agendada' and id is distinct from p_reagendada_de;
  if found then
    raise exception 'Este contacto ya tiene una llamada agendada (%, hora de %). Reagéndala en vez de crear otra.',
      to_char(v_otra at time zone public.zona_horaria(), 'DD/MM/YYYY HH24:MI'), interno.hora_de();
  end if;

  insert into public.llamadas (id, contacto_id, inicio, duracion_min, agendada_el, closer_id, setter_id, fuente,
                               calendly_evento_uri, calendly_invitado_uri, nota_agenda, reagendada_de, creado_por)
  values (v_id, p_contacto, p_inicio, coalesce(p_duracion, 45), v_agendada, v_closer, p_setter, p_fuente,
          p_cal_evento, p_cal_invitado, nullif(trim(p_nota), ''), p_reagendada_de,
          (select id from public.perfiles where id = auth.uid()));

  perform interno.mover_etapa(p_contacto, 'agendado', false, jsonb_build_object('llamada_id', v_id), v_agendada);
  perform interno.evento(p_contacto, case when p_reagendada_de is null then 'llamada_agendada' else 'llamada_reagendada' end,
    jsonb_build_object('llamada_id', v_id, 'inicio', p_inicio, 'fuente', p_fuente, 'reagendada_de', p_reagendada_de), v_agendada);
  return v_id;
end $$;

create function public.fn_agendar_llamada(
  p_contacto_id uuid,
  p_inicio timestamptz,
  p_nota_agenda text default null,
  p_duracion_min integer default 45,
  p_closer_id uuid default null,
  p_setter_id uuid default null,
  p_agendada_el timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para agendar llamadas.');
  return interno.agendar(p_contacto_id, p_inicio, p_nota_agenda, p_duracion_min, p_closer_id,
                         coalesce(p_setter_id, auth.uid()), p_agendada_el, 'manual', null, null, null);
end $$;
comment on function public.fn_agendar_llamada is 'Agenda una llamada (carga manual). p_inicio con zona horaria, p. ej. 2026-11-25T15:00:00-05:00. p_agendada_el = cuándo reservó la persona (por defecto ahora). Devuelve el id.';

create function interno.reagendar(p_llamada uuid, p_nuevo_inicio timestamptz, p_nota text, p_cal_evento text,
                                  p_cal_invitado text, p_agendada_el timestamptz default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_l public.llamadas;
  v_nueva uuid := gen_random_uuid();
begin
  select * into v_l from public.llamadas where id = p_llamada for update;
  if not found then raise exception 'La llamada no existe.'; end if;
  if v_l.reagendada_a is not null then raise exception 'Esta llamada ya se reagendó antes.'; end if;
  if v_l.estado not in ('agendada', 'no_show', 'cancelada') then
    raise exception 'Solo se reagenda una llamada agendada, de no-show o cancelada (esta está «%»).', v_l.estado;
  end if;
  if p_nuevo_inicio is null then raise exception 'Falta la nueva fecha y hora.'; end if;
  if v_l.estado = 'agendada' and p_nuevo_inicio = v_l.inicio then raise exception 'La nueva hora es igual a la actual.'; end if;

  if v_l.estado = 'agendada' then
    update public.llamadas set estado = 'reagendada', reagendada_a = v_nueva where id = p_llamada;
  else
    update public.llamadas set reagendada_a = v_nueva where id = p_llamada;
  end if;
  perform interno.agendar(v_l.contacto_id, p_nuevo_inicio, coalesce(nullif(trim(p_nota), ''), v_l.nota_agenda),
                          v_l.duracion_min, v_l.closer_id, v_l.setter_id, coalesce(p_agendada_el, now()),
                          case when p_cal_invitado is null then 'manual' else 'calendly' end::public.fuente_llamada,
                          p_cal_evento, p_cal_invitado, p_llamada, v_nueva);
  return v_nueva;
end $$;

create function public.fn_reagendar_llamada(p_llamada_id uuid, p_nuevo_inicio timestamptz, p_nota text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para reagendar llamadas.');
  return interno.reagendar(p_llamada_id, p_nuevo_inicio, p_nota, null, null);
end $$;
comment on function public.fn_reagendar_llamada is 'Mueve una llamada a otra fecha (o vuelve a agendar tras un no-show o cancelación). Crea una llamada nueva enlazada y devuelve su id.';

create function public.fn_resultado_llamada(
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
    raise exception 'Falta el resultado: venta, seguimiento, no compra o no califica.';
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

  update public.llamadas set
    estado = p_estado,
    resultado = p_resultado,
    calificado = case when p_resultado = 'no_califica' then false
                      when p_estado = 'asistio' then coalesce(p_calificado, calificado)
                      else calificado end,
    objecion_principal = coalesce(nullif(trim(p_objecion_principal), ''), objecion_principal),
    grabacion_url = coalesce(v_url, grabacion_url),
    sena = case when p_estado = 'asistio' then p_sena else null end,
    nota_resultado = coalesce(nullif(trim(p_nota), ''), nota_resultado),
    resultado_el = now(),
    resultado_por = (select id from public.perfiles where id = auth.uid())
  where id = p_llamada_id;

  perform interno.evento(v_l.contacto_id, 'llamada_resultado', jsonb_build_object(
    'llamada_id', p_llamada_id, 'estado', p_estado, 'resultado', p_resultado,
    'objecion', nullif(trim(p_objecion_principal), ''), 'sena', p_sena), v_l.inicio);

  select etapa into v_etapa from public.contactos where id = v_l.contacto_id;
  if p_estado = 'asistio' then
    perform interno.mover_etapa(v_l.contacto_id, 'llamada', false, jsonb_build_object('llamada_id', p_llamada_id), v_l.inicio);
    if p_resultado = 'no_compra' and not interno.tiene_venta_vigente(v_l.contacto_id) then
      perform interno.mover_etapa(v_l.contacto_id, 'perdido', true,
        jsonb_build_object('motivo', coalesce(nullif(trim(p_objecion_principal), ''), 'No compró en la llamada')));
    elsif p_resultado = 'no_califica' and not interno.tiene_venta_vigente(v_l.contacto_id) then
      insert into public.contactos_calificacion (contacto_id, califica, motivo_no_califica, actualizado_por)
      values (v_l.contacto_id, false,
              coalesce(nullif(trim(p_nota), ''), nullif(trim(p_objecion_principal), ''), 'No calificó en la llamada'),
              (select id from public.perfiles where id = auth.uid()))
      on conflict (contacto_id) do update set califica = false,
        motivo_no_califica = excluded.motivo_no_califica, actualizado_el = now(),
        actualizado_por = excluded.actualizado_por;
      perform interno.mover_etapa(v_l.contacto_id, 'no_califica', true, jsonb_build_object('llamada_id', p_llamada_id));
    end if;
  end if;
end $$;
comment on function public.fn_resultado_llamada is 'Carga qué pasó: p_estado asistio, no_show o cancelada. Si asistió, p_resultado venta, seguimiento, no_compra o no_califica, más objeción, link de Fathom y seña. Mueve la etapa del contacto.';

create function public.fn_descalificar_llamada(p_llamada_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_l public.llamadas;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para descalificar llamadas.');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe por qué no califica.'; end if;
  select * into v_l from public.llamadas where id = p_llamada_id for update;
  if not found then raise exception 'La llamada no existe.'; end if;
  if v_l.estado = 'reagendada' then raise exception 'Esta llamada se reagendó: descalifica la nueva.'; end if;
  if exists (select 1 from public.ventas where llamada_id = p_llamada_id and estado <> 'cancelada') then
    raise exception 'Esta llamada tiene una venta registrada.';
  end if;

  if v_l.estado = 'agendada' then
    update public.llamadas set estado = 'cancelada', calificado = false,
      nota_resultado = 'Descalificada: ' || trim(p_motivo), resultado_el = now(),
      resultado_por = (select id from public.perfiles where id = auth.uid())
    where id = p_llamada_id;
  elsif v_l.estado = 'asistio' then
    update public.llamadas set resultado = 'no_califica', calificado = false,
      nota_resultado = coalesce(nota_resultado || ' · ', '') || 'Descalificada: ' || trim(p_motivo),
      resultado_el = now(), resultado_por = (select id from public.perfiles where id = auth.uid())
    where id = p_llamada_id;
  else
    update public.llamadas set calificado = false,
      nota_resultado = coalesce(nota_resultado || ' · ', '') || 'Descalificada: ' || trim(p_motivo)
    where id = p_llamada_id;
  end if;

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
comment on function public.fn_descalificar_llamada is 'Marca que la persona no califica (si la llamada estaba agendada, queda cancelada). Pide motivo.';

-- ---------------------------------------------------------------------
-- Ventas y cobros
-- ---------------------------------------------------------------------
create function public.fn_crear_venta(
  p_contacto_id uuid,
  p_servicio text,
  p_precio_pactado numeric,
  p_cuotas jsonb default null,
  p_fecha_cierre date default null,
  p_llamada_id uuid default null,
  p_closer_id uuid default null,
  p_setter_id uuid default null,
  p_nota text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_fecha date := coalesce(p_fecha_cierre, public.hoy_local());
  v_hoy date := public.hoy_local();
  v_cuotas jsonb;
  v_c jsonb;
  v_suma numeric := 0;
  v_n integer;
  v_pendientes integer := 0;
  v_venta uuid := gen_random_uuid();
  v_l public.llamadas;
  v_closer uuid := p_closer_id;
  v_setter uuid := p_setter_id;
  v_monto numeric;
  v_vence date;
  v_pagado boolean;
  v_pagado_el date;
  v_medio public.medio_pago;
  v_i integer := 0;
  v_ocurrido timestamptz;
begin
  perform interno.exigir(public.puede_cobrar(), 'No tienes permiso para registrar ventas.');
  perform 1 from public.contactos where id = p_contacto_id for update;
  if not found then raise exception 'El contacto no existe.'; end if;
  if coalesce(trim(p_servicio), '') = '' then raise exception 'Escribe qué servicio compró.'; end if;
  perform interno.validar_monto(p_precio_pactado, 'el precio');
  if v_fecha > v_hoy then raise exception 'La fecha de cierre no puede ser futura.'; end if;
  if v_fecha < v_hoy - 365 then raise exception 'La fecha de cierre no puede ser de hace más de un año.'; end if;

  if p_llamada_id is not null then
    select * into v_l from public.llamadas where id = p_llamada_id for update;
    if not found then raise exception 'La llamada no existe.'; end if;
    if v_l.contacto_id <> p_contacto_id then raise exception 'Esa llamada es de otro contacto.'; end if;
    if v_l.estado <> 'asistio' then raise exception 'Primero carga que la persona asistió a la llamada.'; end if;
    if exists (select 1 from public.ventas where llamada_id = p_llamada_id and estado <> 'cancelada') then
      raise exception 'Esa llamada ya tiene una venta registrada.';
    end if;
    v_closer := coalesce(v_closer, v_l.closer_id);
    v_setter := coalesce(v_setter, v_l.setter_id);
  end if;
  v_closer := coalesce(v_closer, interno.dueno_principal());
  v_setter := coalesce(v_setter, (select id from public.perfiles where id = auth.uid()));
  if v_closer is not null and not interno.perfil_activo(v_closer) then raise exception 'El closer elegido no es un usuario activo.'; end if;
  if v_setter is not null and not interno.perfil_activo(v_setter) then raise exception 'El setter elegido no es un usuario activo.'; end if;

  if p_cuotas is null or jsonb_typeof(p_cuotas) = 'null'
     or (jsonb_typeof(p_cuotas) = 'array' and jsonb_array_length(p_cuotas) = 0) then
    v_cuotas := jsonb_build_array(jsonb_build_object('monto', p_precio_pactado, 'vence_el', v_fecha));
  elsif jsonb_typeof(p_cuotas) <> 'array' then
    raise exception 'Las cuotas van como lista: [{"monto": 600, "vence_el": "2026-12-01"}, …].';
  else
    v_cuotas := p_cuotas;
  end if;
  v_n := jsonb_array_length(v_cuotas);
  if v_n > 36 then raise exception 'Como máximo 36 cuotas.'; end if;

  -- Validar cada cuota antes de escribir nada
  for v_c in select value from jsonb_array_elements(v_cuotas) loop
    v_i := v_i + 1;
    if jsonb_typeof(v_c) <> 'object' then raise exception 'La cuota % no tiene el formato correcto.', v_i; end if;
    begin
      v_monto := (v_c ->> 'monto')::numeric;
      v_vence := (v_c ->> 'vence_el')::date;
      v_pagado := coalesce((v_c ->> 'pagado')::boolean, false);
      v_pagado_el := coalesce((v_c ->> 'pagado_el')::date, v_fecha);
      v_medio := coalesce(v_c ->> 'medio', 'transferencia')::public.medio_pago;
    exception when others then
      raise exception 'La cuota % tiene un dato mal escrito (monto, fecha o medio de pago).', v_i;
    end;
    perform interno.validar_monto(v_monto, format('el monto de la cuota %s', v_i));
    if v_vence is null then raise exception 'A la cuota % le falta la fecha de vencimiento.', v_i; end if;
    if v_vence < v_fecha - 60 then raise exception 'La cuota % vence más de 60 días antes del cierre.', v_i; end if;
    if v_vence > v_fecha + 1095 then raise exception 'La cuota % vence en más de 3 años.', v_i; end if;
    if v_pagado then
      if v_pagado_el > v_hoy then raise exception 'La cuota % figura pagada en una fecha futura.', v_i; end if;
      perform interno.exigir_mes_abierto(v_pagado_el);
    end if;
    v_suma := v_suma + v_monto;
  end loop;
  if v_suma <> p_precio_pactado then
    raise exception 'Las cuotas suman % y el precio pactado es %. Tienen que coincidir.',
      interno.plata(v_suma), interno.plata(p_precio_pactado);
  end if;

  insert into public.ventas (id, contacto_id, llamada_id, servicio, precio_pactado, plan_pago, n_cuotas,
                             closer_id, setter_id, fecha_cierre, nota, creado_por)
  values (v_venta, p_contacto_id, p_llamada_id, trim(p_servicio), p_precio_pactado,
          case when v_n = 1 then 'unico' else 'cuotas' end::public.plan_pago, v_n,
          v_closer, v_setter, v_fecha, nullif(trim(p_nota), ''),
          (select id from public.perfiles where id = auth.uid()));

  insert into public.cobros (venta_id, n_cuota, monto, vence_el, estado, pagado_el, medio, referencia,
                             registrado_por, registrado_el)
  select v_venta,
         row_number() over (order by (e.value ->> 'vence_el')::date, e.ord),
         (e.value ->> 'monto')::numeric,
         (e.value ->> 'vence_el')::date,
         case when coalesce((e.value ->> 'pagado')::boolean, false) then 'pagado' else 'pendiente' end::public.estado_cobro,
         case when coalesce((e.value ->> 'pagado')::boolean, false)
              then coalesce((e.value ->> 'pagado_el')::date, v_fecha) end,
         case when coalesce((e.value ->> 'pagado')::boolean, false)
              then coalesce(e.value ->> 'medio', 'transferencia')::public.medio_pago end,
         nullif(trim(e.value ->> 'referencia'), ''),
         case when coalesce((e.value ->> 'pagado')::boolean, false) then (select id from public.perfiles where id = auth.uid()) end,
         case when coalesce((e.value ->> 'pagado')::boolean, false) then now() end
  from jsonb_array_elements(v_cuotas) with ordinality as e(value, ord);

  select count(*) into v_pendientes from public.cobros where venta_id = v_venta and estado = 'pendiente';
  if v_pendientes = 0 then update public.ventas set estado = 'pagada' where id = v_venta; end if;

  if p_llamada_id is not null then
    update public.llamadas set resultado = 'venta' where id = p_llamada_id and resultado is distinct from 'venta';
  end if;

  v_ocurrido := case when v_fecha = v_hoy then now()
                     else (v_fecha::timestamp + interval '12 hours') at time zone public.zona_horaria() end;
  perform interno.mover_etapa(p_contacto_id, 'cliente', true, jsonb_build_object('venta_id', v_venta), v_ocurrido);
  perform interno.evento(p_contacto_id, 'venta', jsonb_build_object(
    'venta_id', v_venta, 'servicio', trim(p_servicio), 'precio_pactado', p_precio_pactado, 'n_cuotas', v_n), v_ocurrido);
  return v_venta;
end $$;
comment on function public.fn_crear_venta is 'Registra una venta con precio libre. p_cuotas: lista [{"monto":600,"vence_el":"2026-12-01","pagado":true,"medio":"transferencia","pagado_el":"2026-11-24","referencia":"op 123"}]; vacía = pago único que vence el día del cierre. La suma debe ser igual al precio. Devuelve el id.';

create function public.fn_registrar_pago(
  p_cobro_id uuid,
  p_medio public.medio_pago default 'transferencia',
  p_pagado_el date default null,
  p_referencia text default null,
  p_nota text default null,
  p_monto numeric default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_co public.cobros;
  v_v public.ventas;
  v_fecha date := coalesce(p_pagado_el, public.hoy_local());
  v_resto uuid;
begin
  perform interno.exigir(public.puede_cobrar(), 'No tienes permiso para registrar pagos.');
  select * into v_co from public.cobros where id = p_cobro_id for update;
  if not found then raise exception 'La cuota no existe.'; end if;
  select * into v_v from public.ventas where id = v_co.venta_id for update;
  if v_co.estado <> 'pendiente' then raise exception 'Esa cuota ya está %.', case v_co.estado when 'pagado' then 'pagada' else 'anulada' end; end if;
  if v_v.estado <> 'activa' then raise exception 'La venta está %; no recibe pagos.', v_v.estado; end if;
  if p_medio is null then raise exception 'Falta el medio de pago.'; end if;
  if v_fecha > public.hoy_local() then raise exception 'La fecha de pago no puede ser futura.'; end if;
  if v_fecha < v_v.fecha_cierre - 60 then raise exception 'La fecha de pago es muy anterior a la venta.'; end if;
  perform interno.exigir_mes_abierto(v_fecha);

  if p_monto is not null and p_monto <> v_co.monto then
    perform interno.validar_monto(p_monto, 'el monto pagado');
    if p_monto > v_co.monto then
      raise exception 'El pago (%) es mayor que la cuota (%). Regístralo cuota por cuota.',
        interno.plata(p_monto), interno.plata(v_co.monto);
    end if;
    insert into public.cobros (venta_id, n_cuota, monto, vence_el, nota)
    values (v_co.venta_id, (select max(n_cuota) + 1 from public.cobros where venta_id = v_co.venta_id),
            v_co.monto - p_monto, v_co.vence_el, format('Saldo de la cuota %s', v_co.n_cuota))
    returning id into v_resto;
    update public.cobros set monto = p_monto where id = p_cobro_id;
  end if;

  update public.cobros set estado = 'pagado', pagado_el = v_fecha, medio = p_medio,
    referencia = coalesce(nullif(trim(p_referencia), ''), referencia),
    nota = coalesce(nullif(trim(p_nota), ''), nota),
    registrado_por = (select id from public.perfiles where id = auth.uid()), registrado_el = now()
  where id = p_cobro_id;

  if not exists (select 1 from public.cobros where venta_id = v_co.venta_id and estado = 'pendiente') then
    update public.ventas set estado = 'pagada' where id = v_co.venta_id;
  end if;

  perform interno.evento(v_v.contacto_id, 'pago', jsonb_build_object(
    'venta_id', v_v.id, 'cobro_id', p_cobro_id, 'monto', coalesce(p_monto, v_co.monto),
    'medio', p_medio, 'pagado_el', v_fecha));
  return jsonb_build_object('cobro_id', p_cobro_id, 'saldo_cobro_id', v_resto);
end $$;
comment on function public.fn_registrar_pago is 'Marca una cuota como pagada (fecha de pago, medio, referencia). Si p_monto es menor, paga esa parte y deja el saldo como cuota nueva. Respeta meses cerrados.';

create function public.fn_anular_pago(p_cobro_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_co public.cobros;
  v_v public.ventas;
  v_pagado numeric;
  v_reemb numeric;
begin
  perform interno.exigir(public.puede_cobrar(), 'No tienes permiso para anular pagos.');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe por qué anulas el pago.'; end if;
  select * into v_co from public.cobros where id = p_cobro_id for update;
  if not found then raise exception 'La cuota no existe.'; end if;
  select * into v_v from public.ventas where id = v_co.venta_id for update;
  if v_co.estado <> 'pagado' then raise exception 'Esa cuota no está pagada.'; end if;
  if v_v.estado not in ('activa', 'pagada') then
    raise exception 'La venta está %; un pago de esta venta no se anula, se reembolsa.', v_v.estado;
  end if;
  perform interno.exigir_mes_abierto(v_co.pagado_el);
  select coalesce(sum(monto), 0) into v_pagado from public.cobros where venta_id = v_v.id and estado = 'pagado';
  select coalesce(sum(monto), 0) into v_reemb from public.reembolsos where venta_id = v_v.id;
  if v_pagado - v_co.monto < v_reemb then
    raise exception 'No se puede: quedaría más plata reembolsada que cobrada en esta venta.';
  end if;

  update public.cobros set estado = 'pendiente', pagado_el = null, medio = null,
    nota = coalesce(nota || ' · ', '') || 'Pago anulado: ' || trim(p_motivo),
    registrado_por = null, registrado_el = null
  where id = p_cobro_id;
  update public.ventas set estado = 'activa' where id = v_v.id and estado = 'pagada';
  perform interno.evento(v_v.contacto_id, 'pago_anulado', jsonb_build_object(
    'venta_id', v_v.id, 'cobro_id', p_cobro_id, 'monto', v_co.monto, 'motivo', trim(p_motivo)));
end $$;
comment on function public.fn_anular_pago is 'Corrige un pago cargado por error: la cuota vuelve a pendiente. Pide motivo y respeta meses cerrados.';

create function public.fn_reprogramar_cuota(p_cobro_id uuid, p_vence_el date, p_motivo text default null)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_co public.cobros;
  v_v public.ventas;
begin
  perform interno.exigir(public.puede_cobrar(), 'No tienes permiso para cambiar vencimientos.');
  select * into v_co from public.cobros where id = p_cobro_id for update;
  if not found then raise exception 'La cuota no existe.'; end if;
  select * into v_v from public.ventas where id = v_co.venta_id;
  if v_co.estado <> 'pendiente' then raise exception 'Solo se reprograma una cuota pendiente.'; end if;
  if v_v.estado <> 'activa' then raise exception 'La venta está %.', v_v.estado; end if;
  if p_vence_el is null then raise exception 'Falta la nueva fecha de vencimiento.'; end if;
  if p_vence_el < v_v.fecha_cierre - 60 or p_vence_el > v_v.fecha_cierre + 1095 then
    raise exception 'La nueva fecha está fuera de rango.';
  end if;
  update public.cobros set vence_el = p_vence_el,
    nota = case when nullif(trim(p_motivo), '') is null then nota
                else coalesce(nota || ' · ', '') || 'Reprogramada: ' || trim(p_motivo) end
  where id = p_cobro_id;
  perform interno.evento(v_v.contacto_id, 'cuota_reprogramada', jsonb_build_object(
    'venta_id', v_v.id, 'cobro_id', p_cobro_id, 'de', v_co.vence_el, 'a', p_vence_el, 'motivo', nullif(trim(p_motivo), '')));
end $$;
comment on function public.fn_reprogramar_cuota is 'Cambia la fecha de vencimiento de una cuota pendiente.';

create function public.fn_registrar_comprobante(
  p_cobro_id uuid,
  p_ruta text,
  p_nombre_archivo text default null,
  p_tipo_mime text default null,
  p_nota text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid; v_contacto uuid;
begin
  perform interno.exigir(public.puede_cobrar(), 'No tienes permiso para subir comprobantes.');
  select v.contacto_id into v_contacto from public.cobros c join public.ventas v on v.id = c.venta_id where c.id = p_cobro_id;
  if not found then raise exception 'La cuota no existe.'; end if;
  if p_ruta is null or p_ruta not like p_cobro_id::text || '/%' then
    raise exception 'El archivo tiene que estar en la carpeta de su cuota.';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'comprobantes' and name = p_ruta) then
    raise exception 'No encuentro el archivo subido. Vuelve a subir la foto.';
  end if;
  insert into public.comprobantes (cobro_id, ruta, nombre_archivo, tipo_mime, nota, subido_por)
  values (p_cobro_id, p_ruta, p_nombre_archivo, p_tipo_mime, nullif(trim(p_nota), ''),
          (select id from public.perfiles where id = auth.uid()))
  returning id into v_id;
  perform interno.evento(v_contacto, 'comprobante', jsonb_build_object('cobro_id', p_cobro_id, 'comprobante_id', v_id));
  return v_id;
end $$;
comment on function public.fn_registrar_comprobante is 'Asocia a una cuota la foto/PDF ya subida al bucket comprobantes (ruta = <id de la cuota>/<archivo>).';

create function public.fn_cancelar_venta(p_venta_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_v public.ventas;
begin
  perform interno.exigir(public.puede_cobrar(), 'No tienes permiso para cancelar ventas.');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe por qué se cancela la venta.'; end if;
  select * into v_v from public.ventas where id = p_venta_id for update;
  if not found then raise exception 'La venta no existe.'; end if;
  if v_v.estado = 'pagada' then
    raise exception 'La venta está pagada completa. Si devolvieron plata, registra un reembolso.';
  end if;
  if v_v.estado <> 'activa' then raise exception 'La venta ya está %.', v_v.estado; end if;

  update public.ventas set estado = 'cancelada', cancelada_el = now(), motivo_cancelacion = trim(p_motivo),
    cancelada_por = (select id from public.perfiles where id = auth.uid())
  where id = p_venta_id;
  update public.cobros set estado = 'anulado',
    nota = coalesce(nota || ' · ', '') || 'Anulada por cancelación de la venta'
  where venta_id = p_venta_id and estado = 'pendiente';
  perform interno.evento(v_v.contacto_id, 'venta_cancelada', jsonb_build_object('venta_id', p_venta_id, 'motivo', trim(p_motivo)));
  perform interno.contacto_sin_venta(v_v.contacto_id, 'Venta cancelada: ' || trim(p_motivo));
end $$;
comment on function public.fn_cancelar_venta is 'Cancela una venta activa: las cuotas pendientes se anulan; lo ya cobrado se queda (si se devuelve, es un reembolso).';

create function public.fn_registrar_reembolso(
  p_venta_id uuid,
  p_monto numeric,
  p_motivo text,
  p_fecha date default null,
  p_medio public.medio_pago default 'transferencia'
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_v public.ventas;
  v_fecha date := coalesce(p_fecha, public.hoy_local());
  v_pagado numeric;
  v_reemb numeric;
  v_id uuid;
begin
  perform interno.exigir(public.puede_cobrar(), 'No tienes permiso para registrar reembolsos.');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe el motivo del reembolso.'; end if;
  select * into v_v from public.ventas where id = p_venta_id for update;
  if not found then raise exception 'La venta no existe.'; end if;
  perform interno.validar_monto(p_monto, 'el monto del reembolso');
  if v_fecha > public.hoy_local() then raise exception 'La fecha del reembolso no puede ser futura.'; end if;
  perform interno.exigir_mes_abierto(v_fecha);
  select coalesce(sum(monto), 0) into v_pagado from public.cobros where venta_id = p_venta_id and estado = 'pagado';
  select coalesce(sum(monto), 0) into v_reemb from public.reembolsos where venta_id = p_venta_id;
  if p_monto > v_pagado - v_reemb then
    raise exception 'Solo se puede devolver hasta % (lo cobrado menos lo ya devuelto).',
      interno.plata(v_pagado - v_reemb);
  end if;

  insert into public.reembolsos (venta_id, monto, fecha, motivo, medio, registrado_por)
  values (p_venta_id, p_monto, v_fecha, trim(p_motivo), coalesce(p_medio, 'transferencia'),
          (select id from public.perfiles where id = auth.uid()))
  returning id into v_id;

  if v_reemb + p_monto = v_pagado then
    update public.ventas set estado = 'reembolsada' where id = p_venta_id;
    update public.cobros set estado = 'anulado',
      nota = coalesce(nota || ' · ', '') || 'Anulada por reembolso total'
    where venta_id = p_venta_id and estado = 'pendiente';
    perform interno.contacto_sin_venta(v_v.contacto_id, 'Reembolso total: ' || trim(p_motivo));
  end if;
  perform interno.evento(v_v.contacto_id, 'reembolso', jsonb_build_object(
    'venta_id', p_venta_id, 'reembolso_id', v_id, 'monto', p_monto, 'motivo', trim(p_motivo)));
  return v_id;
end $$;
comment on function public.fn_registrar_reembolso is 'Registra plata devuelta (hasta lo cobrado). Si se devuelve todo lo cobrado, la venta queda reembolsada y sus cuotas pendientes se anulan.';

-- ---------------------------------------------------------------------
-- Cierre del día
-- ---------------------------------------------------------------------
create function public.fn_guardar_dia(
  p_fecha date,
  p_conversaciones_nuevas integer,
  p_follow_ups integer,
  p_calendarios_enviados integer,
  p_nota text default null,
  p_setter_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_setter uuid := coalesce(p_setter_id, auth.uid());
  v_id uuid;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para guardar el cierre del día.');
  if v_setter <> auth.uid() and not public.es_admin() then
    raise exception 'Solo puedes guardar tu propio cierre del día.';
  end if;
  if not interno.perfil_activo(v_setter) then raise exception 'El setter elegido no es un usuario activo.'; end if;
  if p_fecha is null then raise exception 'Falta la fecha.'; end if;
  if p_fecha > public.hoy_local() then raise exception 'No se guarda un día que todavía no pasa.'; end if;
  if p_fecha < public.hoy_local() - 60 then raise exception 'Solo se corrigen cierres de los últimos 60 días.'; end if;
  if coalesce(p_conversaciones_nuevas, -1) < 0 or coalesce(p_follow_ups, -1) < 0 or coalesce(p_calendarios_enviados, -1) < 0 then
    raise exception 'Los números del día van de 0 para arriba.';
  end if;
  if greatest(p_conversaciones_nuevas, p_follow_ups, p_calendarios_enviados) > 10000 then
    raise exception 'Revisa los números: hay uno mayor que 10.000.';
  end if;

  insert into public.reportes_dia (fecha, setter_id, conversaciones_nuevas, follow_ups, calendarios_enviados, nota, guardado_por)
  values (p_fecha, v_setter, p_conversaciones_nuevas, p_follow_ups, p_calendarios_enviados, nullif(trim(p_nota), ''), auth.uid())
  on conflict (fecha, setter_id) do update set
    conversaciones_nuevas = excluded.conversaciones_nuevas, follow_ups = excluded.follow_ups,
    calendarios_enviados = excluded.calendarios_enviados, nota = excluded.nota,
    guardado_por = excluded.guardado_por, guardado_el = now()
  returning id into v_id;
  return v_id;
end $$;
comment on function public.fn_guardar_dia is 'Guarda (o corrige) el cierre del día del setter: conversaciones nuevas, follow-ups, calendarios enviados y nota.';

-- ---------------------------------------------------------------------
-- Números (solo lectura)
-- ---------------------------------------------------------------------
create function interno.pct_comision(p_beneficiario uuid, p_sobre public.base_comision, p_fecha date,
                                     out pct numeric, out descuenta boolean)
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.pct, r.descuenta_reembolsos from public.reglas_comision r
  where r.beneficiario_id = p_beneficiario and r.sobre = p_sobre and r.vigente_desde <= p_fecha
  order by r.vigente_desde desc limit 1
$$;

create function public.fn_comision(p_desde date default null, p_hasta date default null)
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
    select b.id, b.base, 'cobro' as tipo, c.monto, x.pct, x.descuenta
    from b
    join public.cobros c on c.estado = 'pagado' and c.pagado_el between v_desde and v_hasta
    join public.ventas v on v.id = c.venta_id
      and (b.base = 'todo' or (b.base = 'closer' and v.closer_id = b.id) or (b.base = 'setter' and v.setter_id = b.id))
    cross join lateral interno.pct_comision(b.id, b.base, c.pagado_el) x
    union all
    select b.id, b.base, 'reembolso', r.monto, x.pct, x.descuenta
    from b
    join public.reembolsos r on r.fecha between v_desde and v_hasta
    join public.ventas v on v.id = r.venta_id
      and (b.base = 'todo' or (b.base = 'closer' and v.closer_id = b.id) or (b.base = 'setter' and v.setter_id = b.id))
    cross join lateral interno.pct_comision(b.id, b.base, r.fecha) x
  ),
  suma as (
    select b.id, b.base,
      coalesce(sum(m.monto) filter (where m.tipo = 'cobro'), 0) as cob,
      coalesce(sum(m.monto) filter (where m.tipo = 'reembolso'), 0) as ree,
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
comment on function public.fn_comision is 'Comisión por persona entre dos fechas (por defecto el mes actual): % de lo cobrado (todo, o solo sus ventas como closer o setter) menos el mismo % de lo reembolsado si la regla lo descuenta. Quien no ve la plata solo ve la suya.';

create function public.fn_plata(p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_desde date := coalesce(p_desde, date_trunc('month', public.hoy_local())::date);
  v_hasta date := coalesce(p_hasta, (date_trunc('month', public.hoy_local()) + interval '1 month - 1 day')::date);
  v_hoy date := public.hoy_local();
  r jsonb;
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  perform interno.exigir(public.ve_plata(), 'Tu rol no ve la plata.');
  if v_hasta < v_desde then raise exception 'La fecha final es anterior a la inicial.'; end if;
  select jsonb_build_object(
    'desde', v_desde, 'hasta', v_hasta, 'hoy', v_hoy,
    'cash_cobrado', coalesce((select sum(monto) from public.cobros where estado = 'pagado' and pagado_el between v_desde and v_hasta), 0),
    'n_pagos', (select count(*) from public.cobros where estado = 'pagado' and pagado_el between v_desde and v_hasta),
    'reembolsado', coalesce((select sum(monto) from public.reembolsos where fecha between v_desde and v_hasta), 0),
    'por_cobrar', coalesce((select sum(c.monto) from public.cobros c join public.ventas v on v.id = c.venta_id
                             where c.estado = 'pendiente' and v.estado = 'activa'), 0),
    'vence_en_periodo', coalesce((select sum(c.monto) from public.cobros c join public.ventas v on v.id = c.venta_id
                             where c.estado = 'pendiente' and v.estado = 'activa' and c.vence_el between v_desde and v_hasta), 0),
    'en_mora', coalesce((select sum(c.monto) from public.cobros c join public.ventas v on v.id = c.venta_id
                          where c.estado = 'pendiente' and v.estado = 'activa' and c.vence_el < v_hoy), 0),
    'clientes_en_mora', (select count(distinct v.contacto_id) from public.cobros c join public.ventas v on v.id = c.venta_id
                          where c.estado = 'pendiente' and v.estado = 'activa' and c.vence_el < v_hoy),
    'ventas', (select count(*) from public.ventas where fecha_cierre between v_desde and v_hasta and estado <> 'cancelada'),
    'contratado', coalesce((select sum(precio_pactado) from public.ventas where fecha_cierre between v_desde and v_hasta and estado <> 'cancelada'), 0),
    'ventas_canceladas', (select count(*) from public.ventas where fecha_cierre between v_desde and v_hasta and estado = 'cancelada'),
    'comisiones', coalesce((select jsonb_agg(to_jsonb(x)) from public.fn_comision(v_desde, v_hasta) x), '[]'::jsonb)
  ) into r;
  r := r || jsonb_build_object(
    'cash_neto', (r ->> 'cash_cobrado')::numeric - (r ->> 'reembolsado')::numeric,
    'ticket_medio', case when (r ->> 'ventas')::int > 0
                         then round((r ->> 'contratado')::numeric / (r ->> 'ventas')::int, interno.decimales()) end);
  return r;
end $$;
comment on function public.fn_plata is 'La plata entre dos fechas (por defecto el mes actual): cash cobrado, reembolsado, cash neto, por cobrar (a hoy), en mora, ventas, contratado, ticket medio y comisiones.';

create function public.fn_embudo(p_desde date default null, p_hasta date default null)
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
comment on function public.fn_embudo is 'El embudo entre dos fechas: conversaciones, follow-ups y calendarios del cierre del día; agendas, asistencias, no-show, canceladas, cierres, show-rate y cierre sobre asistencias. Un valor vacío es SIN DATO, no cero.';

create function public.fn_vence_hoy()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_hoy date := public.hoy_local();
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  return jsonb_build_object(
    'hoy', v_hoy,
    'cuotas_hoy', case when public.ve_plata() then coalesce((select jsonb_agg(to_jsonb(c) order by c.contacto_nombre) from public.v_cobros c
                             where c.estado = 'pendiente' and c.venta_estado = 'activa' and c.vence_el = v_hoy), '[]'::jsonb) end,
    'cuotas_en_mora', case when public.ve_plata() then coalesce((select jsonb_agg(to_jsonb(c) order by c.vence_el) from public.v_cobros c
                             where c.estado = 'pendiente' and c.venta_estado = 'activa' and c.vence_el < v_hoy), '[]'::jsonb) end,
    'llamadas_hoy', coalesce((select jsonb_agg(to_jsonb(l) order by l.inicio) from public.v_llamadas l
                             where l.dia_local = v_hoy and l.estado <> 'reagendada'), '[]'::jsonb),
    'llamadas_sin_resultado', coalesce((select jsonb_agg(to_jsonb(l) order by l.inicio) from public.v_llamadas l
                             where l.estado = 'agendada' and l.inicio < now() and l.dia_local < v_hoy), '[]'::jsonb),
    'ventas_sin_registrar', coalesce((select jsonb_agg(to_jsonb(l) order by l.inicio) from public.v_llamadas l
                             where l.resultado = 'venta' and not l.tiene_venta), '[]'::jsonb),
    'seguimientos', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'contacto_id', s.contacto_id,
                             'contacto_nombre', c.nombre, 'telefono', c.telefono, 'para_el', s.para_el, 'nota', s.nota) order by s.para_el)
                             from public.seguimientos s join public.contactos c on c.id = s.contacto_id
                             where not s.hecho and s.para_el <= v_hoy), '[]'::jsonb)
  );
end $$;
comment on function public.fn_vence_hoy is 'Lo de hoy (las cuotas vienen vacías para quien no ve la plata): cuotas que vencen hoy, cuotas en mora, llamadas de hoy, llamadas pasadas sin resultado, llamadas con venta sin registrar y seguimientos pendientes.';

-- ---------------------------------------------------------------------
-- Ajustes: usuarios, comisión, meses, marca
-- ---------------------------------------------------------------------
-- Solo un dueño puede nombrar, cambiar o desactivar a un dueño (salvo que todavía no haya ninguno).
create function interno.exigir_dueno_para_dueno() returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is not null and public.mi_rol() is distinct from 'dueno'
     and exists (select 1 from public.perfiles where rol = 'dueno' and activo) then
    raise exception 'Solo un dueño puede nombrar o cambiar a otro dueño.' using errcode = '42501';
  end if;
end $$;

create function interno.crear_perfil(p_id uuid, p_email text, p_nombre text, p_rol public.rol_usuario)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if coalesce(trim(p_nombre), '') = '' then raise exception 'Falta el nombre.'; end if;
  if not exists (select 1 from public.permisos_rol where rol = p_rol) then raise exception 'Ese rol no se usa en este CRM.'; end if;
  if p_rol = 'dueno' then perform interno.exigir_dueno_para_dueno(); end if;
  insert into public.perfiles (id, email, nombre, rol)
  values (p_id, interno.normalizar_email(p_email), trim(p_nombre), p_rol)
  on conflict (id) do update set nombre = excluded.nombre, rol = excluded.rol, activo = true;
end $$;

create function interno.exigir_queda_dueno(p_perfil uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.perfiles where rol = 'dueno' and activo and id <> p_perfil) then
    raise exception 'Tiene que quedar al menos un dueño activo.';
  end if;
end $$;

create function public.fn_cambiar_rol(p_perfil_id uuid, p_rol public.rol_usuario)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_p public.perfiles;
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador cambia roles.');
  if p_perfil_id = auth.uid() then raise exception 'No puedes cambiar tu propio rol; pídeselo a otro administrador.'; end if;
  if not exists (select 1 from public.permisos_rol where rol = p_rol) then raise exception 'Ese rol no se usa en este CRM.'; end if;
  select * into v_p from public.perfiles where id = p_perfil_id for update;
  if not found then raise exception 'El usuario no existe.'; end if;
  if v_p.rol = 'dueno' or p_rol = 'dueno' then perform interno.exigir_dueno_para_dueno(); end if;
  if v_p.rol = 'dueno' and p_rol <> 'dueno' then perform interno.exigir_queda_dueno(p_perfil_id); end if;
  update public.perfiles set rol = p_rol where id = p_perfil_id;
end $$;
comment on function public.fn_cambiar_rol is 'Cambia el rol de otra persona (los roles que usa este CRM están en permisos_rol).';

create function public.fn_activar_usuario(p_perfil_id uuid, p_activo boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_p public.perfiles;
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador activa o desactiva usuarios.');
  if p_perfil_id = auth.uid() then raise exception 'No puedes desactivarte a ti mismo.'; end if;
  select * into v_p from public.perfiles where id = p_perfil_id for update;
  if not found then raise exception 'El usuario no existe.'; end if;
  if v_p.rol = 'dueno' then perform interno.exigir_dueno_para_dueno(); end if;
  if not p_activo and v_p.rol = 'dueno' then perform interno.exigir_queda_dueno(p_perfil_id); end if;
  update public.perfiles set activo = p_activo where id = p_perfil_id;
  if not p_activo then
    update public.claves_conector set revocada_el = now(), revocada_por = auth.uid()
    where perfil_id = p_perfil_id and revocada_el is null;
  end if;
end $$;
comment on function public.fn_activar_usuario is 'Desactiva (pierde todo acceso y sus claves del conector) o reactiva a una persona.';

create function public.fn_guardar_regla_comision(
  p_beneficiario_id uuid,
  p_pct numeric,
  p_descuenta_reembolsos boolean default true,
  p_vigente_desde date default null,
  p_nota text default null,
  p_sobre public.base_comision default 'todo'
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_desde date := coalesce(p_vigente_desde, date_trunc('month', public.hoy_local())::date);
  v_id uuid;
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador cambia la comisión.');
  if not exists (select 1 from public.perfiles where id = p_beneficiario_id) then raise exception 'El usuario no existe.'; end if;
  if p_pct is null or p_pct < 0 or p_pct > 100 or p_pct <> round(p_pct, 2) then
    raise exception 'El porcentaje va de 0 a 100, con hasta 2 decimales.';
  end if;
  if exists (select 1 from public.meses_cerrados where mes >= interno.mes_de(v_desde)) then
    raise exception 'Hay meses cerrados desde esa fecha. La nueva regla tiene que empezar después del último mes cerrado.';
  end if;
  insert into public.reglas_comision (beneficiario_id, sobre, pct, descuenta_reembolsos, vigente_desde, nota, creado_por)
  values (p_beneficiario_id, coalesce(p_sobre, 'todo'), p_pct, coalesce(p_descuenta_reembolsos, true), v_desde, nullif(trim(p_nota), ''), auth.uid())
  on conflict (beneficiario_id, sobre, vigente_desde) do update set
    pct = excluded.pct, descuenta_reembolsos = excluded.descuenta_reembolsos, nota = excluded.nota,
    creado_por = excluded.creado_por, creado_el = now()
  returning id into v_id;
  return v_id;
end $$;
comment on function public.fn_guardar_regla_comision is 'Fija el % de comisión de una persona desde una fecha: sobre todo lo cobrado, o solo sobre sus ventas como closer o setter (p_sobre), y si descuenta reembolsos.';

create function public.fn_cerrar_mes(p_mes date, p_nota text default null)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_mes date := interno.mes_de(p_mes);
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador cierra meses.');
  if v_mes is null then raise exception 'Falta el mes.'; end if;
  if v_mes >= interno.mes_de(public.hoy_local()) then raise exception 'Solo se cierra un mes que ya terminó.'; end if;
  if exists (select 1 from public.meses_cerrados where mes = v_mes) then raise exception 'Ese mes ya está cerrado.'; end if;
  insert into public.meses_cerrados (mes, nota, cerrado_por) values (v_mes, nullif(trim(p_nota), ''), auth.uid());
end $$;
comment on function public.fn_cerrar_mes is 'Cierra la caja de un mes terminado (ya no se cambian pagos ni reembolsos con fecha en ese mes).';

create function public.fn_reabrir_mes(p_mes date, p_motivo text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_mes date := interno.mes_de(p_mes);
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador reabre meses.');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe por qué reabres el mes.'; end if;
  delete from public.meses_cerrados where mes = v_mes;
  if not found then raise exception 'Ese mes no está cerrado.'; end if;
  insert into public.auditoria (tabla, registro_id, accion, despues, autor_id, via)
  values ('meses_cerrados', v_mes::text, 'reabrir', jsonb_build_object('motivo', trim(p_motivo)), auth.uid(), interno.via());
end $$;
comment on function public.fn_reabrir_mes is 'Reabre un mes cerrado (queda en la auditoría con el motivo).';

create function public.fn_guardar_ajustes(p_nombre_marca text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador cambia los ajustes.');
  if coalesce(trim(p_nombre_marca), '') = '' then raise exception 'Falta el nombre de la marca.'; end if;
  update public.ajustes set nombre_marca = trim(p_nombre_marca), actualizado_el = now() where id = 1;
end $$;
comment on function public.fn_guardar_ajustes is 'Cambia el nombre de la marca que se ve en el CRM.';

-- ---------------------------------------------------------------------
-- Claves del conector de Claude Code
-- ---------------------------------------------------------------------
create function interno.hash_clave(p_clave text) returns text
language sql immutable set search_path = public, pg_temp
as $$ select encode(sha256(convert_to(p_clave, 'UTF8')), 'hex') $$;

create function public.fn_crear_clave(p_nombre text default 'Claude Code', p_dias integer default 90)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_clave text := interno.prefijo_clave() || '_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_id uuid;
  v_vence timestamptz;
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  if coalesce(p_dias, 0) < 1 or p_dias > 365 then raise exception 'La clave dura entre 1 y 365 días.'; end if;
  if (select count(*) from public.claves_conector
      where perfil_id = auth.uid() and revocada_el is null and vence_el > now()) >= 10 then
    raise exception 'Ya tienes 10 claves activas. Revoca alguna antes de crear otra.';
  end if;
  v_vence := now() + make_interval(days => p_dias);
  insert into public.claves_conector (perfil_id, nombre, prefijo, vence_el)
  values (auth.uid(), coalesce(nullif(trim(p_nombre), ''), 'Claude Code'), left(v_clave, length(interno.prefijo_clave()) + 8), v_vence)
  returning id into v_id;
  insert into interno.claves_hash (clave_id, hash) values (v_id, interno.hash_clave(v_clave));
  return jsonb_build_object('id', v_id, 'clave', v_clave, 'prefijo', left(v_clave, length(interno.prefijo_clave()) + 8), 'vence_el', v_vence);
end $$;
comment on function public.fn_crear_clave is 'Crea una clave personal para el conector de Claude Code. La clave completa se devuelve UNA sola vez.';

create function public.fn_revocar_clave(p_clave_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_k public.claves_conector;
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  select * into v_k from public.claves_conector where id = p_clave_id for update;
  if not found then raise exception 'La clave no existe.'; end if;
  if v_k.perfil_id <> auth.uid() and not public.es_admin() then raise exception 'Solo puedes revocar tus propias claves.'; end if;
  if v_k.revocada_el is not null then return; end if;
  update public.claves_conector set revocada_el = now(), revocada_por = auth.uid() where id = p_clave_id;
end $$;
comment on function public.fn_revocar_clave is 'Revoca una clave del conector (deja de funcionar al instante).';

-- Lo usa SOLO el servidor del conector (no está expuesta a la web).
create function interno.conector_usuario(p_clave text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid; v_perfil uuid; v_uso timestamptz;
begin
  select k.id, k.perfil_id, k.ultimo_uso_el into v_id, v_perfil, v_uso
  from interno.claves_hash h
  join public.claves_conector k on k.id = h.clave_id
  join public.perfiles p on p.id = k.perfil_id and p.activo
  where h.hash = interno.hash_clave(p_clave) and k.revocada_el is null and k.vence_el > now();
  if v_id is null then return null; end if;
  if v_uso is null or v_uso < now() - interval '1 minute' then
    update public.claves_conector set ultimo_uso_el = now() where id = v_id;
  end if;
  return v_perfil;
end $$;
