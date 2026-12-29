-- =====================================================================
-- Métricas de marketing: contenido → conversación → agenda → llamada → venta → cobro
-- · Contenido: piezas y sus métricas por fecha, y métricas diarias de la cuenta. Entran por un formato común, así que
--   da igual si vienen de la API de Meta, de Windsor o de un CSV. Importar dos veces lo mismo no duplica.
-- · ManyChat: la función web «manychat» avisa de cada paso (comentó, escribió, recibió el recurso, respondió, abrió
--   conversación). Un mismo paso de la misma persona, palabra y reel cuenta una vez por día.
-- · Atribución: una agenda o venta se le reconoce a un reel solo si hay rastro (aviso de ManyChat con ese reel, o el
--   código del reel en utm_content) ANTERIOR a la primera agenda y a la primera venta. Nada se deduce de la palabra.
-- · Vacío es SIN DATO, nunca cero. Si el cliente no usa marketing, estas tablas quedan vacías y nada cambia.
-- =====================================================================

-- 1) Tablas
create table public.contenidos (
  id            uuid primary key default gen_random_uuid(),
  plataforma    text not null default 'instagram' check (plataforma in ('instagram')),
  codigo        text not null check (codigo ~ '^[A-Za-z0-9_-]{5,40}$'),
  externo_id    text check (length(externo_id) <= 60),
  tipo          text not null default 'reel' check (tipo in ('reel', 'carrusel', 'imagen', 'video', 'otro')),
  titulo        text check (length(titulo) <= 300),
  permalink     text check (permalink ~ '^https://[^\s]+$'),
  publicado_el  timestamptz not null,
  palabra_clave text check (length(palabra_clave) between 1 and 60),
  duracion_seg  numeric(8, 1) check (duracion_seg > 0),
  creado_el     timestamptz not null default now(),
  unique (plataforma, codigo)
);
create index contenidos_publicado on public.contenidos (publicado_el);
comment on table public.contenidos is 'Reels y publicaciones. codigo es el que sale en su link (instagram.com/reel/CODIGO): es igual en todas las fuentes y evita duplicados al cambiar de proveedor.';
comment on column public.contenidos.palabra_clave is 'Palabra que pide comentar esa pieza. Es informativa: no se usa para atribuir agendas ni ventas.';

create table public.contenido_metricas (
  contenido_id      uuid not null references public.contenidos (id) on delete cascade,
  fecha             date not null,
  fuente            text not null check (fuente in ('meta', 'windsor', 'csv')),
  vistas            bigint check (vistas >= 0),
  alcance           bigint check (alcance >= 0),
  me_gusta          bigint check (me_gusta >= 0),
  comentarios       bigint check (comentarios >= 0),
  guardados         bigint check (guardados >= 0),
  compartidos       bigint check (compartidos >= 0),
  segundos_promedio numeric(10, 2) check (segundos_promedio >= 0),
  tasa_salto        numeric(6, 4) check (tasa_salto between 0 and 1),
  medido_el         timestamptz not null,
  primary key (contenido_id, fecha, fuente)
);
comment on table public.contenido_metricas is 'Foto de las métricas de cada pieza en un día. Son TOTALES desde que se publicó, no lo que sumó ese día. Vacío = SIN DATO. tasa_salto: parte de las vistas que se fue en los primeros 3 segundos (0 a 1).';

create table public.cuenta_metricas (
  plataforma        text not null default 'instagram' check (plataforma in ('instagram')),
  fecha             date not null,
  fuente            text not null check (fuente in ('meta', 'windsor', 'csv')),
  seguidores        bigint check (seguidores >= 0),
  seguidores_nuevos bigint,
  vistas            bigint check (vistas >= 0),
  alcance           bigint check (alcance >= 0),
  medido_el         timestamptz not null,
  primary key (plataforma, fecha, fuente)
);
comment on table public.cuenta_metricas is 'Métricas de la cuenta por día (vistas y alcance de ESE día). El alcance de varios días no se suma: contaría a la misma persona más de una vez.';

create table public.importaciones_contenido (
  id        uuid primary key default gen_random_uuid(),
  fuente    text not null check (fuente in ('meta', 'windsor', 'csv')),
  estado    text not null check (estado in ('ok', 'error')),
  piezas    integer not null default 0,
  nuevas    integer not null default 0,
  dias      integer not null default 0,
  detalle   text check (length(detalle) <= 500),
  hecha_por uuid references public.perfiles (id),
  hecha_el  timestamptz not null default now()
);
create index importaciones_contenido_fecha on public.importaciones_contenido (hecha_el desc);
comment on table public.importaciones_contenido is 'Cada importación de métricas de Instagram, también las que fallaron.';

create table public.manychat_personas (
  manychat_id text primary key check (manychat_id ~ '^[A-Za-z0-9_-]{1,60}$'),
  instagram   text check (instagram ~ '^[a-z0-9._]{1,30}$'),
  contacto_id uuid references public.contactos (id) on delete set null,
  primera_vez timestamptz not null,
  ultima_vez  timestamptz not null
);
create index manychat_personas_contacto on public.manychat_personas (contacto_id);
create index manychat_personas_instagram on public.manychat_personas (instagram);
comment on table public.manychat_personas is 'Personas de las que avisó ManyChat: solo su número, su usuario de Instagram y su contacto si existe. No se crea un contacto por comentar.';

create table public.manychat_eventos (
  clave       text primary key,
  manychat_id text not null references public.manychat_personas (manychat_id) on delete cascade,
  tipo        text not null check (tipo in ('comento', 'escribio', 'recurso', 'respondio', 'conversacion')),
  palabra     text check (length(palabra) between 1 and 60),
  codigo      text check (codigo ~ '^[A-Za-z0-9_-]{5,40}$'),
  ocurrido_el timestamptz not null
);
create index manychat_eventos_persona on public.manychat_eventos (manychat_id, ocurrido_el);
create index manychat_eventos_codigo on public.manychat_eventos (codigo);
create index manychat_eventos_fecha on public.manychat_eventos (ocurrido_el);
comment on table public.manychat_eventos is 'Avisos de ManyChat sin duplicados: comento (la palabra en un reel), escribio (la palabra por privado), recurso (lo recibió), respondio, conversacion (conversación nueva). codigo = reel de origen, si la automatización lo manda. No se guarda ningún mensaje.';

-- 2) Permisos: lo lee el equipo; nadie escribe directo
do $$
declare t text;
begin
  foreach t in array array['contenidos', 'contenido_metricas', 'cuenta_metricas', 'importaciones_contenido', 'manychat_personas', 'manychat_eventos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy miembros_leen on public.%I for select to authenticated using ((select public.es_miembro()))', t);
  end loop;
end $$;
-- Las métricas se renuevan todos los días: el historial guarda solo los cambios de las piezas.
create trigger auditar after insert or update or delete on public.contenidos
  for each row execute function interno.auditar();

-- 3) Ayudas
create function interno.codigo_ig(p text) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(
    substring(trim(p) from 'instagram\.com/(?:[A-Za-z0-9._]+/)?(?:reel|reels|p|tv)/([A-Za-z0-9_-]{5,40})'),
    case when trim(p) ~ '^[A-Za-z0-9_-]{5,40}$' then trim(p) end)
$$;
comment on function interno.codigo_ig(text) is 'El código de una pieza a partir de su link de Instagram (o del código solo).';

create function interno.palabra_clave(p text) returns text
language sql immutable set search_path = public, pg_temp
as $$ select nullif(left(upper(trim(interno.normalizar_texto(p), ' "«».,!¡')), 60), '') $$;

create function interno.numero_metrica(p jsonb, p_campo text, p_donde text, p_entero boolean default true) returns numeric
language plpgsql immutable set search_path = public, pg_temp
as $$
declare v text := nullif(trim(p ->> p_campo), '');
begin
  if v is null then return null; end if;
  if v !~ '^-?[0-9]{1,15}(\.[0-9]+)?$' or (p_entero and v ~ '\.') or (v ~ '^-' and p_campo <> 'seguidores_nuevos') then
    raise exception '%: «%» no es un número válido (%).', p_donde, p_campo, left(v, 40);
  end if;
  return v::numeric;
end $$;

-- 4) Importar contenido (mismo formato para cualquier proveedor). Todo o nada.
create function interno.importar_contenido(p_fuente text, p jsonb, p_quien uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_medido timestamptz := coalesce(nullif(p ->> 'medido_el', '')::timestamptz, now());
  v_dia date := (coalesce(nullif(p ->> 'medido_el', '')::timestamptz, now()) at time zone public.zona_horaria())::date;
  x jsonb;
  i integer := 0;
  v_donde text;
  v_codigo text;
  v_id uuid;
  v_pub timestamptz;
  v_nuevas integer := 0;
  v_vistos text[] := '{}';
  v_dias integer := 0;
  v_fecha date;
begin
  if p_fuente not in ('meta', 'windsor', 'csv') then raise exception 'Fuente desconocida: %.', p_fuente; end if;
  if v_medido > now() + interval '5 minutes' then raise exception 'La fecha de las métricas todavía no llega.'; end if;
  if jsonb_typeof(coalesce(p -> 'piezas', '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p -> 'cuenta', '[]'::jsonb)) <> 'array' then
    raise exception 'El formato de la importación no es válido.';
  end if;
  if jsonb_array_length(coalesce(p -> 'piezas', '[]'::jsonb)) + jsonb_array_length(coalesce(p -> 'cuenta', '[]'::jsonb)) = 0 then
    raise exception 'No hay nada para importar.';
  end if;
  if jsonb_array_length(coalesce(p -> 'piezas', '[]'::jsonb)) > 2000 or jsonb_array_length(coalesce(p -> 'cuenta', '[]'::jsonb)) > 2000 then
    raise exception 'Son demasiadas filas juntas (máximo 2.000).';
  end if;
  perform pg_advisory_xact_lock(hashtext('importar_contenido'));

  for x in select value from jsonb_array_elements(coalesce(p -> 'piezas', '[]'::jsonb)) loop
    i := i + 1;
    v_donde := 'Pieza ' || i;
    v_codigo := coalesce(interno.codigo_ig(x ->> 'permalink'), interno.codigo_ig(x ->> 'codigo'));
    if v_codigo is null then raise exception '%: falta el link de Instagram (instagram.com/reel/…).', v_donde; end if;
    if v_codigo = any (v_vistos) then raise exception '%: el link está repetido en el archivo (%).', v_donde, v_codigo; end if;
    v_vistos := v_vistos || v_codigo;
    v_pub := case when x ->> 'publicado_el' ~ '^\d{4}-\d{2}-\d{2}$'
                  then ((x ->> 'publicado_el')::date + time '12:00') at time zone public.zona_horaria()
                  else nullif(x ->> 'publicado_el', '')::timestamptz end;
    if v_pub > v_medido + interval '1 day' then raise exception '%: se publicó después de la fecha de las métricas.', v_donde; end if;

    select id into v_id from public.contenidos where plataforma = 'instagram' and codigo = v_codigo;
    if v_id is null then
      if v_pub is null then raise exception '%: falta cuándo se publicó.', v_donde; end if;
      insert into public.contenidos (codigo, externo_id, tipo, titulo, permalink, publicado_el, palabra_clave, duracion_seg)
      values (v_codigo, left(nullif(x ->> 'externo_id', ''), 60), coalesce(nullif(x ->> 'tipo', ''), 'reel'),
              left(nullif(trim(x ->> 'titulo'), ''), 300), 'https://www.instagram.com/' || case when coalesce(nullif(x ->> 'tipo', ''), 'reel') = 'reel' then 'reel/' else 'p/' end || v_codigo || '/', v_pub,
              interno.palabra_clave(x ->> 'palabra_clave'), interno.numero_metrica(x, 'duracion_seg', v_donde, false))
      returning id into v_id;
      v_nuevas := v_nuevas + 1;
    else
      update public.contenidos set
        externo_id = coalesce(left(nullif(x ->> 'externo_id', ''), 60), externo_id),
        titulo = coalesce(left(nullif(trim(x ->> 'titulo'), ''), 300), titulo),
        palabra_clave = coalesce(palabra_clave, interno.palabra_clave(x ->> 'palabra_clave')),
        duracion_seg = coalesce(interno.numero_metrica(x, 'duracion_seg', v_donde, false), duracion_seg),
        -- Un CSV suele traer solo el día: no pisa la hora exacta que dio la API
        publicado_el = case when p_fuente <> 'csv' then coalesce(v_pub, publicado_el) else publicado_el end
      where id = v_id;
    end if;

    insert into public.contenido_metricas as m (contenido_id, fecha, fuente, vistas, alcance, me_gusta, comentarios, guardados,
                                                compartidos, segundos_promedio, tasa_salto, medido_el)
    select v_id, v_dia, p_fuente, n.vistas, n.alcance, n.me_gusta, n.comentarios, n.guardados, n.compartidos, n.segundos, n.salto, v_medido
    from (select interno.numero_metrica(x, 'vistas', v_donde) as vistas, interno.numero_metrica(x, 'alcance', v_donde) as alcance,
                 interno.numero_metrica(x, 'me_gusta', v_donde) as me_gusta, interno.numero_metrica(x, 'comentarios', v_donde) as comentarios,
                 interno.numero_metrica(x, 'guardados', v_donde) as guardados, interno.numero_metrica(x, 'compartidos', v_donde) as compartidos,
                 interno.numero_metrica(x, 'segundos_promedio', v_donde, false) as segundos,
                 interno.numero_metrica(x, 'tasa_salto', v_donde, false) as salto) n
    where num_nonnulls(n.vistas, n.alcance, n.me_gusta, n.comentarios, n.guardados, n.compartidos, n.segundos, n.salto) > 0
    on conflict (contenido_id, fecha, fuente) do update set
      vistas = coalesce(excluded.vistas, m.vistas), alcance = coalesce(excluded.alcance, m.alcance),
      me_gusta = coalesce(excluded.me_gusta, m.me_gusta), comentarios = coalesce(excluded.comentarios, m.comentarios),
      guardados = coalesce(excluded.guardados, m.guardados), compartidos = coalesce(excluded.compartidos, m.compartidos),
      segundos_promedio = coalesce(excluded.segundos_promedio, m.segundos_promedio), tasa_salto = coalesce(excluded.tasa_salto, m.tasa_salto),
      medido_el = excluded.medido_el
    where excluded.medido_el >= m.medido_el;
  end loop;

  for x in select value from jsonb_array_elements(coalesce(p -> 'cuenta', '[]'::jsonb)) loop
    v_dias := v_dias + 1;
    v_donde := 'Día ' || v_dias || ' de la cuenta';
    v_fecha := nullif(x ->> 'fecha', '')::date;
    if v_fecha is null then raise exception '%: falta la fecha.', v_donde; end if;
    if v_fecha > public.hoy_local() then raise exception '%: ese día todavía no pasa.', v_donde; end if;
    insert into public.cuenta_metricas as m (fecha, fuente, seguidores, seguidores_nuevos, vistas, alcance, medido_el)
    values (v_fecha, p_fuente, interno.numero_metrica(x, 'seguidores', v_donde), interno.numero_metrica(x, 'seguidores_nuevos', v_donde),
            interno.numero_metrica(x, 'vistas', v_donde), interno.numero_metrica(x, 'alcance', v_donde), v_medido)
    on conflict (plataforma, fecha, fuente) do update set
      seguidores = coalesce(excluded.seguidores, m.seguidores), seguidores_nuevos = coalesce(excluded.seguidores_nuevos, m.seguidores_nuevos),
      vistas = coalesce(excluded.vistas, m.vistas), alcance = coalesce(excluded.alcance, m.alcance), medido_el = excluded.medido_el
    where excluded.medido_el >= m.medido_el;
  end loop;

  insert into public.importaciones_contenido (fuente, estado, piezas, nuevas, dias, detalle, hecha_por)
  values (p_fuente, 'ok', i, v_nuevas, v_dias, left(nullif(p ->> 'detalle', ''), 500), p_quien);
  return jsonb_build_object('piezas', i, 'nuevas', v_nuevas, 'dias', v_dias);
end $$;

create function interno.importacion_fallida(p_fuente text, p_detalle text, p_quien uuid default null) returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into public.importaciones_contenido (fuente, estado, detalle, hecha_por) values (p_fuente, 'error', left(p_detalle, 500), p_quien)
$$;

create function public.fn_importar_contenido(p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador importa métricas.');
  return interno.importar_contenido('csv', p_datos, auth.uid());
end $$;
comment on function public.fn_importar_contenido is 'Importa métricas de Instagram cargadas a mano (quedan con fuente csv). p_datos: {medido_el, piezas: [{permalink, publicado_el, tipo, titulo, palabra_clave, vistas, alcance, me_gusta, comentarios, guardados, compartidos, segundos_promedio, tasa_salto}], cuenta: [{fecha, seguidores, seguidores_nuevos, vistas, alcance}]}. Repetirla no duplica. Un dato que falta va vacío, no en 0. Solo administradores.';

create function public.fn_palabra_contenido(p_contenido_id uuid, p_palabra text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform interno.exigir(public.puede_operar(), 'No tienes permiso para cambiar la palabra de un reel.');
  update public.contenidos set palabra_clave = interno.palabra_clave(p_palabra) where id = p_contenido_id;
  if not found then raise exception 'No existe esa publicación.'; end if;
end $$;
comment on function public.fn_palabra_contenido is 'Anota (o quita, si va vacía) la palabra clave de una publicación. No cambia la atribución.';

-- 5) Avisos de ManyChat (los llama solo la función web, después de revisar el secreto)
create function interno.manychat_evento(p jsonb, p_ocurrido timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_en timestamptz := coalesce(p_ocurrido, now());
  v_id text := trim(p ->> 'manychat_id');
  v_tipo text := p ->> 'tipo';
  v_ig text := interno.normalizar_ig(p ->> 'instagram');
  v_palabra text := interno.palabra_clave(p ->> 'palabra');
  v_codigo text := interno.codigo_ig(p ->> 'reel');
  v_contacto uuid;
  v_n integer;
begin
  perform set_config('app.via', 'webhook', true);
  if v_id is null or v_id !~ '^[A-Za-z0-9_-]{1,60}$' then raise exception 'Falta el número de la persona en ManyChat.'; end if;
  if v_tipo is null or v_tipo not in ('comento', 'escribio', 'recurso', 'respondio', 'conversacion') then raise exception 'Tipo de aviso desconocido.'; end if;
  if v_ig !~ '^[a-z0-9._]{1,30}$' then v_ig := null; end if;
  if v_ig is not null then select id into v_contacto from public.contactos where instagram = v_ig; end if;
  insert into public.manychat_personas as mp (manychat_id, instagram, contacto_id, primera_vez, ultima_vez)
  values (v_id, v_ig, v_contacto, v_en, v_en)
  on conflict (manychat_id) do update set
    instagram = coalesce(excluded.instagram, mp.instagram), contacto_id = coalesce(mp.contacto_id, excluded.contacto_id),
    primera_vez = least(mp.primera_vez, excluded.primera_vez), ultima_vez = greatest(mp.ultima_vez, excluded.ultima_vez);
  insert into public.manychat_eventos (clave, manychat_id, tipo, palabra, codigo, ocurrido_el)
  values (concat_ws('|', v_id, v_tipo, coalesce(v_palabra, '-'), coalesce(v_codigo, '-'), (v_en at time zone public.zona_horaria())::date),
          v_id, v_tipo, v_palabra, v_codigo, v_en)
  on conflict (clave) do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'resultado', case when v_n = 1 then 'registrado' else 'repetido: ya se contó' end,
    'aviso', case when nullif(trim(p ->> 'reel'), '') is not null and v_codigo is null then 'no reconocí el link del reel' end);
end $$;

-- 6) El rastro: primer reel (o primera palabra) de cada persona y qué pasó después
create function interno.rastros() returns table (
  via text, clase text, clave text, toque_el timestamptz, manychat_id text, contacto_id uuid,
  converso boolean, agendo boolean, asistio boolean, ventas integer, cobrado numeric)
language sql stable security definer set search_path = public, pg_temp
as $$
  with personas as (
    select p.manychat_id, coalesce(p.contacto_id, c.id) as contacto_id
    from manychat_personas p left join contactos c on p.contacto_id is null and c.instagram = p.instagram
  ), toques as (
    (select distinct on (e.manychat_id) e.manychat_id, 'reel' as clase, e.codigo as clave, e.ocurrido_el
     from manychat_eventos e where e.codigo is not null order by e.manychat_id, e.ocurrido_el, e.clave)
    union all
    (select distinct on (e.manychat_id) e.manychat_id, 'palabra', e.palabra, e.ocurrido_el
     from manychat_eventos e where e.palabra is not null order by e.manychat_id, e.ocurrido_el, e.clave)
  ), hitos as (
    select c.id,
      (select min(l.agendada_el) from llamadas l where l.contacto_id = c.id and l.reagendada_de is null) as agenda_el,
      (select min(v.fecha_cierre) from ventas v where v.contacto_id = c.id and v.estado <> 'cancelada') as venta_el
    from contactos c
  ), enlazados as (
    -- El contacto cuenta solo si el toque fue ANTES de su primera agenda y su primera venta
    select t.*, h.id as contacto_id,
      row_number() over (partition by t.clase, h.id order by t.ocurrido_el, t.manychat_id) as orden
    from toques t
    join personas p on p.manychat_id = t.manychat_id
    left join hitos h on h.id = p.contacto_id
      and (h.agenda_el is null or t.ocurrido_el <= h.agenda_el)
      and (h.venta_el is null or (t.ocurrido_el at time zone public.zona_horaria())::date <= h.venta_el)
  ), todos as (
    select 'manychat' as via, e.clase, e.clave, e.ocurrido_el as toque_el, e.manychat_id,
      case when e.orden = 1 then e.contacto_id end as contacto_id
    from enlazados e
    union all
    -- El link de la agenda llevaba el código del reel en utm_content
    select 'utm', 'reel', k.codigo, coalesce(h.agenda_el, c.creado_el), null, c.id
    from contactos c join contenidos k on k.codigo = c.utm_content join hitos h on h.id = c.id
    where not exists (select 1 from enlazados e where e.clase = 'reel' and e.contacto_id = c.id)
  )
  select t.via, t.clase, t.clave, t.toque_el, t.manychat_id, t.contacto_id,
    exists (select 1 from manychat_eventos e where e.manychat_id = t.manychat_id
            and e.tipo in ('escribio', 'respondio', 'conversacion') and e.ocurrido_el >= t.toque_el),
    exists (select 1 from llamadas l where l.contacto_id = t.contacto_id),
    exists (select 1 from llamadas l where l.contacto_id = t.contacto_id and l.estado = 'asistio'),
    (select count(*)::int from ventas v where v.contacto_id = t.contacto_id and v.estado <> 'cancelada'),
    (select coalesce(sum(co.monto), 0) from ventas v join cobros co on co.venta_id = v.id where v.contacto_id = t.contacto_id and co.estado = 'pagado')
      - (select coalesce(sum(r.monto), 0) from ventas v join reembolsos r on r.venta_id = v.id where v.contacto_id = t.contacto_id)
  from todos t
$$;

-- 7) Todo junto para la página Marketing
create function public.fn_marketing(p_desde date default null, p_hasta date default null) returns jsonb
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
      -- Sin ningún rastro no se sabe si trajo a alguien: SIN DATO, no 0
      'total', case when s.clave is not null then jsonb_build_object(
        'comentaron', case when v_hay_comento then coalesce(co.comentaron, 0) end, 'conversaron', case when v_hay_converso then s.conversaron end,
        'agendaron', s.agendaron, 'asistieron', s.asistieron, 'ventas', s.ventas, 'cobrado', case when v_plata then coalesce(s.cobrado, 0) end) end,
      'periodo', case when s.clave is not null then jsonb_build_object(
        'personas', s.p_personas, 'comentaron', case when v_hay_comento then coalesce(co.p_comentaron, 0) end, 'conversaron', case when v_hay_converso then s.p_conversaron end,
        'agendaron', s.p_agendaron, 'asistieron', s.p_asistieron, 'ventas', coalesce(s.p_ventas, 0), 'cobrado', case when v_plata then coalesce(s.p_cobrado, 0) end) end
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
comment on function public.fn_marketing is 'Todo el recorrido entre dos fechas. embudo: actividad del período (vistas de la cuenta, personas que comentaron y conversaron según ManyChat, agendas, asistencias, ventas, cobrado) y comparacion entre ManyChat/CRM y el EOD. contenidos: piezas publicadas en el período (total = lo que trajeron desde que se publicaron) y anteriores que trajeron gente en él (periodo); multiplo = vistas contra la mediana de las del mismo tipo. palabras: por palabra clave. Vacío es SIN DATO, no cero; cobrado va vacío para quien no ve la plata.';

-- 8) Respaldo: las tablas nuevas (contenidos antes que sus métricas; personas después de contactos y antes que sus avisos)
create or replace function interno.tablas_respaldo() returns text[]
language sql immutable set search_path = public, pg_temp
as $$
  select array['perfiles', 'ajustes', 'reglas_leads', 'reglas_comision', 'meses_cerrados', 'contactos', 'contactos_calificacion',
               'aplicaciones', 'eventos_contacto', 'seguimientos', 'llamadas', 'grabaciones_fathom', 'fups', 'auditorias_llamada', 'ventas', 'cobros',
               'comprobantes', 'reembolsos', 'reportes_dia', 'calendly_eventos', 'contenidos', 'contenido_metricas', 'cuenta_metricas',
               'importaciones_contenido', 'manychat_personas', 'manychat_eventos', 'auditoria']
$$;

-- 9) Permisos de las funciones nuevas (lección 31)
revoke all on function public.fn_importar_contenido(jsonb) from public, anon;
revoke all on function public.fn_palabra_contenido(uuid, text) from public, anon;
revoke all on function public.fn_marketing(date, date) from public, anon;
grant execute on function public.fn_importar_contenido(jsonb) to authenticated;
grant execute on function public.fn_palabra_contenido(uuid, text) to authenticated;
grant execute on function public.fn_marketing(date, date) to authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
-- El respaldo corre con el usuario de solo lectura de Supabase (lección 39)
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_read_only_user') then
    grant execute on function interno.exportar() to supabase_read_only_user;
  end if;
end $$;
