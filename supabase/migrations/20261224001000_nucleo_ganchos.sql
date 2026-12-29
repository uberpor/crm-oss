-- =====================================================================
-- Núcleo común · 1 de 2: los lugares donde cada CRM pone lo suyo (guía: NUCLEO.md)
-- El núcleo se actualiza igual para todos y nunca vuelve a escribir lo de aquí. Lo de cada cliente entra por:
--   · interno.preguntas_cierre: qué se pregunta en el cierre del día (cada pregunta es una columna de reportes_dia);
--   · interno.tablas_propias: tablas que agrega un módulo o el cliente, para que entren al respaldo;
--   · el esquema «propio»: funciones que el núcleo llama y que cada CRM puede reemplazar.
-- Las funciones de «propio» se crean solo si faltan: actualizar el núcleo no borra las del cliente.
-- Va antes que los módulos, y ellos antes de …001100, para que el CRM nunca calcule sin lo propio.
-- =====================================================================
create schema if not exists propio;
revoke all on schema propio from public;
comment on schema propio is 'Lo propio de este CRM: funciones que el núcleo llama y nunca reemplaza. No se expone a la web ni al conector.';

-- 1) Las preguntas del cierre del día
create table interno.preguntas_cierre (
  campo         text primary key check (campo ~ '^[a-z][a-z0-9_]{1,59}$'),
  etiqueta      text not null check (length(trim(etiqueta)) between 1 and 80),
  corta         text not null check (length(trim(corta)) between 1 and 40),
  tipo          text not null check (tipo in ('numero', 'texto')),
  ayuda         text check (length(ayuda) <= 300),
  orden         integer not null,
  activa        boolean not null default true,
  -- Al corregir un cierre de cuando no se preguntaba, puede seguir en SIN DATO
  puede_faltar  boolean not null default false,
  maximo        integer not null default 10000 check (maximo between 1 and 1000000),
  -- Si sumar los días dice algo (las conversaciones abiertas al cierre no se suman: son las mismas)
  se_suma       boolean not null default true,
  -- Si es un paso del embudo del Panel, además de los del núcleo
  en_embudo     boolean not null default false
);
alter table interno.preguntas_cierre enable row level security;
revoke all on interno.preguntas_cierre from public, anon, authenticated;
comment on table interno.preguntas_cierre is 'Qué pregunta el cierre del día de este CRM. campo = columna de reportes_dia. Lo llenan las migraciones, no las personas: por eso no va al respaldo.';

insert into interno.preguntas_cierre (campo, etiqueta, corta, tipo, orden, puede_faltar, maximo, ayuda) values
  ('conversaciones_nuevas', 'Conversaciones nuevas', 'Conversaciones', 'numero', 10, true, 10000,
   'Personas con las que empezaste a hablar ese día. Las que ya venían de antes no cuentan. Si fue 0, pon 0.'),
  ('calendarios_enviados', 'Calendarios enviados', 'Calendarios', 'numero', 20, false, 10000, 'Veces que mandaste el link de la agenda.'),
  ('agendas_logradas', 'Agendas logradas', 'Agendas', 'numero', 30, false, 10000, 'Las que agendaste tú.'),
  ('objecion_mas_escuchada', '¿Qué objeción escuchaste más?', 'Objeción', 'texto', 40, false, 200, 'Con sus palabras. Si no hubo, escribe «ninguna».'),
  ('idea_mas_agendas', '¿Qué podemos hacer para que agende más calls?', 'Para agendar más', 'texto', 50, false, 1000, null);

-- 2) Las tablas que no son del núcleo
create table interno.tablas_propias (
  tabla  text primary key check (tabla ~ '^[a-z][a-z0-9_]{1,62}$'),
  orden  integer not null default 100,
  de     text not null
);
alter table interno.tablas_propias enable row level security;
revoke all on interno.tablas_propias from public, anon, authenticated;
comment on table interno.tablas_propias is 'Tablas de public que agregó un módulo o el cliente: entran al respaldo después de las del núcleo. orden: primero la tabla a la que otras apuntan.';

-- 3) Las funciones que se pueden reemplazar (create or replace function propio.… en una migración del cliente)
do $ganchos$ begin
  if to_regprocedure('propio.monto_comisionable(uuid, numeric)') is null then
    execute $f$ create function propio.monto_comisionable(p_venta_id uuid, p_monto numeric) returns numeric
      language sql stable set search_path = public, pg_temp as 'select p_monto' $f$;
    comment on function propio.monto_comisionable(uuid, numeric) is 'Sobre cuánto de un cobro o reembolso se calcula la comisión. De fábrica, sobre todo.';
  end if;
  if to_regprocedure('propio.embudo(date, date)') is null then
    execute $f$ create function propio.embudo(p_desde date, p_hasta date) returns jsonb
      language sql stable set search_path = public, pg_temp as $c$ select '{}'::jsonb $c$ $f$;
    comment on function propio.embudo(date, date) is 'Datos que este CRM suma a fn_embudo. Solo agrega: no puede cambiar un número del núcleo.';
  end if;
end $ganchos$;
revoke all on all functions in schema propio from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on schema propio from anon, authenticated; revoke all on all functions in schema propio from anon, authenticated; end if;
end $$;

-- 4) Las vistas que traen «todas las columnas» quedan fijas al crearse: después de agregar una columna hay que rehacerlas.
--    Un módulo que agrega columnas a ventas o a reportes_dia termina con: select interno.rehacer_vistas();
create function interno.rehacer_vistas() returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  drop view public.v_reportes_dia;
  create view public.v_reportes_dia with (security_invoker = true) as
  select r.*, p.nombre as setter_nombre
  from public.reportes_dia r join public.perfiles p on p.id = r.setter_id;
  comment on view public.v_reportes_dia is 'Cierres del día (EOD) con el nombre del setter.';

  drop view public.v_ventas;
  create view public.v_ventas with (security_invoker = true) as
  select
    v.*,
    c.nombre as contacto_nombre, c.instagram, c.telefono,
    pc.nombre as closer_nombre, ps.nombre as setter_nombre,
    coalesce(sum(co.monto) filter (where co.estado = 'pagado'), 0)::numeric(12, 2) as pagado,
    coalesce((select sum(r.monto) from public.reembolsos r where r.venta_id = v.id), 0)::numeric(12, 2) as reembolsado,
    coalesce(sum(co.monto) filter (where co.estado = 'pendiente'), 0)::numeric(12, 2) as pendiente,
    coalesce(sum(co.monto) filter (where co.estado = 'pendiente' and co.vence_el < public.hoy_local()), 0)::numeric(12, 2) as en_mora,
    min(co.vence_el) filter (where co.estado = 'pendiente') as proximo_vencimiento,
    max(public.hoy_local() - co.vence_el) filter (where co.estado = 'pendiente' and co.vence_el < public.hoy_local()) as dias_mora
  from public.ventas v
  join public.contactos c on c.id = v.contacto_id
  left join public.perfiles pc on pc.id = v.closer_id
  left join public.perfiles ps on ps.id = v.setter_id
  left join public.cobros co on co.venta_id = v.id
  group by v.id, c.id, pc.id, ps.id;
  comment on view public.v_ventas is 'Ventas con lo pagado, reembolsado, pendiente, en mora y próximo vencimiento.';

  -- Una vista nueva nace con los permisos de fábrica del proyecto: se dejan solo los de siempre
  revoke all on public.v_reportes_dia, public.v_ventas from public, anon, authenticated;
  grant select on public.v_reportes_dia, public.v_ventas to authenticated;
end $$;
comment on function interno.rehacer_vistas is 'Rehace v_ventas y v_reportes_dia para que traigan las columnas nuevas.';
revoke all on function interno.rehacer_vistas() from public, anon, authenticated;
