-- =====================================================================
-- 1/5 · Esquema: tipos, tablas, vistas y auditoría
-- Zona horaria, moneda y teléfonos salen de la migración 0/5 (cliente.json).
-- Regla de oro: la plata y los estados (ventas, cobros, reembolsos, llamadas,
-- etapas de contacto) se cambian SOLO con las funciones fn_ (archivo 2/5).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.rol_usuario as enum ('dueno', 'director', 'sistemas', 'closer', 'setter', 'entrega');
comment on type public.rol_usuario is 'Qué puede hacer cada rol está en permisos_rol. Un rol sin fila ahí no se usa en este CRM.';

create type public.etapa_contacto as enum ('nuevo', 'conversacion', 'agendado', 'llamada', 'cliente', 'perdido', 'no_califica');
comment on type public.etapa_contacto is 'Embudo: nuevo (recién llegó) → conversacion (setting) → agendado → llamada (asistió) → cliente. Laterales: perdido, no_califica.';

create type public.fuente_contacto as enum ('instagram', 'whatsapp', 'tiktok', 'youtube', 'facebook', 'web', 'anuncio', 'referido', 'evento', 'calendly', 'otro');
create type public.estado_llamada as enum ('agendada', 'asistio', 'no_show', 'cancelada', 'reagendada');
create type public.resultado_llamada as enum ('venta', 'seguimiento', 'no_compra', 'no_califica');
create type public.fuente_llamada as enum ('manual', 'calendly');
create type public.plan_pago as enum ('unico', 'cuotas');
create type public.estado_venta as enum ('activa', 'pagada', 'cancelada', 'reembolsada');
create type public.estado_cobro as enum ('pendiente', 'pagado', 'anulado');
create type public.medio_pago as enum ('transferencia', 'tarjeta', 'billetera', 'whop', 'stripe', 'paypal', 'mercadopago', 'hotmart', 'efectivo', 'otro');
create type public.base_comision as enum ('todo', 'closer', 'setter');
comment on type public.base_comision is 'Sobre qué se paga: todo lo cobrado, o solo las ventas donde la persona fue closer o setter.';

-- ---------------------------------------------------------------------
-- Utilidades de fecha y contexto
-- ---------------------------------------------------------------------
create function public.hoy_local() returns date
language sql stable set search_path = public, pg_temp
as $$ select (now() at time zone public.zona_horaria())::date $$;
comment on function public.hoy_local() is 'La fecha de hoy en la zona horaria del negocio.';

create function interno.via() returns text
language sql stable set search_path = public, pg_temp
as $$ select coalesce(nullif(current_setting('app.via', true), ''), 'web') $$;

create function interno.mes_de(p_fecha date) returns date
language sql immutable set search_path = public, pg_temp
as $$ select date_trunc('month', p_fecha)::date $$;

-- ---------------------------------------------------------------------
-- Usuarios del CRM
-- ---------------------------------------------------------------------
create table public.permisos_rol (
  rol        public.rol_usuario primary key,
  ve_plata   boolean not null,
  opera      boolean not null,
  cobra      boolean not null,
  administra boolean not null,
  check (rol <> 'dueno' or (ve_plata and opera and cobra and administra)),
  check (not cobra or (ve_plata and opera)),
  check (not administra or ve_plata)
);
comment on table public.permisos_rol is 'Qué puede hacer cada rol. ve_plata: ventas, cobros, caja e historial. opera: contactos, llamadas y cierre del día. cobra: ventas, pagos, reembolsos. administra: usuarios, comisión, cierre de mes. Se cambia solo con una migración.';
insert into public.permisos_rol (rol, ve_plata, opera, cobra, administra)
select r.key::public.rol_usuario, (r.value ->> 've_plata')::boolean, (r.value ->> 'opera')::boolean,
       (r.value ->> 'cobra')::boolean, (r.value ->> 'administra')::boolean
from jsonb_each(interno.permisos_iniciales()) r;

create table public.perfiles (
  id         uuid primary key references auth.users (id),
  email      text not null unique,
  nombre     text not null check (length(trim(nombre)) > 0),
  rol        public.rol_usuario not null references public.permisos_rol (rol),
  activo     boolean not null default true,
  creado_el  timestamptz not null default now()
);
comment on table public.perfiles is 'Las personas que usan el CRM y su rol. Se crean con la invitación de Ajustes.';

-- Permisos: todo pregunta aquí, y aquí se lee permisos_rol
create function public.mi_rol() returns public.rol_usuario
language sql stable security definer set search_path = public, pg_temp
as $$ select rol from perfiles where id = auth.uid() and activo $$;
comment on function public.mi_rol() is 'Rol de quien está usando el CRM (vacío si no tiene acceso).';

create function public.es_miembro() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select public.mi_rol() is not null $$;
comment on function public.es_miembro() is 'Tiene acceso al CRM: ve contactos, llamadas y cierres del día.';

create function interno.mis_capacidades() returns public.permisos_rol
language sql stable security definer set search_path = public, pg_temp
as $$ select r.* from permisos_rol r where r.rol = public.mi_rol() $$;

create function public.ve_plata() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((interno.mis_capacidades()).ve_plata, false) $$;
comment on function public.ve_plata() is 'Ve ventas, cobros, reembolsos, caja, comisiones de todos e historial.';

create function public.puede_operar() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((interno.mis_capacidades()).opera, false) $$;
comment on function public.puede_operar() is 'Crea contactos, agenda llamadas, carga resultados y el cierre del día.';

create function public.puede_cobrar() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((interno.mis_capacidades()).cobra, false) $$;
comment on function public.puede_cobrar() is 'Crea ventas, registra pagos, comprobantes, reembolsos y cancelaciones.';

create function public.es_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((interno.mis_capacidades()).administra, false) $$;
comment on function public.es_admin() is 'Ajustes: usuarios, roles, comisión, cierre de mes y claves de otros.';

create function public.mis_permisos() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$ select to_jsonb(interno.mis_capacidades()) $$;
comment on function public.mis_permisos() is 'Rol y permisos de quien está usando el CRM (vacío si no tiene acceso).';

create function interno.exigir(p_ok boolean, p_mensaje text) returns void
language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if not coalesce(p_ok, false) then
    raise exception '%', p_mensaje using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Ajustes generales y comisiones
-- ---------------------------------------------------------------------
create table public.ajustes (
  id             smallint primary key default 1 check (id = 1),
  nombre_marca   text not null check (length(trim(nombre_marca)) > 0),
  zona_horaria   text not null default public.zona_horaria(),
  moneda         text not null default public.moneda(),
  actualizado_el timestamptz not null default now()
);
insert into public.ajustes (id, nombre_marca) values (1, interno.marca_inicial());
comment on table public.ajustes is 'Datos generales (una sola fila).';

create table public.reglas_comision (
  id                   uuid primary key default gen_random_uuid(),
  beneficiario_id      uuid not null references public.perfiles (id),
  sobre                public.base_comision not null default 'todo',
  pct                  numeric(5, 2) not null check (pct >= 0 and pct <= 100),
  descuenta_reembolsos boolean not null default true,
  vigente_desde        date not null,
  nota                 text,
  creado_por           uuid references public.perfiles (id),
  creado_el            timestamptz not null default now(),
  unique (beneficiario_id, sobre, vigente_desde)
);
comment on table public.reglas_comision is 'Comisión sobre lo COBRADO. Rige la regla con la vigente_desde más reciente que no pase la fecha del cobro. Para terminar una comisión se agrega una regla con 0 %.';
comment on column public.reglas_comision.sobre is 'todo: todo lo cobrado. closer / setter: solo las ventas donde esa persona fue closer o setter. Una persona puede tener una de cada una.';
comment on column public.reglas_comision.descuenta_reembolsos is 'Si es verdadero, cada reembolso resta el mismo porcentaje en el mes del reembolso.';

create table public.meses_cerrados (
  mes        date primary key check (mes = date_trunc('month', mes)::date),
  nota       text,
  cerrado_por uuid references public.perfiles (id),
  cerrado_el timestamptz not null default now()
);
comment on table public.meses_cerrados is 'Meses con la caja cerrada: no se registran ni anulan pagos o reembolsos con fecha en ellos.';

-- ---------------------------------------------------------------------
-- Contactos y embudo
-- ---------------------------------------------------------------------
create table public.contactos (
  id                uuid primary key default gen_random_uuid(),
  nombre            text not null check (length(trim(nombre)) > 0),
  instagram         text check (instagram ~ '^[a-z0-9._]{1,30}$'),
  telefono          text check (telefono ~ '^\+?[0-9]{6,15}$'),
  email             text check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  pais              text,
  interes           text,
  fuente            public.fuente_contacto not null default 'otro',
  etapa             public.etapa_contacto not null default 'nuevo',
  etapa_cambiada_el timestamptz not null default now(),
  responsable_id    uuid references public.perfiles (id),
  notas             text,
  creado_por        uuid references public.perfiles (id),
  creado_el         timestamptz not null default now(),
  actualizado_el    timestamptz not null default now()
);
do $$ begin
  execute format('alter table public.contactos alter column fuente set default %L', interno.fuente_principal());
end $$;
create unique index contactos_instagram_unico on public.contactos (instagram) where instagram is not null;
create unique index contactos_email_unico on public.contactos (email) where email is not null;
create index contactos_etapa on public.contactos (etapa);
comment on table public.contactos is 'Cada persona interesada. La etapa se mueve sola con las funciones (agendar, resultado, venta) o con fn_marcar_contacto.';
comment on column public.contactos.instagram is 'Usuario de Instagram sin @, en minúsculas.';
comment on column public.contactos.telefono is 'WhatsApp con código de país. A un celular local se le agrega el código del país solo.';
comment on column public.contactos.interes is 'Qué servicio le interesa (texto libre).';

create table public.contactos_calificacion (
  contacto_id           uuid primary key references public.contactos (id) on delete cascade,
  capital_declarado numeric(12, 2) check (capital_declarado >= 0),
  califica              boolean,
  motivo_no_califica    text,
  puntaje               smallint check (puntaje between 0 and 10),
  notas                 text,
  actualizado_por       uuid references public.perfiles (id),
  actualizado_el        timestamptz not null default now(),
  check (califica is distinct from false or length(trim(coalesce(motivo_no_califica, ''))) > 0)
);
comment on table public.contactos_calificacion is 'Calificación del contacto: capital declarado, si califica y por qué no.';

create table public.eventos_contacto (
  id          bigint generated always as identity primary key,
  contacto_id uuid not null references public.contactos (id) on delete cascade,
  tipo        text not null,
  detalle     jsonb not null default '{}'::jsonb,
  ocurrido_el timestamptz not null default now(),
  autor_id    uuid references public.perfiles (id),
  via         text not null default 'web',
  registrado_el timestamptz not null default now()
);
create index eventos_contacto_contacto on public.eventos_contacto (contacto_id, ocurrido_el);
comment on table public.eventos_contacto is 'Línea de tiempo de cada contacto (la escriben las funciones). tipo etapa trae detalle.de y detalle.a.';

create table public.seguimientos (
  id          uuid primary key default gen_random_uuid(),
  contacto_id uuid not null references public.contactos (id) on delete cascade,
  para_el     date,
  nota        text not null check (length(trim(nota)) > 0),
  hecho       boolean not null default false,
  hecho_el    timestamptz,
  autor_id    uuid references public.perfiles (id) default auth.uid(),
  creado_el   timestamptz not null default now()
);
create index seguimientos_pendientes on public.seguimientos (para_el) where not hecho;
comment on table public.seguimientos is 'Notas y recordatorios por contacto (para_el = cuándo volver a escribirle).';

-- ---------------------------------------------------------------------
-- Llamadas
-- ---------------------------------------------------------------------
create table public.llamadas (
  id                    uuid primary key default gen_random_uuid(),
  contacto_id           uuid not null references public.contactos (id),
  inicio                timestamptz not null,
  duracion_min          integer not null default 45 check (duracion_min between 5 and 480),
  estado                public.estado_llamada not null default 'agendada',
  agendada_el           timestamptz not null default now(),
  reagendada_a          uuid references public.llamadas (id) deferrable initially deferred,
  reagendada_de         uuid references public.llamadas (id),
  closer_id             uuid references public.perfiles (id),
  setter_id             uuid references public.perfiles (id),
  fuente                public.fuente_llamada not null default 'manual',
  calendly_evento_uri   text unique,
  calendly_invitado_uri text unique,
  nota_agenda           text,
  resultado             public.resultado_llamada,
  calificado            boolean,
  objecion_principal    text,
  grabacion_url         text check (grabacion_url ~ '^https://[^\s]+$'),
  sena              numeric(12, 2) check (sena >= 0),
  nota_resultado        text,
  resultado_el          timestamptz,
  resultado_por         uuid references public.perfiles (id),
  creado_por            uuid references public.perfiles (id),
  creado_el             timestamptz not null default now(),
  check (estado <> 'reagendada' or reagendada_a is not null),
  check ((estado = 'asistio') = (resultado is not null))
);
create index llamadas_inicio on public.llamadas (inicio);
create index llamadas_contacto on public.llamadas (contacto_id);
create unique index llamadas_una_agendada on public.llamadas (contacto_id) where estado = 'agendada';
comment on table public.llamadas is 'Llamadas de venta. Se agendan, reagendan y cierran solo con funciones fn_.';
comment on column public.llamadas.agendada_el is 'Cuándo la persona reservó (no cuándo es la llamada).';
comment on column public.llamadas.grabacion_url is 'Link de la grabación en Fathom.';
comment on column public.llamadas.sena is 'Seña acordada en la llamada. La plata cuenta recién cuando se registra como cobro de la venta.';

-- ---------------------------------------------------------------------
-- Ventas, cobros, comprobantes y reembolsos
-- ---------------------------------------------------------------------
create table public.ventas (
  id                 uuid primary key default gen_random_uuid(),
  contacto_id        uuid not null references public.contactos (id),
  llamada_id         uuid references public.llamadas (id),
  servicio           text not null check (length(trim(servicio)) > 0),
  precio_pactado     numeric(12, 2) not null check (precio_pactado > 0),
  moneda             text not null default public.moneda() check (moneda = public.moneda()),
  plan_pago          public.plan_pago not null,
  n_cuotas           integer not null check (n_cuotas between 1 and 36),
  closer_id          uuid references public.perfiles (id),
  setter_id          uuid references public.perfiles (id),
  estado             public.estado_venta not null default 'activa',
  fecha_cierre       date not null,
  nota               text,
  cancelada_el       timestamptz,
  cancelada_por      uuid references public.perfiles (id),
  motivo_cancelacion text,
  creado_por         uuid references public.perfiles (id),
  creado_el          timestamptz not null default now()
);
create index ventas_fecha on public.ventas (fecha_cierre);
create index ventas_contacto on public.ventas (contacto_id);
comment on table public.ventas is 'Cada venta con su precio libre. Se crea con fn_crear_venta, que también crea sus cuotas.';

create table public.cobros (
  id             uuid primary key default gen_random_uuid(),
  venta_id       uuid not null references public.ventas (id),
  n_cuota        integer not null check (n_cuota >= 1),
  monto          numeric(12, 2) not null check (monto > 0),
  vence_el       date not null,
  estado         public.estado_cobro not null default 'pendiente',
  pagado_el      date,
  medio          public.medio_pago,
  referencia     text,
  nota           text,
  registrado_por uuid references public.perfiles (id),
  registrado_el  timestamptz,
  whop_pago_id   text unique,
  creado_el      timestamptz not null default now(),
  unique (venta_id, n_cuota),
  check ((estado = 'pagado') = (pagado_el is not null)),
  check (estado <> 'pagado' or medio is not null)
);
create index cobros_vence on public.cobros (vence_el) where estado = 'pendiente';
create index cobros_pagado on public.cobros (pagado_el) where estado = 'pagado';
comment on table public.cobros is 'Cuotas de cada venta. Cash cobrado = cuotas pagadas (por fecha de pago). En mora = pendiente con vencimiento antes de hoy.';
comment on column public.cobros.whop_pago_id is 'Para cuando cobren por Whop (todavía no se usa).';

create table public.comprobantes (
  id             uuid primary key default gen_random_uuid(),
  cobro_id       uuid not null references public.cobros (id),
  ruta           text not null unique,
  nombre_archivo text,
  tipo_mime      text,
  nota           text,
  subido_por     uuid references public.perfiles (id),
  subido_el      timestamptz not null default now()
);
comment on table public.comprobantes is 'Foto o PDF del pago. El archivo vive en el bucket privado «comprobantes» en la carpeta del cobro.';

create table public.reembolsos (
  id             uuid primary key default gen_random_uuid(),
  venta_id       uuid not null references public.ventas (id),
  monto          numeric(12, 2) not null check (monto > 0),
  fecha          date not null,
  motivo         text not null check (length(trim(motivo)) > 0),
  medio          public.medio_pago not null default 'transferencia',
  registrado_por uuid references public.perfiles (id),
  registrado_el  timestamptz not null default now()
);
create index reembolsos_fecha on public.reembolsos (fecha);
comment on table public.reembolsos is 'Plata devuelta. Resta del cash del mes del reembolso (y de la comisión si la regla lo dice).';

-- ---------------------------------------------------------------------
-- Cierre del día del setter
-- ---------------------------------------------------------------------
create table public.reportes_dia (
  id                    uuid primary key default gen_random_uuid(),
  fecha                 date not null,
  setter_id             uuid not null references public.perfiles (id),
  conversaciones_nuevas integer not null default 0 check (conversaciones_nuevas between 0 and 10000),
  follow_ups            integer not null default 0 check (follow_ups between 0 and 10000),
  calendarios_enviados  integer not null default 0 check (calendarios_enviados between 0 and 10000),
  nota                  text,
  guardado_por          uuid references public.perfiles (id),
  guardado_el           timestamptz not null default now(),
  unique (fecha, setter_id)
);
comment on table public.reportes_dia is 'Reporte diario del setter: conversaciones nuevas, follow-ups, calendarios enviados y nota.';

-- ---------------------------------------------------------------------
-- Conector de Claude Code
-- ---------------------------------------------------------------------
create table public.claves_conector (
  id            uuid primary key default gen_random_uuid(),
  perfil_id     uuid not null references public.perfiles (id),
  nombre        text not null,
  prefijo       text not null,
  creada_el     timestamptz not null default now(),
  vence_el      timestamptz not null,
  revocada_el   timestamptz,
  revocada_por  uuid references public.perfiles (id),
  ultimo_uso_el timestamptz
);
comment on table public.claves_conector is 'Claves personales del conector de Claude Code. La clave completa se muestra una sola vez; aquí solo queda el prefijo.';

create table interno.claves_hash (
  clave_id uuid primary key references public.claves_conector (id) on delete cascade,
  hash     text not null unique
);

-- ---------------------------------------------------------------------
-- Calendly (registro de avisos recibidos)
-- ---------------------------------------------------------------------
create table public.calendly_eventos (
  id          bigint generated always as identity primary key,
  evento      text not null,
  invitado_uri text,
  payload     jsonb not null,
  resultado   text,
  error       text,
  recibido_el timestamptz not null default now(),
  unique (evento, invitado_uri)
);
comment on table public.calendly_eventos is 'Cada aviso de Calendly que llegó y qué se hizo con él.';

-- ---------------------------------------------------------------------
-- Auditoría (quién cambió qué, desde dónde)
-- ---------------------------------------------------------------------
create table public.auditoria (
  id          bigint generated always as identity primary key,
  tabla       text not null,
  registro_id text,
  accion      text not null,
  antes       jsonb,
  despues     jsonb,
  autor_id    uuid,
  via         text not null,
  ocurrido_el timestamptz not null default now()
);
create index auditoria_tabla on public.auditoria (tabla, registro_id);
create index auditoria_fecha on public.auditoria (ocurrido_el desc);
comment on table public.auditoria is 'Historial de cambios: tabla, fila, antes/después, autor y vía (web, conector, webhook).';

create function interno.auditar() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_antes   jsonb;
  v_despues jsonb;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_antes := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_despues := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_antes = v_despues then return null; end if;
  insert into public.auditoria (tabla, registro_id, accion, antes, despues, autor_id, via)
  values (
    tg_table_name,
    coalesce(v_despues ->> 'id', v_antes ->> 'id', v_despues ->> 'rol', v_antes ->> 'rol', v_despues ->> 'mes', v_antes ->> 'mes',
             v_despues ->> 'contacto_id', v_antes ->> 'contacto_id'),
    lower(tg_op), v_antes, v_despues, auth.uid(), interno.via()
  );
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['perfiles', 'permisos_rol', 'ajustes', 'reglas_comision', 'meses_cerrados', 'contactos',
                           'contactos_calificacion', 'llamadas', 'ventas', 'cobros', 'comprobantes',
                           'reembolsos', 'reportes_dia', 'claves_conector', 'seguimientos']
  loop
    execute format('create trigger auditar after insert or update or delete on public.%I
                    for each row execute function interno.auditar()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Normalización de contactos
-- ---------------------------------------------------------------------
create function interno.normalizar_ig(p text) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select nullif(
    lower(regexp_replace(regexp_replace(regexp_replace(trim(coalesce(p, '')),
      '^(https?://)?(www\.)?instagram\.com/', '', 'i'), '[/?#].*$', ''), '^@+', '')),
    '')
$$;

create function interno.normalizar_email(p text) returns text
language sql immutable set search_path = public, pg_temp
as $$ select nullif(lower(trim(coalesce(p, ''))), '') $$;

create function interno.normalizar_telefono(p text) returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare v text := regexp_replace(coalesce(p, ''), '[^0-9+]', '', 'g');
begin
  if v = '' then return null; end if;
  v := left(v, 1) || replace(substr(v, 2), '+', '');
  if v ~ '^00[0-9]+$' then v := '+' || substr(v, 3); end if;
  -- Celular local sin código de país, o con el código pero sin el +
  if v ~ interno.celular_local() then
    v := interno.prefijo_telefono() || v;
  elsif v like ltrim(interno.prefijo_telefono(), '+') || '%'
        and substr(v, length(interno.prefijo_telefono())) ~ interno.celular_local() then
    v := '+' || v;
  end if;
  return v;
end $$;

create function interno.contactos_normalizar() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  new.instagram := interno.normalizar_ig(new.instagram);
  new.email     := interno.normalizar_email(new.email);
  new.telefono  := interno.normalizar_telefono(new.telefono);
  new.nombre    := trim(new.nombre);
  if tg_op = 'INSERT' then
    new.pais := coalesce(new.pais, interno.pais());
    new.creado_por := coalesce(new.creado_por, (select id from public.perfiles where id = auth.uid()));
  else
    new.actualizado_el := now();
  end if;
  return new;
end $$;
create trigger normalizar before insert or update on public.contactos
  for each row execute function interno.contactos_normalizar();

create function interno.evento(p_contacto uuid, p_tipo text, p_detalle jsonb default '{}'::jsonb,
                               p_ocurrido timestamptz default null) returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into public.eventos_contacto (contacto_id, tipo, detalle, ocurrido_el, autor_id, via)
  values (p_contacto, p_tipo, coalesce(p_detalle, '{}'::jsonb), coalesce(p_ocurrido, now()),
          (select id from public.perfiles where id = auth.uid()), interno.via());
$$;

create function interno.contacto_creado() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform interno.evento(new.id, 'creado', jsonb_build_object('etapa', new.etapa, 'fuente', new.fuente), new.creado_el);
  return null;
end $$;
create trigger evento_creado after insert on public.contactos
  for each row execute function interno.contacto_creado();

-- ---------------------------------------------------------------------
-- Vistas (respetan los permisos de quien consulta)
-- ---------------------------------------------------------------------
create view public.v_hitos_contacto with (security_invoker = true) as
select
  c.id as contacto_id,
  c.creado_el,
  min(e.ocurrido_el) filter (where e.detalle ->> 'a' = 'conversacion') as conversacion_el,
  min(e.ocurrido_el) filter (where e.detalle ->> 'a' = 'agendado')     as agendado_el,
  min(e.ocurrido_el) filter (where e.detalle ->> 'a' = 'llamada')      as llamada_el,
  min(e.ocurrido_el) filter (where e.detalle ->> 'a' = 'cliente')      as cliente_el,
  max(e.ocurrido_el) filter (where e.detalle ->> 'a' = 'perdido')      as perdido_el,
  max(e.ocurrido_el) filter (where e.detalle ->> 'a' = 'no_califica')  as no_califica_el
from public.contactos c
left join public.eventos_contacto e on e.contacto_id = c.id and e.tipo = 'etapa'
group by c.id, c.creado_el;
comment on view public.v_hitos_contacto is 'Fecha en que cada contacto llegó por primera vez a cada etapa (vacío = nunca o SIN DATO).';

create view public.v_contactos with (security_invoker = true) as
select
  c.*,
  h.conversacion_el, h.agendado_el, h.llamada_el, h.cliente_el, h.perdido_el, h.no_califica_el,
  q.capital_declarado, q.califica, q.motivo_no_califica, q.puntaje,
  (select min(l.inicio) from public.llamadas l where l.contacto_id = c.id and l.estado = 'agendada') as proxima_llamada,
  (select count(*) from public.llamadas l where l.contacto_id = c.id and l.estado <> 'reagendada') as n_llamadas,
  case when public.ve_plata() then (select count(*) from public.ventas v where v.contacto_id = c.id and v.estado in ('activa', 'pagada')) end as n_ventas_vigentes,
  r.nombre as responsable_nombre
from public.contactos c
left join public.v_hitos_contacto h on h.contacto_id = c.id
left join public.contactos_calificacion q on q.contacto_id = c.id
left join public.perfiles r on r.id = c.responsable_id;
comment on view public.v_contactos is 'Contactos con sus hitos, calificación, próxima llamada y ventas vigentes (vacío para quien no ve la plata).';

create function public.llamada_tiene_venta(p_llamada_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.es_miembro() and exists (select 1 from ventas v where v.llamada_id = p_llamada_id and v.estado <> 'cancelada')
$$;
comment on function public.llamada_tiene_venta(uuid) is 'Si la llamada ya tiene una venta registrada (sin mostrar montos).';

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

create view public.v_cobros with (security_invoker = true) as
select
  co.*,
  v.contacto_id, v.servicio, v.estado as venta_estado, v.n_cuotas, v.precio_pactado,
  c.nombre as contacto_nombre, c.telefono,
  (co.estado = 'pendiente' and co.vence_el < public.hoy_local()) as en_mora,
  case when co.estado = 'pendiente' and co.vence_el < public.hoy_local()
       then public.hoy_local() - co.vence_el end as dias_mora,
  (select count(*) from public.comprobantes cp where cp.cobro_id = co.id) as n_comprobantes
from public.cobros co
join public.ventas v on v.id = co.venta_id
join public.contactos c on c.id = v.contacto_id;
comment on view public.v_cobros is 'Cuotas con su venta, contacto, si están en mora y cuántos comprobantes tienen.';

create view public.v_reembolsos with (security_invoker = true) as
select r.*, v.servicio, v.contacto_id, c.nombre as contacto_nombre
from public.reembolsos r
join public.ventas v on v.id = r.venta_id
join public.contactos c on c.id = v.contacto_id;
comment on view public.v_reembolsos is 'Reembolsos con su venta y contacto.';

create view public.v_reportes_dia with (security_invoker = true) as
select r.*, p.nombre as setter_nombre
from public.reportes_dia r join public.perfiles p on p.id = r.setter_id;
comment on view public.v_reportes_dia is 'Cierres del día con el nombre del setter.';
