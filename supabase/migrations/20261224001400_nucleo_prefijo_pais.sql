-- =====================================================================
-- El prefijo del país, cuando el lead reservó sin ponerlo (Nicolás, 25/12/2026)
-- Sin prefijo, el enlace de WhatsApp no abre a la persona. Se completa con el país de la zona horaria en la que agendó.
-- Solo si el número tiene la forma de un celular de ese país; si no, queda como lo escribió. Un número con + no se toca.
-- =====================================================================

create function interno.completar_telefono(p_telefono text, p_zona text) returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  v_normal text := interno.normalizar_telefono(p_telefono);
  v text := regexp_replace(coalesce(p_telefono, ''), '[^0-9+]', '', 'g');
  r record;
  m text[];
begin
  -- El país de la reserva manda sobre el del negocio: un 9 1234 5678 desde Chile no es de Perú
  if v = '' or v ~ '^(\+|00)' or p_zona is null then return v_normal; end if;
  for r in
    -- celular: cómo se escribe dentro del país (lo que va entre paréntesis es lo que se marca); prefijo: lo que va delante en WhatsApp
    select * from (values
      ('^America/(Argentina/.+|Buenos_Aires|Catamarca|Cordoba|Jujuy|Mendoza|Rosario)$', '54', '549', '^0?9?((?:11|[23][0-9])[0-9]{8})$'),
      ('^(America/(Santiago|Punta_Arenas|Coyhaique)|Pacific/Easter|Chile/.+)$', '56', '56', '^0?(9[0-9]{8})$'),
      ('^America/Montevideo$', '598', '598', '^0?(9[0-9]{7})$'),
      ('^America/Asuncion$', '595', '595', '^0?(9[0-9]{8})$'),
      ('^America/La_Paz$', '591', '591', '^([67][0-9]{7})$'),
      ('^America/Lima$', '51', '51', '^(9[0-9]{8})$'),
      ('^(America/Guayaquil|Pacific/Galapagos)$', '593', '593', '^0?(9[0-9]{8})$'),
      ('^America/Bogota$', '57', '57', '^(3[0-9]{9})$'),
      ('^America/Caracas$', '58', '58', '^0?(4[12][0-9]{8})$'),
      ('^(America/(Mexico_City|Monterrey|Merida|Cancun|Chihuahua|Ciudad_Juarez|Ojinaga|Matamoros|Hermosillo|Mazatlan|Bahia_Banderas|Tijuana|Ensenada|Santa_Isabel)|Mexico/.+)$',
       '52', '52', '^([2-9][0-9]{9})$'),
      ('^(Europe/Madrid|Atlantic/Canary|Africa/Ceuta)$', '34', '34', '^([67][0-9]{8})$'),
      ('^America/Costa_Rica$', '506', '506', '^([5-8][0-9]{7})$'),
      ('^America/Panama$', '507', '507', '^(6[0-9]{7})$'),
      ('^America/Guatemala$', '502', '502', '^([3-5][0-9]{7})$'),
      ('^America/El_Salvador$', '503', '503', '^([67][0-9]{7})$'),
      ('^America/Tegucigalpa$', '504', '504', '^([389][0-9]{7})$'),
      ('^America/Managua$', '505', '505', '^([578][0-9]{7})$'),
      ('^America/Santo_Domingo$', '1', '1', '^(8[024]9[0-9]{7})$'),
      ('^America/Puerto_Rico$', '1', '1', '^((?:787|939)[0-9]{7})$'),
      ('^(America/(New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Indiana/.+|Kentucky/.+|North_Dakota/.+)|Pacific/Honolulu|US/.+)$',
       '1', '1', '^([2-9][0-9]{2}[2-9][0-9]{6})$')
    ) x(zona, codigo, prefijo, celular)
  loop
    if p_zona ~ r.zona then
      m := coalesce(regexp_match(v, r.celular),
                    -- con el código del país, pero sin el +
                    case when v like r.codigo || '%' then regexp_match(substr(v, length(r.codigo) + 1), r.celular) end);
      return case when m is null then v_normal else '+' || r.prefijo || m[1] end;
    end if;
  end loop;
  return v_normal;
end $$;
comment on function interno.completar_telefono(text, text) is
  'Le pone el prefijo a un celular escrito sin él, según el país de la zona horaria. Si no calza con ese país, lo deja igual.';

-- Igual que antes, más el teléfono ya completo: así el prefijo del negocio no se adelanta al del país de la reserva.
create or replace function interno.calendly_limpio(p jsonb) returns jsonb
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  r jsonb;
  v_tel text;
begin
  if jsonb_typeof(p) is distinct from 'object' then return '{}'::jsonb; end if;
  r := p || jsonb_build_object('questions_and_answers', coalesce((
    select jsonb_agg(jsonb_build_object('question', left(q ->> 'question', 500), 'answer', left(q ->> 'answer', 5000), 'position', n - 1) order by n)
    from (select q, row_number() over (order by case when q ->> 'position' ~ '^\d{1,4}$' then (q ->> 'position')::int end nulls last, i) as n
          from jsonb_array_elements(case when jsonb_typeof(p -> 'questions_and_answers') = 'array' then p -> 'questions_and_answers' else '[]'::jsonb end)
               with ordinality as x (q, i)
          where jsonb_typeof(q) = 'object') t
    where n <= 60), '[]'::jsonb));
  v_tel := interno.completar_telefono(coalesce(nullif(r ->> 'text_reminder_number', ''),
             interno.calendly_respuesta(r, 'whats|tel[eé]fono|celular|n[uú]mero')), r ->> 'timezone');
  return case when v_tel like '+%' then r || jsonb_build_object('text_reminder_number', v_tel) else r end;
end $$;

create function interno.completar_telefono_lead() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update public.contactos c set telefono = interno.completar_telefono(c.telefono, new.zona_lead)
   where c.id = new.contacto_id and c.telefono !~ '^\+'
     and interno.completar_telefono(c.telefono, new.zona_lead) is distinct from c.telefono;
  return null;
end $$;
-- Y si la persona ya estaba en el CRM sin prefijo, se le completa al agendar.
create trigger completar_telefono after insert or update of zona_lead on public.llamadas
  for each row when (new.zona_lead is not null) execute function interno.completar_telefono_lead();

-- Los que ya entraron sin prefijo: vale la zona de su última reserva.
update public.contactos c set telefono = interno.completar_telefono(c.telefono, z.zona_lead)
from (select distinct on (contacto_id) contacto_id, zona_lead from public.llamadas where zona_lead is not null
      order by contacto_id, agendada_el desc, inicio desc) z
where z.contacto_id = c.id and c.telefono !~ '^\+'
  and interno.completar_telefono(c.telefono, z.zona_lead) is distinct from c.telefono;

revoke all on all functions in schema interno from public, anon, authenticated;
