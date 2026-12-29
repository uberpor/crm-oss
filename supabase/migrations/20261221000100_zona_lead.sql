-- =====================================================================
-- Zona horaria en la que agendó el lead
-- Calendly y Cal.com mandan la zona que eligió la persona al reservar. Se guarda en su llamada para saber qué hora
-- es para ella. Si no llega o no es válida queda vacía (SIN DATO): no se adivina por el teléfono.
-- =====================================================================

alter table public.llamadas add column zona_lead text;
comment on column public.llamadas.zona_lead is
  'Zona horaria (IANA, por ejemplo Europe/Madrid) que tenía la persona al reservar. Vacía = SIN DATO.';

create function interno.zona_valida(p text) returns text
language sql stable set search_path = public, pg_temp
as $$ select name from pg_catalog.pg_timezone_names where name = trim(p) limit 1 $$;

-- Reagendar a mano crea una llamada nueva: conserva la zona de la anterior.
create function interno.heredar_zona_lead() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.zona_lead is null and new.reagendada_de is not null then
    select zona_lead into new.zona_lead from public.llamadas where id = new.reagendada_de;
  end if;
  return new;
end $$;
create trigger heredar_zona_lead before insert on public.llamadas
  for each row execute function interno.heredar_zona_lead();

-- Igual que antes, más la zona de la reserva.
create or replace function interno.calendly_evento(p_evento text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id bigint;
  v_res text;
  v_uri text := p_payload ->> 'uri';
  v_zona text;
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
    if p_evento = 'invitee.created' then
      v_zona := interno.zona_valida(p_payload ->> 'timezone');
      if v_zona is not null then
        update public.llamadas set zona_lead = v_zona where calendly_invitado_uri = v_uri and zona_lead is distinct from v_zona;
      end if;
    end if;
    update public.calendly_eventos set resultado = v_res where id = v_id;
    return jsonb_build_object('ok', true, 'resultado', v_res);
  exception when others then
    update public.calendly_eventos set error = sqlerrm where id = v_id;
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
end $$;

-- Las reservas que ya entraron: el aviso original quedó guardado con su zona.
update public.llamadas l set zona_lead = interno.zona_valida(e.payload ->> 'timezone')
from public.calendly_eventos e
where e.evento = 'invitee.created' and e.invitado_uri = l.calendly_invitado_uri
  and interno.zona_valida(e.payload ->> 'timezone') is not null;

-- l.* quedó fijo al crear la vista: hay que rehacerla para que muestre la columna nueva.
drop view public.v_llamadas;
create view public.v_llamadas with (security_invoker = true) as
select
  l.*,
  c.nombre as contacto_nombre, c.instagram, c.telefono, c.email, c.etapa as contacto_etapa,
  pc.nombre as closer_nombre, ps.nombre as setter_nombre,
  (l.inicio at time zone public.zona_horaria())::date as dia_local,
  public.llamada_tiene_venta(l.id) as tiene_venta
from public.llamadas l
join public.contactos c on c.id = l.contacto_id
left join public.perfiles pc on pc.id = l.closer_id
left join public.perfiles ps on ps.id = l.setter_id;
comment on view public.v_llamadas is 'Llamadas con el nombre del contacto, closer y setter, y su día en la zona horaria del negocio.';
revoke all on public.v_llamadas from public, anon, authenticated;
grant select on public.v_llamadas to authenticated;

revoke all on all functions in schema interno from public, anon, authenticated;
