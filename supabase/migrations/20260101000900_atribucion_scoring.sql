-- =====================================================================
-- 9 · Atribución (UTM) y scoring automático de la aplicación (pedido por Nicolás el 15/12/2026,
--     tomado del CRM de un negocio con ads y webinars)
-- · Cada contacto guarda de dónde vino: origen (pagado u orgánico) y sus 5 UTM. Es el primer toque: una reserva
--   nueva no pisa la atribución que ya tenía. Sin UTM, el origen queda vacío (SIN DATO), nunca «orgánico».
-- · Las respuestas de la aplicación (las preguntas de Calendly, o pegadas a mano) se guardan en «aplicaciones» y se
--   puntúan en dos capas que no se suman: calificación (quién es) e intención (qué tan listo está), cada una de 0 a 10.
--   El nivel (A, B, C o frío) sale del promedio; las «puertas» lo bajan y las «banderas» avisan.
-- · Las reglas viven en reglas_leads (nacen de cliente.json). Las cambia un administrador con fn_guardar_reglas_leads,
--   que las revisa y recalcula todo. Si el cálculo falla, la reserva igual se guarda y el error queda anotado.
-- =====================================================================

-- 1) Atribución en el contacto
alter table public.contactos
  add column origen       text check (origen in ('pagado', 'organico')),
  add column utm_source   text check (length(utm_source) <= 300),
  add column utm_medium   text check (length(utm_medium) <= 300),
  add column utm_campaign text check (length(utm_campaign) <= 300),
  add column utm_content  text check (length(utm_content) <= 300),
  add column utm_term     text check (length(utm_term) <= 300);
comment on column public.contactos.origen is 'pagado (vino de un anuncio) u organico. Vacío = SIN DATO (llegó sin UTM). Lo llena Calendly con los UTM; se puede corregir a mano.';
comment on column public.contactos.utm_campaign is 'Campaña (utm_campaign) del primer toque.';
comment on column public.contactos.utm_content is 'Anuncio o pieza (utm_content) del primer toque.';
grant insert (origen, utm_source, utm_medium, utm_campaign, utm_content, utm_term),
      update (origen, utm_source, utm_medium, utm_campaign, utm_content, utm_term) on public.contactos to authenticated;

-- 2) Reglas (una sola fila)
create table public.reglas_leads (
  id              smallint primary key default 1 check (id = 1),
  scoring         jsonb not null default '{}'::jsonb check (jsonb_typeof(scoring) = 'object'),
  patron_pagado   text not null check (length(patron_pagado) between 1 and 300),
  actualizado_por uuid references public.perfiles (id),
  actualizado_el  timestamptz not null default now()
);
comment on table public.reglas_leads is 'Reglas del scoring de la aplicación (niveles, preguntas con sus puntos, puertas y banderas) y qué UTM cuentan como pauta pagada. Se cambian con fn_guardar_reglas_leads.';
do $$
declare
  v_scoring jsonb := '{}'::jsonb;
  v_patron text := '(^|[^a-z])(paid|cpc|ppc|ads?|pauta|anuncios?)([^a-z]|$)';
begin
  -- Un CRM anterior a esta versión no tiene estas funciones en su migración del cliente: nace sin scoring.
  if to_regprocedure('interno.scoring_inicial()') is not null then execute 'select interno.scoring_inicial()' into v_scoring; end if;
  if to_regprocedure('interno.patron_pagado_inicial()') is not null then execute 'select interno.patron_pagado_inicial()' into v_patron; end if;
  insert into public.reglas_leads (id, scoring, patron_pagado) values (1, coalesce(v_scoring, '{}'::jsonb), v_patron);
end $$;

-- 3) La aplicación de cada contacto (la última que mandó)
create table public.aplicaciones (
  contacto_id  uuid primary key references public.contactos (id) on delete cascade,
  respuestas   jsonb not null check (jsonb_typeof(respuestas) = 'array'),
  via          text not null default 'manual' check (via in ('calendly', 'manual', 'conector')),
  recibida_el  timestamptz not null default now(),
  calificacion numeric(3, 1) check (calificacion between 0 and 10),
  intencion    numeric(3, 1) check (intencion between 0 and 10),
  promedio     numeric(3, 1) check (promedio between 0 and 10),
  nivel        text check (nivel in ('A', 'B', 'C', 'frio')),
  resultado    jsonb not null default '{}'::jsonb,
  calculado_el timestamptz not null default now()
);
create index aplicaciones_nivel on public.aplicaciones (nivel);
comment on table public.aplicaciones is 'Respuestas de la aplicación de cada contacto ([{pregunta, respuesta}]) y su scoring: calificación e intención (0 a 10, vacías = SIN DATO), promedio y nivel A/B/C/frio. resultado trae detalle (puntos por pregunta), puertas, banderas o error.';
comment on column public.aplicaciones.nivel is 'A, B, C o frio. Vacío = SIN DATO (ninguna respuesta puntuó).';

alter table public.aplicaciones enable row level security;
alter table public.reglas_leads enable row level security;
create policy miembros_leen on public.aplicaciones for select to authenticated using ((select public.es_miembro()));
create policy miembros_leen on public.reglas_leads for select to authenticated using ((select public.es_miembro()));
revoke all on public.aplicaciones, public.reglas_leads from anon, authenticated;
grant select on public.aplicaciones, public.reglas_leads to authenticated;

create trigger auditar after insert or update or delete on public.reglas_leads
  for each row execute function interno.auditar();

-- La línea de tiempo muestra la aplicación también a quien no ve la plata (copia la política de …600 y suma «aplicacion»)
drop policy miembros_leen on public.eventos_contacto;
create policy miembros_leen on public.eventos_contacto for select to authenticated
  using ((select public.es_miembro()) and ((select public.ve_plata()) or tipo in
    ('creado', 'calificacion', 'llamada_agendada', 'llamada_reagendada', 'llamada_resultado', 'llamada_descalificada', 'etapa',
     'fup_iniciado', 'fup_enviado', 'fup_cerrado', 'aplicacion')));

-- 4) Ayudas del cálculo
create function interno.normalizar_texto(p text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select lower(regexp_replace(trim(translate(coalesce(p, ''),
    'ÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑáàäâéèëêíìïîóòöôúùüûñ', 'AAAAEEEEIIIIOOOOUUUUNaaaaeeeeiiiioooouuuun')), '\s+', ' ', 'g'))
$$;
comment on function interno.normalizar_texto(text) is 'Texto en minúsculas, sin tildes ni espacios de más: así se comparan los patrones del scoring.';

create function interno.monto_mayor(p text) returns numeric
language sql immutable set search_path = ''
as $$
  select max(
    case when m[1] ~ '[.,\s][0-9]{3}$' and m[1] !~ '^[0-9]+[.,][0-9]{1,2}$'
         then regexp_replace(m[1], '[.,\s]', '', 'g')::numeric
         else replace(m[1], ',', '.')::numeric end
    * case when coalesce(m[2], '') <> '' then 1000 else 1 end)
  from regexp_matches(lower(coalesce(p, '')), '([0-9]{1,3}(?:[.,\s][0-9]{3})+|[0-9]+(?:[.,][0-9]+)?)\s*(k|mil)?', 'g') as m
$$;
comment on function interno.monto_mayor(text) is 'El monto más alto escrito en una respuesta: «1.500», «1,500», «2k», «entre 500 y 1000».';

create function interno.nivel_rango(p text) returns integer
language sql immutable parallel safe set search_path = ''
as $$ select case p when 'A' then 3 when 'B' then 2 when 'C' then 1 when 'frio' then 0 end $$;

create function interno.respuesta_de(p_respuestas jsonb, p_patron text) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select r ->> 'respuesta'
  from jsonb_array_elements(case when jsonb_typeof(p_respuestas) = 'array' then p_respuestas else '[]'::jsonb end)
       with ordinality as x (r, i)
  where interno.normalizar_texto(r ->> 'pregunta') ~* p_patron and nullif(trim(r ->> 'respuesta'), '') is not null
  order by i
  limit 1
$$;
comment on function interno.respuesta_de(jsonb, text) is 'La primera respuesta no vacía cuya pregunta calza con el patrón.';

-- 5) Revisar las reglas (mensajes en español; null = están bien)
create function interno.revisar_patron(p text, p_donde text) returns void
language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if p is null or trim(p) = '' then raise exception '%: falta el patrón.', p_donde; end if;
  if length(p) > 300 then raise exception '%: el patrón es muy largo (máximo 300).', p_donde; end if;
  if p ~ '[áéíóúüñÁÉÍÓÚÜÑàèìòù]' then
    raise exception '%: escribe el patrón «%» sin tildes ni ñ: se compara con el texto sin tildes.', p_donde, p;
  end if;
  begin
    perform '' ~* p;
  exception when others then
    raise exception '%: el patrón «%» no es válido.', p_donde, p;
  end;
end $$;

create function interno.revisar_scoring(p jsonb) returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  q jsonb;
  x jsonb;
  v_lista text;
  v_hay integer;
  v_i integer := 0;
  v_d text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'El scoring tiene que ser un objeto ({} para no usarlo).'; end if;
  if p = '{}'::jsonb then return null; end if;
  begin
    if jsonb_typeof(p -> 'niveles') is distinct from 'object'
       or jsonb_typeof(p #> '{niveles,A}') is distinct from 'number' or jsonb_typeof(p #> '{niveles,B}') is distinct from 'number'
       or jsonb_typeof(p #> '{niveles,C}') is distinct from 'number'
       or not ((p #>> '{niveles,A}')::numeric > (p #>> '{niveles,B}')::numeric
               and (p #>> '{niveles,B}')::numeric > (p #>> '{niveles,C}')::numeric
               and (p #>> '{niveles,C}')::numeric >= 0 and (p #>> '{niveles,A}')::numeric <= 10) then
      raise exception 'Los niveles van de 0 a 10, con A > B > C.';
    end if;
    if jsonb_typeof(p -> 'preguntas') is distinct from 'array' or jsonb_array_length(p -> 'preguntas') = 0 then
      raise exception 'Falta al menos una pregunta.';
    end if;
    for q in select * from jsonb_array_elements(p -> 'preguntas') loop
      v_i := v_i + 1;
      v_d := format('Pregunta %s (%s)', v_i, coalesce(q ->> 'nombre', 'sin nombre'));
      if jsonb_typeof(q) <> 'object' or nullif(trim(q ->> 'nombre'), '') is null or length(q ->> 'nombre') > 60 then
        raise exception '%: falta «nombre» (hasta 60 caracteres).', v_d;
      end if;
      if coalesce(q ->> 'capa', '') not in ('calificacion', 'intencion') then
        raise exception '%: la capa es «calificacion» o «intencion».', v_d;
      end if;
      perform interno.revisar_patron(q ->> 'pregunta', v_d);
      v_hay := 0;
      foreach v_lista in array array['reglas', 'montos', 'largo'] loop
        if q -> v_lista is null then continue; end if;
        if jsonb_typeof(q -> v_lista) <> 'array' then raise exception '%: «%» es una lista.', v_d, v_lista; end if;
        v_hay := v_hay + jsonb_array_length(q -> v_lista);
        for x in select * from jsonb_array_elements(q -> v_lista) loop
          if jsonb_typeof(x -> 'puntos') is distinct from 'number' or (x ->> 'puntos')::numeric not between -50 and 50 then
            raise exception '%: los puntos van de -50 a 50.', v_d;
          end if;
          if v_lista = 'reglas' then
            perform interno.revisar_patron(x ->> 'si', v_d);
          elsif jsonb_typeof(x -> 'desde') is distinct from 'number' or (x ->> 'desde')::numeric < 0 then
            raise exception '%: «desde» es un número de 0 para arriba.', v_d;
          end if;
        end loop;
      end loop;
      if v_hay = 0 then raise exception '%: necesita reglas, montos o largo.', v_d; end if;
    end loop;
    foreach v_lista in array array['puertas', 'banderas'] loop
      if p -> v_lista is null then continue; end if;
      if jsonb_typeof(p -> v_lista) <> 'array' then raise exception '«%» es una lista.', v_lista; end if;
      v_i := 0;
      for x in select * from jsonb_array_elements(p -> v_lista) loop
        v_i := v_i + 1;
        v_d := format('%s %s', initcap(v_lista), v_i);
        perform interno.revisar_patron(x ->> 'pregunta', v_d);
        if x -> 'si' is null and x -> 'largo_menor' is null then raise exception '%: necesita «si» o «largo_menor».', v_d; end if;
        if x -> 'si' is not null then perform interno.revisar_patron(x ->> 'si', v_d); end if;
        if x -> 'largo_menor' is not null and (jsonb_typeof(x -> 'largo_menor') <> 'number' or (x ->> 'largo_menor')::numeric < 1) then
          raise exception '%: «largo_menor» es un número mayor que 0.', v_d;
        end if;
        if v_lista = 'puertas' and coalesce(x ->> 'maximo', '') not in ('A', 'B', 'C', 'frio') then
          raise exception '%: el máximo es A, B, C o frio.', v_d;
        end if;
        if nullif(trim(x ->> case when v_lista = 'puertas' then 'motivo' else 'texto' end), '') is null then
          raise exception '%: falta «%».', v_d, case when v_lista = 'puertas' then 'motivo' else 'texto' end;
        end if;
        if x ? 'mensaje' and (jsonb_typeof(x -> 'mensaje') <> 'string' or nullif(trim(x ->> 'mensaje'), '') is null
                              or length(x ->> 'mensaje') > 500) then
          raise exception '%: «mensaje» es un texto de hasta 500 caracteres.', v_d;
        end if;
      end loop;
    end loop;
  exception when others then
    return sqlerrm;
  end;
  return null;
end $$;
comment on function interno.revisar_scoring(jsonb) is 'Revisa las reglas del scoring: devuelve el problema en español o null si están bien.';

-- 6) El cálculo
create function interno.calcular_aplicacion(p_respuestas jsonb, p_cfg jsonb) returns jsonb
language plpgsql stable set search_path = public, pg_temp
as $$
declare
  q jsonb;
  x jsonb;
  v_resp text;
  v_norm text;
  v_pts numeric;
  v_min numeric;
  v_max numeric;
  v_monto numeric;
  s_cal numeric := 0; min_cal numeric := 0; max_cal numeric := 0; hay_cal boolean := false;
  s_int numeric := 0; min_int numeric := 0; max_int numeric := 0; hay_int boolean := false;
  v_cal numeric;
  v_int numeric;
  v_prom numeric;
  v_nivel text;
  v_efecto boolean;
  v_detalle jsonb := '[]'::jsonb;
  v_puertas jsonb := '[]'::jsonb;
  v_banderas jsonb := '[]'::jsonb;
  v_seg jsonb := '[]'::jsonb;  -- mensajes para escribirle al lead por una puerta o bandera (sin repetir)
begin
  if p_cfg is null or jsonb_typeof(p_cfg -> 'preguntas') is distinct from 'array' then
    return jsonb_build_object('calificacion', null, 'intencion', null, 'promedio', null, 'nivel', null,
                              'detalle', v_detalle, 'puertas', v_puertas, 'banderas', v_banderas, 'seguimientos', v_seg);
  end if;

  for q in select * from jsonb_array_elements(p_cfg -> 'preguntas') loop
    v_resp := interno.respuesta_de(p_respuestas, q ->> 'pregunta');
    if v_resp is null then continue; end if;
    v_norm := interno.normalizar_texto(v_resp);
    v_pts := null;
    -- Lo mínimo y lo máximo que puede sumar esta pregunta (0 si nada calza)
    select least(0, min((r ->> 'puntos')::numeric)), greatest(0, max((r ->> 'puntos')::numeric)) into v_min, v_max
    from jsonb_array_elements(coalesce(q -> 'reglas', '[]'::jsonb) || coalesce(q -> 'montos', '[]'::jsonb)
                              || coalesce(q -> 'largo', '[]'::jsonb)) r;
    -- Primero las reglas (gana la primera que calza), después los montos y después el largo
    for x in select * from jsonb_array_elements(coalesce(q -> 'reglas', '[]'::jsonb)) loop
      if v_norm ~* (x ->> 'si') then v_pts := (x ->> 'puntos')::numeric; exit; end if;
    end loop;
    if v_pts is null and jsonb_array_length(coalesce(q -> 'montos', '[]'::jsonb)) > 0 then
      v_monto := interno.monto_mayor(v_norm);
      if v_monto is not null then
        select (b ->> 'puntos')::numeric into v_pts from jsonb_array_elements(q -> 'montos') b
        where v_monto >= (b ->> 'desde')::numeric order by (b ->> 'desde')::numeric desc limit 1;
      end if;
    end if;
    if v_pts is null and jsonb_array_length(coalesce(q -> 'largo', '[]'::jsonb)) > 0 then
      select (b ->> 'puntos')::numeric into v_pts from jsonb_array_elements(q -> 'largo') b
      where length(trim(v_resp)) >= (b ->> 'desde')::numeric order by (b ->> 'desde')::numeric desc limit 1;
    end if;
    v_pts := coalesce(v_pts, 0);
    if q ->> 'capa' = 'intencion' then
      s_int := s_int + v_pts; min_int := min_int + v_min; max_int := max_int + v_max; hay_int := true;
    else
      s_cal := s_cal + v_pts; min_cal := min_cal + v_min; max_cal := max_cal + v_max; hay_cal := true;
    end if;
    v_detalle := v_detalle || jsonb_build_array(jsonb_build_object(
      'nombre', q ->> 'nombre', 'capa', q ->> 'capa', 'respuesta', left(v_resp, 500), 'puntos', v_pts, 'minimo', v_min, 'maximo', v_max));
  end loop;

  -- Cada capa, llevada de 0 a 10 según lo mínimo y lo máximo que podía sumar con las preguntas que respondió
  v_cal := case when hay_cal and max_cal > min_cal then round((s_cal - min_cal) / (max_cal - min_cal) * 10, 1) end;
  v_int := case when hay_int and max_int > min_int then round((s_int - min_int) / (max_int - min_int) * 10, 1) end;
  v_prom := case when v_cal is not null and v_int is not null then round((v_cal + v_int) / 2, 1) else coalesce(v_cal, v_int) end;
  v_nivel := case
    when v_prom is null then null
    when v_prom >= (p_cfg #>> '{niveles,A}')::numeric then 'A'
    when v_prom >= (p_cfg #>> '{niveles,B}')::numeric then 'B'
    when v_prom >= (p_cfg #>> '{niveles,C}')::numeric then 'C'
    else 'frio' end;

  -- Puertas: si la respuesta calza, el nivel no puede pasar de su máximo
  for x in select * from jsonb_array_elements(coalesce(p_cfg -> 'puertas', '[]'::jsonb)) loop
    v_resp := interno.respuesta_de(p_respuestas, x ->> 'pregunta');
    if v_resp is null then continue; end if;
    if (x ->> 'si' is not null and interno.normalizar_texto(v_resp) ~* (x ->> 'si'))
       or (x ->> 'largo_menor' is not null and length(trim(v_resp)) < (x ->> 'largo_menor')::numeric) then
      v_efecto := v_nivel is not null and interno.nivel_rango(v_nivel) > interno.nivel_rango(x ->> 'maximo');
      if v_efecto then v_nivel := x ->> 'maximo'; end if;
      v_puertas := v_puertas || jsonb_build_array(jsonb_build_object('motivo', x ->> 'motivo', 'maximo', x ->> 'maximo', 'efecto', v_efecto));
      if nullif(trim(x ->> 'mensaje'), '') is not null and not v_seg @> jsonb_build_array(jsonb_build_object('mensaje', x ->> 'mensaje')) then
        v_seg := v_seg || jsonb_build_array(jsonb_build_object('motivo', x ->> 'motivo', 'mensaje', x ->> 'mensaje'));
      end if;
    end if;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p_cfg -> 'banderas', '[]'::jsonb)) loop
    v_resp := interno.respuesta_de(p_respuestas, x ->> 'pregunta');
    if v_resp is null then continue; end if;
    if (x ->> 'si' is not null and interno.normalizar_texto(v_resp) ~* (x ->> 'si'))
       or (x ->> 'largo_menor' is not null and length(trim(v_resp)) < (x ->> 'largo_menor')::numeric) then
      v_banderas := v_banderas || jsonb_build_array(x ->> 'texto');
      if nullif(trim(x ->> 'mensaje'), '') is not null and not v_seg @> jsonb_build_array(jsonb_build_object('mensaje', x ->> 'mensaje')) then
        v_seg := v_seg || jsonb_build_array(jsonb_build_object('motivo', x ->> 'texto', 'mensaje', x ->> 'mensaje'));
      end if;
    end if;
  end loop;

  return jsonb_build_object('calificacion', v_cal, 'intencion', v_int, 'promedio', v_prom, 'nivel', v_nivel,
                            'detalle', v_detalle, 'puertas', v_puertas, 'banderas', v_banderas, 'seguimientos', v_seg);
end $$;
comment on function interno.calcular_aplicacion(jsonb, jsonb) is 'Puntúa unas respuestas con unas reglas. No guarda nada.';

-- 7) Guardar la aplicación de un contacto (Calendly, la web o el conector)
create function interno.guardar_aplicacion(p_contacto uuid, p_respuestas jsonb, p_via text, p_recibida timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_resp jsonb;
  v_r jsonb;
  v_nivel_antes text;
begin
  -- Solo lo que sirve: [{pregunta, respuesta}] con respuesta, hasta 60 preguntas y 5.000 caracteres por respuesta
  select coalesce(jsonb_agg(jsonb_build_object('pregunta', left(trim(coalesce(r ->> 'pregunta', '')), 500),
                                               'respuesta', left(trim(r ->> 'respuesta'), 5000)) order by i), '[]'::jsonb)
    into v_resp
  from (select r, i from jsonb_array_elements(case when jsonb_typeof(p_respuestas) = 'array' then p_respuestas else '[]'::jsonb end)
                         with ordinality as x (r, i)
        where jsonb_typeof(r) = 'object' and nullif(trim(r ->> 'respuesta'), '') is not null
        order by i limit 60) t;
  if jsonb_array_length(v_resp) = 0 then return null; end if;

  begin
    v_r := interno.calcular_aplicacion(v_resp, (select scoring from public.reglas_leads where id = 1));
  exception when others then
    v_r := jsonb_build_object('error', 'No se pudo calcular el nivel: ' || sqlerrm);
  end;

  select nivel into v_nivel_antes from public.aplicaciones where contacto_id = p_contacto;
  insert into public.aplicaciones (contacto_id, respuestas, via, recibida_el, calificacion, intencion, promedio, nivel, resultado, calculado_el)
  values (p_contacto, v_resp, p_via, coalesce(p_recibida, now()), (v_r ->> 'calificacion')::numeric, (v_r ->> 'intencion')::numeric,
          (v_r ->> 'promedio')::numeric, v_r ->> 'nivel', v_r - 'calificacion' - 'intencion' - 'promedio' - 'nivel', now())
  on conflict (contacto_id) do update set
    respuestas = excluded.respuestas, via = excluded.via, recibida_el = excluded.recibida_el,
    calificacion = excluded.calificacion, intencion = excluded.intencion, promedio = excluded.promedio,
    nivel = excluded.nivel, resultado = excluded.resultado, calculado_el = excluded.calculado_el;
  perform interno.evento(p_contacto, 'aplicacion', jsonb_build_object(
    'nivel', v_r ->> 'nivel', 'promedio', (v_r ->> 'promedio')::numeric, 'via', p_via, 'nivel_antes', v_nivel_antes));
  return v_r;
end $$;

create function public.fn_guardar_aplicacion(p_contacto_id uuid, p_respuestas jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_r jsonb;
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para cargar la aplicación.');
  perform 1 from public.contactos where id = p_contacto_id for update;
  if not found then raise exception 'Ese contacto no existe.'; end if;
  if jsonb_typeof(p_respuestas) is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(p_respuestas) r
                    where jsonb_typeof(r) = 'object' and nullif(trim(r ->> 'respuesta'), '') is not null) then
    raise exception 'Faltan las respuestas: van como [{"pregunta": "…", "respuesta": "…"}].';
  end if;
  v_r := interno.guardar_aplicacion(p_contacto_id, p_respuestas, case when interno.via() = 'conector' then 'conector' else 'manual' end);
  return v_r;
end $$;
comment on function public.fn_guardar_aplicacion is 'Carga (o reemplaza) las respuestas de la aplicación de un contacto, como [{"pregunta","respuesta"}], y devuelve su scoring: calificación, intención, promedio, nivel, detalle, puertas y banderas.';

create function public.fn_recalcular_niveles() returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_cfg jsonb := (select scoring from public.reglas_leads where id = 1);
  v_a record;
  v_r jsonb;
  v_n integer := 0;
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador recalcula los niveles.');
  for v_a in select contacto_id, respuestas from public.aplicaciones for update loop
    begin
      v_r := interno.calcular_aplicacion(v_a.respuestas, v_cfg);
    exception when others then
      v_r := jsonb_build_object('error', 'No se pudo calcular el nivel: ' || sqlerrm);
    end;
    update public.aplicaciones set calificacion = (v_r ->> 'calificacion')::numeric, intencion = (v_r ->> 'intencion')::numeric,
      promedio = (v_r ->> 'promedio')::numeric, nivel = v_r ->> 'nivel',
      resultado = v_r - 'calificacion' - 'intencion' - 'promedio' - 'nivel', calculado_el = now()
    where contacto_id = v_a.contacto_id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
comment on function public.fn_recalcular_niveles is 'Vuelve a puntuar todas las aplicaciones con las reglas vigentes. Devuelve cuántas recalculó.';

create function public.fn_guardar_reglas_leads(p_scoring jsonb, p_patron_pagado text default null) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_problema text;
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador cambia las reglas del scoring.');
  v_problema := interno.revisar_scoring(p_scoring);
  if v_problema is not null then raise exception 'Las reglas no se guardaron. %', v_problema; end if;
  if p_patron_pagado is not null then perform interno.revisar_patron(p_patron_pagado, 'Patrón de pauta pagada'); end if;
  update public.reglas_leads set scoring = p_scoring, patron_pagado = coalesce(p_patron_pagado, patron_pagado),
    actualizado_por = auth.uid(), actualizado_el = now()
  where id = 1;
  return public.fn_recalcular_niveles();
end $$;
comment on function public.fn_guardar_reglas_leads is 'Cambia las reglas del scoring ({} lo apaga) y, si se pasa, qué UTM cuentan como pauta pagada. Las revisa, recalcula todas las aplicaciones y devuelve cuántas.';

-- 8) Origen a partir de los UTM
create function interno.origen_utm(p_source text, p_medium text, p_campaign text, p_content text, p_term text) returns text
language sql stable set search_path = public, pg_temp
as $$
  select case
    when coalesce(p_source, p_medium, p_campaign, p_content, p_term) is null then null
    when lower(concat_ws(' ', p_source, p_medium, p_campaign, p_content, p_term)) ~* (select patron_pagado from public.reglas_leads where id = 1)
      then 'pagado'
    else 'organico' end
$$;

-- 9) Calendly: lo mismo de antes, más los UTM (tracking) y la aplicación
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
        v_nueva := interno.reagendar(v_l.id, v_inicio, 'Reprogramada en Calendly', v_evento_uri, v_invitado,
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
              'Creado por una reserva de Calendly', v_origen, v_src, v_med, v_cam, v_con, v_ter)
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
      nota_resultado = coalesce('Cancelada en Calendly: ' || nullif(trim(p #>> '{cancellation,reason}'), ''), 'Cancelada en Calendly')
    where id = v_l.id;
    perform interno.evento(v_l.contacto_id, 'llamada_resultado', jsonb_build_object(
      'llamada_id', v_l.id, 'estado', 'cancelada', 'origen', 'calendly'));
    return 'cancelada: ' || v_l.id;
  end if;
  return 'ignorado: evento ' || coalesce(p_evento, '?');
end $$;

-- 10) Reporte: de dónde vienen los contactos y qué pasó con ellos
create function public.fn_atribucion(p_desde date default null, p_hasta date default null) returns jsonb
language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v_desde date := coalesce(p_desde, date_trunc('month', public.hoy_local())::date);
  v_hasta date := coalesce(p_hasta, public.hoy_local());
  v_plata boolean := public.ve_plata();
begin
  -- Corre con los permisos de quien consulta (la plata la filtra RLS), así que no usa el esquema interno
  if not coalesce(public.es_miembro(), false) then raise exception 'No tienes acceso al CRM.'; end if;
  if v_hasta < v_desde then raise exception 'La fecha final es anterior a la inicial.'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(f) order by f.contactos desc, f.origen nulls last, f.campana nulls last, f.anuncio nulls last)
    from (
      select c.origen, c.utm_campaign as campana, c.utm_content as anuncio,
        count(*)::int as contactos,
        count(*) filter (where exists (select 1 from public.llamadas l where l.contacto_id = c.id))::int as agendaron,
        count(*) filter (where exists (select 1 from public.llamadas l where l.contacto_id = c.id and l.estado = 'asistio'))::int as asistieron,
        count(*) filter (where h.cliente_el is not null)::int as clientes,
        count(*) filter (where a.nivel = 'A')::int as nivel_a,
        count(*) filter (where a.nivel = 'B')::int as nivel_b,
        count(*) filter (where a.nivel in ('C', 'frio'))::int as nivel_c_frio,
        case when v_plata then coalesce(sum((
          select coalesce(sum(co.monto), 0) from public.ventas v join public.cobros co on co.venta_id = v.id
          where v.contacto_id = c.id and co.estado = 'pagado') - (
          select coalesce(sum(r.monto), 0) from public.ventas v join public.reembolsos r on r.venta_id = v.id
          where v.contacto_id = c.id)), 0)::numeric(14, 2) end as cash_cobrado
      from public.contactos c
      left join public.v_hitos_contacto h on h.contacto_id = c.id
      left join public.aplicaciones a on a.contacto_id = c.id
      where (c.creado_el at time zone public.zona_horaria())::date between v_desde and v_hasta
      group by c.origen, c.utm_campaign, c.utm_content
    ) f), '[]'::jsonb);
end $$;
comment on function public.fn_atribucion is 'Contactos que llegaron entre dos fechas, agrupados por origen (pagado, organico o vacío = SIN DATO), campaña y anuncio, con cuántos agendaron, asistieron y compraron, sus niveles y el cash cobrado de esos contactos menos reembolsos (vacío para quien no ve la plata).';

-- 11) La vista de contactos con su nivel y atribución (c.* quedó fijo al crearla: hay que rehacerla)
drop view public.v_contactos;
create view public.v_contactos with (security_invoker = true) as
select
  c.*,
  h.conversacion_el, h.agendado_el, h.llamada_el, h.cliente_el, h.perdido_el, h.no_califica_el,
  q.capital_declarado, q.califica, q.motivo_no_califica, q.puntaje,
  (select min(l.inicio) from public.llamadas l where l.contacto_id = c.id and l.estado = 'agendada') as proxima_llamada,
  (select count(*) from public.llamadas l where l.contacto_id = c.id and l.estado <> 'reagendada') as n_llamadas,
  case when public.ve_plata() then (select count(*) from public.ventas v where v.contacto_id = c.id and v.estado in ('activa', 'pagada')) end as n_ventas_vigentes,
  r.nombre as responsable_nombre,
  a.nivel, a.promedio as nivel_promedio
from public.contactos c
left join public.v_hitos_contacto h on h.contacto_id = c.id
left join public.contactos_calificacion q on q.contacto_id = c.id
left join public.perfiles r on r.id = c.responsable_id
left join public.aplicaciones a on a.contacto_id = c.id;
comment on view public.v_contactos is 'Contactos con sus hitos, calificación, nivel de la aplicación, atribución, próxima llamada y ventas vigentes (vacío para quien no ve la plata).';
grant select on public.v_contactos to authenticated;

-- 12) Respaldo: las tablas nuevas entran (reglas_leads después de perfiles; aplicaciones después de contactos)
create or replace function interno.tablas_respaldo() returns text[]
language sql immutable set search_path = public, pg_temp
as $$
  select array['perfiles', 'ajustes', 'reglas_leads', 'reglas_comision', 'meses_cerrados', 'contactos', 'contactos_calificacion',
               'aplicaciones', 'eventos_contacto', 'seguimientos', 'llamadas', 'fups', 'auditorias_llamada', 'ventas', 'cobros',
               'comprobantes', 'reembolsos', 'reportes_dia', 'calendly_eventos', 'auditoria']
$$;

create or replace function interno.restaurar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t text;
  v_n bigint;
  v_faltan text;
  v_conteo jsonb := '{}'::jsonb;
begin
  if coalesce(p ->> 'version', '') <> '1' or jsonb_typeof(p -> 'tablas') is distinct from 'object' then
    raise exception 'Ese archivo no es un respaldo de este CRM.';
  end if;
  foreach t in array interno.tablas_respaldo() loop
    if jsonb_typeof(p -> 'tablas' -> t) is distinct from 'array' then
      raise exception 'Al respaldo le falta la tabla %. No se restauró nada.', t;
    end if;
  end loop;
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
    execute format('insert into public.%I overriding system value
                    select (jsonb_populate_recordset(null::public.%I, $1)).*', t, t)
      using p -> 'tablas' -> t;
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> jsonb_array_length(p -> 'tablas' -> t) then
      raise exception 'La tabla % quedó con % filas y el respaldo tiene %. No se restauró nada.',
        t, v_n, jsonb_array_length(p -> 'tablas' -> t);
    end if;
    v_conteo := v_conteo || jsonb_build_object(t, v_n);
  end loop;
  foreach t in array array['eventos_contacto', 'calendly_eventos', 'auditoria'] loop
    execute format('select setval(pg_get_serial_sequence(%L, ''id''), greatest((select coalesce(max(id), 0) from public.%I), 1))', 'public.' || t, t);
  end loop;
  -- Revisar ya los enlaces que se comprueban al final (llamadas reagendadas)
  set constraints all immediate;
  foreach t in array interno.tablas_respaldo() loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;
  return v_conteo;
end $$;

-- 13) Permisos de las funciones nuevas (lección 31: en una migración nueva quedan abiertas para todos)
revoke all on function public.fn_guardar_aplicacion(uuid, jsonb) from public, anon;
revoke all on function public.fn_recalcular_niveles() from public, anon;
revoke all on function public.fn_guardar_reglas_leads(jsonb, text) from public, anon;
revoke all on function public.fn_atribucion(date, date) from public, anon;
grant execute on function public.fn_guardar_aplicacion(uuid, jsonb) to authenticated;
grant execute on function public.fn_recalcular_niveles() to authenticated;
grant execute on function public.fn_guardar_reglas_leads(jsonb, text) to authenticated;
grant execute on function public.fn_atribucion(date, date) to authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
