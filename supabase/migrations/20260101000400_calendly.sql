-- =====================================================================
-- 4/5 · Calendly (aviso automático de reservas)
-- La llama SOLO la función web "calendly" después de verificar la firma.
-- Cada aviso queda en calendly_eventos; si uno falla, el error queda
-- escrito y los demás siguen.
-- =====================================================================

create function interno.calendly_respuesta(p_payload jsonb, p_patron text) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select nullif(trim(q ->> 'answer'), '')
  from jsonb_array_elements(coalesce(p_payload -> 'questions_and_answers', '[]'::jsonb)) q
  where lower(q ->> 'question') ~ p_patron
  order by (q ->> 'position')::int nulls last
  limit 1
$$;

create function interno.calendly_procesar(p_evento text, p jsonb) returns text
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
  v_contacto uuid;
  v_l public.llamadas;
  v_nueva uuid;
  v_dur integer;
begin
  if v_ig is not null and v_ig !~ '^[a-z0-9._]{1,30}$' then v_ig := null; end if;
  if v_tel is not null and v_tel !~ '^\+?[0-9]{6,15}$' then v_tel := null; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;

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
        v_nueva := interno.reagendar(v_l.id, v_inicio, 'Reprogramada en Calendly', v_evento_uri, v_invitado,
                                     (p ->> 'created_at')::timestamptz);
        return 'reagendada: ' || v_nueva;
      end if;
    end if;

    select id into v_contacto from public.contactos
     where (v_email is not null and email = v_email) or (v_ig is not null and instagram = v_ig)
     order by (email = v_email) desc nulls last limit 1;
    if v_contacto is null then
      insert into public.contactos (nombre, instagram, telefono, email, fuente, notas)
      values (v_nombre, v_ig, v_tel, v_email, 'calendly', 'Creado por una reserva de Calendly')
      returning id into v_contacto;
    else
      update public.contactos set
        telefono = coalesce(telefono, v_tel), instagram = coalesce(instagram, v_ig), email = coalesce(email, v_email)
      where id = v_contacto;
    end if;

    v_nueva := interno.agendar(v_contacto, v_inicio,
      nullif(concat_ws(' · ', p #>> '{scheduled_event,name}',
        (select string_agg((q ->> 'question') || ': ' || (q ->> 'answer'), ' · ')
           from jsonb_array_elements(coalesce(p -> 'questions_and_answers', '[]'::jsonb)) q)), ''),
      v_dur, null, null, least(coalesce((p ->> 'created_at')::timestamptz, now()), v_inicio, now()),
      'calendly', v_evento_uri, v_invitado, null);
    return 'agendada: ' || v_nueva;

  elsif p_evento = 'invitee.canceled' then
    if coalesce((p ->> 'rescheduled')::boolean, false) then
      return 'ignorado: es una reprogramación (llega como reserva nueva)';
    end if;
    select * into v_l from public.llamadas where calendly_invitado_uri = v_invitado for update;
    if not found then return 'ignorado: no encontré esa reserva'; end if;
    if v_l.estado <> 'agendada' then return 'ignorado: la llamada ya estaba ' || v_l.estado; end if;
    update public.llamadas set estado = 'cancelada', resultado_el = now(),
      nota_resultado = coalesce('Cancelada en Calendly: ' || nullif(trim(p #>> '{cancellation,reason}'), ''), 'Cancelada en Calendly')
    where id = v_l.id;
    perform interno.evento(v_l.contacto_id, 'llamada_resultado', jsonb_build_object(
      'llamada_id', v_l.id, 'estado', 'cancelada', 'origen', 'calendly'));
    return 'cancelada: ' || v_l.id;
  end if;
  return 'ignorado: evento ' || coalesce(p_evento, '?');
end $$;

create function interno.calendly_evento(p_evento text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id bigint;
  v_res text;
  v_uri text := p_payload ->> 'uri';
begin
  perform set_config('app.via', 'webhook', true);
  insert into public.calendly_eventos (evento, invitado_uri, payload)
  values (coalesce(p_evento, '?'), v_uri, p_payload)
  on conflict (evento, invitado_uri) do nothing
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', true, 'resultado', 'repetido: ya se procesó');
  end if;
  begin
    v_res := interno.calendly_procesar(p_evento, p_payload);
    update public.calendly_eventos set resultado = v_res where id = v_id;
    return jsonb_build_object('ok', true, 'resultado', v_res);
  exception when others then
    update public.calendly_eventos set error = sqlerrm where id = v_id;
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
end $$;

revoke all on all functions in schema interno from public, anon, authenticated;
