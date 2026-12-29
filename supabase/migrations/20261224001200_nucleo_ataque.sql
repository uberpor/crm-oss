-- =====================================================================
-- Núcleo común · Lo que encontró el ataque a la copia local (24/12/2026; detalle en ATAQUE.md)
-- Cada función es la última versión publicada con solo el cambio que dice su título. No toca datos ya guardados.
-- Lo que cambia quién puede qué, o cómo se cuenta la plata, lo decidió Nicolás el 24/12/2026 y dice «Decisión».
-- Pruebas: tests/db/19_ataque.test.js y tests/db/20_decisiones.test.js.
-- =====================================================================

-- Decisión: nadie da un rol, ni crea un enlace de acceso, con más permisos que los suyos. Un «sistemas» que no cobra podía
-- entrar con el enlace de la dueña o de un director. Sin nadie que llame (los scripts con la clave de la base) no hay freno.
create function interno.exigir_alcance(p_quien uuid, p_rol public.rol_usuario) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_yo public.permisos_rol;
  v_el public.permisos_rol;
begin
  if p_quien is null then return; end if;
  select r.* into v_yo from public.perfiles p join public.permisos_rol r on r.rol = p.rol where p.id = p_quien and p.activo;
  if not found then raise exception 'No tienes acceso al CRM.' using errcode = '42501'; end if;
  select * into v_el from public.permisos_rol where rol = p_rol;
  if p_rol = 'dueno' and v_yo.rol <> 'dueno' and exists (select 1 from public.perfiles where rol = 'dueno' and activo) then
    raise exception 'Solo un dueño puede nombrar o cambiar a otro dueño, o crear su enlace de acceso.' using errcode = '42501';
  end if;
  if (v_el.ve_plata and not v_yo.ve_plata) or (v_el.opera and not v_yo.opera)
     or (v_el.cobra and not v_yo.cobra) or (v_el.administra and not v_yo.administra) then
    raise exception 'Ese rol tiene permisos que el tuyo no tiene. Pídeselo a un dueño.' using errcode = '42501';
  end if;
end $$;
revoke all on function interno.exigir_alcance(uuid, public.rol_usuario) from public, anon, authenticated;

create or replace function public.fn_cambiar_rol(p_perfil_id uuid, p_rol public.rol_usuario)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_p public.perfiles;
begin
  perform interno.exigir(public.es_admin(), 'Solo un administrador cambia roles.');
  if p_perfil_id = auth.uid() then raise exception 'No puedes cambiar tu propio rol; pídeselo a otro administrador.'; end if;
  if not exists (select 1 from public.permisos_rol where rol = p_rol) then raise exception 'Ese rol no se usa en este CRM.'; end if;
  select * into v_p from public.perfiles where id = p_perfil_id for update;
  if not found then raise exception 'El usuario no existe.'; end if;
  if v_p.rol = 'dueno' then perform interno.exigir_dueno_para_dueno(); end if;
  perform interno.exigir_alcance(auth.uid(), p_rol);
  if v_p.rol = 'dueno' and p_rol <> 'dueno' then perform interno.exigir_queda_dueno(p_perfil_id); end if;
  update public.perfiles set rol = p_rol where id = p_perfil_id;
end $$;

-- 1) Usuarios: dar de alta no puede cambiar a alguien que ya está (bajaba a la dueña de rol o reactivaba a un desactivado)
create or replace function interno.crear_perfil(p_id uuid, p_email text, p_nombre text, p_rol rol_usuario) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if coalesce(trim(p_nombre), '') = '' then raise exception 'Falta el nombre.'; end if;
  if not exists (select 1 from public.permisos_rol where rol = p_rol) then raise exception 'Ese rol no se usa en este CRM.'; end if;
  -- Quien usa la web cambia roles en Ajustes → Usuarios, que tiene sus propios frenos. El script crear-usuario.mjs sí repite.
  if auth.uid() is not null and exists (select 1 from public.perfiles where id = p_id) then
    raise exception 'Esa persona ya tiene usuario: cámbiala en Ajustes → Usuarios.';
  end if;
  perform interno.exigir_alcance(auth.uid(), p_rol);
  insert into public.perfiles (id, email, nombre, rol)
  values (p_id, interno.normalizar_email(p_email), trim(p_nombre), p_rol)
  on conflict (id) do update set nombre = excluded.nombre, rol = excluded.rol, activo = true;
end $$;

-- Cada enlace de acceso queda en el historial: quién lo creó y para quién
create function interno.anotar_enlace(p_quien uuid, p_para uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into public.auditoria (tabla, registro_id, accion, autor_id, via)
  select 'perfiles', p.id::text, 'enlace de acceso creado para ' || p.nombre, p_quien, 'web' from public.perfiles p where p.id = p_para;
  if not found then raise exception 'El usuario no existe.'; end if;
end $$;
revoke all on function interno.anotar_enlace(uuid, uuid) from public, anon, authenticated;

-- 2) Una clave del conector no crea otras claves: si se filtra una, revocarla alcanza
create or replace function public.fn_crear_clave(p_nombre text default 'Claude Code'::text, p_dias integer default 90) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_clave text := interno.prefijo_clave() || '_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_id uuid;
  v_vence timestamptz;
begin
  perform interno.exigir(public.es_miembro(), 'No tienes acceso al CRM.');
  if interno.via() = 'conector' then raise exception 'Las claves del conector se crean en la web, no con otra clave.'; end if;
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

-- 3) Grabaciones ajenas a ventas: su título, link e invitados tampoco quedan en el historial
create or replace function interno.auditar() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_antes   jsonb;
  v_despues jsonb;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_antes := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_despues := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_antes = v_despues then return null; end if;
  if tg_table_name = 'grabaciones_fathom' then
    v_antes := v_antes - array['titulo', 'url', 'invitados'];
    v_despues := v_despues - array['titulo', 'url', 'invitados'];
  end if;
  insert into public.auditoria (tabla, registro_id, accion, antes, despues, autor_id, via)
  values (
    tg_table_name,
    coalesce(v_despues ->> 'id', v_antes ->> 'id', v_despues ->> 'rol', v_antes ->> 'rol', v_despues ->> 'mes', v_antes ->> 'mes',
             v_despues ->> 'contacto_id', v_antes ->> 'contacto_id'),
    lower(tg_op), v_antes, v_despues, auth.uid(), interno.via()
  );
  return null;
end $$;

-- Decisión: al devolver se descuenta el porcentaje que se pagó al cobrar, no el de hoy (10 % al cobrar y 20 % al devolver dejaba
-- la comisión en contra). Los reembolsos de antes siguen como estaban, para no mover meses ya pagados: por eso la columna.
alter table public.reembolsos add column comision_del_cobro boolean not null default false;
comment on column public.reembolsos.comision_del_cobro is 'Verdadero: descuenta de la comisión el % que se pagó al cobrar esa venta. Falso (reembolsos anteriores al cambio): el % vigente el día del reembolso.';
create or replace function public.fn_comision(p_desde date default null, p_hasta date default null)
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
    select b.id, b.base, 'cobro' as tipo, propio.monto_comisionable(v.id, c.monto) as monto, x.pct, x.descuenta
    from b
    join public.cobros c on c.estado = 'pagado' and c.pagado_el between v_desde and v_hasta
    join public.ventas v on v.id = c.venta_id
      and (b.base = 'todo' or (b.base = 'closer' and v.closer_id = b.id) or (b.base = 'setter' and v.setter_id = b.id))
    cross join lateral interno.pct_comision(b.id, b.base, c.pagado_el) x
    union all
    select b.id, b.base, 'reembolso', propio.monto_comisionable(v.id, r.monto), coalesce(al_cobrar.pct, x.pct), x.descuenta
    from b
    join public.reembolsos r on r.fecha between v_desde and v_hasta
    join public.ventas v on v.id = r.venta_id
      and (b.base = 'todo' or (b.base = 'closer' and v.closer_id = b.id) or (b.base = 'setter' and v.setter_id = b.id))
    cross join lateral interno.pct_comision(b.id, b.base, r.fecha) x
    -- Lo que se pagó por esa venta hasta ese día. Con cuotas cobradas a distinto %, el promedio según cuánto pesa cada una
    left join lateral (
      select sum(c.monto * coalesce(y.pct, 0)) / sum(c.monto) as pct
      from public.cobros c cross join lateral interno.pct_comision(b.id, b.base, c.pagado_el) y
      where r.comision_del_cobro and c.venta_id = v.id and c.estado = 'pagado' and c.pagado_el <= r.fecha
    ) al_cobrar on true
  ),
  suma as (
    select b.id, b.base,
      round(coalesce(sum(m.monto) filter (where m.tipo = 'cobro'), 0), interno.decimales()) as cob,
      round(coalesce(sum(m.monto) filter (where m.tipo = 'reembolso'), 0), interno.decimales()) as ree,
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
comment on function public.fn_comision is 'Comisión por persona entre dos fechas (por defecto el mes actual): % de lo cobrado (todo, o solo sus ventas como closer o setter) menos lo reembolsado, al % que se pagó al cobrar, si la regla lo descuenta. Si este CRM comisiona sobre menos que el total (propio.monto_comisionable), «cobrado» y «reembolsado» ya vienen así. Quien no ve la plata solo ve la suya.';

-- 4) Reembolsos: devolver lo cobrado de una venta cancelada no la vuelve a contar como venta, ni mueve otra vez al contacto.
--    Además, la fecha no puede ser anterior al primer pago y el mismo reembolso no entra dos veces seguidas.
create or replace function public.fn_registrar_reembolso(p_venta_id uuid, p_monto numeric, p_motivo text, p_fecha date default NULL::date, p_medio medio_pago default 'transferencia'::medio_pago) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_v public.ventas;
  v_fecha date := coalesce(p_fecha, public.hoy_local());
  v_pagado numeric;
  v_reemb numeric;
  v_primer_pago date;
  v_id uuid;
begin
  perform interno.exigir(public.puede_cobrar(), 'No tienes permiso para registrar reembolsos.');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe el motivo del reembolso.'; end if;
  select * into v_v from public.ventas where id = p_venta_id for update;
  if not found then raise exception 'La venta no existe.'; end if;
  perform interno.validar_monto(p_monto, 'el monto del reembolso');
  if v_fecha > public.hoy_local() then raise exception 'La fecha del reembolso no puede ser futura.'; end if;
  perform interno.exigir_mes_abierto(v_fecha);
  select coalesce(sum(monto), 0), min(pagado_el) into v_pagado, v_primer_pago from public.cobros where venta_id = p_venta_id and estado = 'pagado';
  select coalesce(sum(monto), 0) into v_reemb from public.reembolsos where venta_id = p_venta_id;
  if p_monto > v_pagado - v_reemb then
    raise exception 'Solo se puede devolver hasta % (lo cobrado menos lo ya devuelto).',
      interno.plata(v_pagado - v_reemb);
  end if;
  if v_fecha < v_primer_pago then
    raise exception 'La fecha del reembolso no puede ser anterior al primer pago (%).', to_char(v_primer_pago, 'DD/MM/YYYY');
  end if;
  if exists (select 1 from public.reembolsos where venta_id = p_venta_id and monto = p_monto and fecha = v_fecha
               and registrado_el > now() - interval '2 minutes') then
    raise exception 'Ese reembolso ya quedó registrado hace un momento. Si son dos iguales, espera dos minutos y registra el otro.';
  end if;

  insert into public.reembolsos (venta_id, monto, fecha, motivo, medio, registrado_por, comision_del_cobro)
  values (p_venta_id, p_monto, v_fecha, trim(p_motivo), coalesce(p_medio, 'transferencia'),
          (select id from public.perfiles where id = auth.uid()), true)
  returning id into v_id;

  if v_reemb + p_monto = v_pagado and v_v.estado <> 'cancelada' then
    update public.ventas set estado = 'reembolsada' where id = p_venta_id;
    update public.cobros set estado = 'anulado',
      nota = coalesce(nota || ' · ', '') || 'Anulada por reembolso total'
    where venta_id = p_venta_id and estado = 'pendiente';
    perform interno.contacto_sin_venta(v_v.contacto_id, 'Reembolso total'); -- el motivo, solo en el evento «reembolso»: este lo lee todo el equipo
  end if;
  perform interno.evento(v_v.contacto_id, 'reembolso', jsonb_build_object(
    'venta_id', p_venta_id, 'reembolso_id', v_id, 'monto', p_monto, 'motivo', trim(p_motivo)));
  return v_id;
end $$;

-- Decisión: setter y closer no ven por qué se canceló o se devolvió. El cambio de etapa lo lee todo el equipo, así que dice solo
-- qué pasó; el motivo completo sigue en la venta y en el evento de plata. Lo que ya estaba escrito no cambia.
create or replace function public.fn_cancelar_venta(p_venta_id uuid, p_motivo text)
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
  perform interno.contacto_sin_venta(v_v.contacto_id, 'Venta cancelada');
end $$;

-- 5) Ventas: una cuota «ya pagada» lleva una fecha creíble (la misma regla que al registrar un pago) y la misma venta no entra
--    dos veces seguidas (dos pestañas, dos personas o un reintento). El contacto está bloqueado, así que la segunda ve a la primera.
--    Decisión: un mes cerrado tampoco acepta ventas nuevas (cambiaban su contratado). Para cargar una olvidada, se reabre.
create or replace function public.fn_crear_venta(p_contacto_id uuid, p_servicio text, p_precio_pactado numeric, p_cuotas jsonb default NULL::jsonb, p_fecha_cierre date default NULL::date, p_llamada_id uuid default NULL::uuid, p_closer_id uuid default NULL::uuid, p_setter_id uuid default NULL::uuid, p_nota text default NULL::text) returns uuid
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
  perform interno.exigir_mes_abierto(v_fecha);

  if exists (select 1 from public.ventas where contacto_id = p_contacto_id and servicio = trim(p_servicio) and precio_pactado = p_precio_pactado
               and fecha_cierre = v_fecha and estado <> 'cancelada' and creado_el > now() - interval '2 minutes') then
    raise exception 'Esa venta ya quedó registrada hace un momento. Si son dos iguales, espera dos minutos y registra la otra.';
  end if;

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
      if v_pagado_el < v_fecha - 60 then raise exception 'La cuota % figura pagada más de 60 días antes del cierre.', v_i; end if;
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

-- El mes se reabre en Caja, no en Ajustes
create or replace function interno.exigir_mes_abierto(p_fecha date) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.meses_cerrados where mes = interno.mes_de(p_fecha)) then
    raise exception 'El mes % está cerrado: no se puede registrar ni cambiar plata con esa fecha. Pide que lo reabran en Caja → Cierre de mes.',
      to_char(p_fecha, 'MM/YYYY');
  end if;
end $$;

-- 6) Reservas (Calendly y Cal.com): un dato raro no puede tirar la reserva
-- Lo que alguien escribe cuando no tiene Instagram («No», «N/A», «ninguno») no es un usuario: unía a personas distintas
create function interno.ig_de_respuesta(p text) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select case when lower(trim(coalesce(p, ''))) !~ '^@?(n/?a|n\.a|no|nop|nope|s[ií]|ninguno|ninguna|nada|none|null|x+|ig|instagram|no[._ ]?(tengo|uso|aplica)|sin[._ ]?(ig|instagram)|[._-]+)[.! ]*$'
               and x ~ '^[a-z0-9._]{1,30}$' then x end
  from (select interno.normalizar_ig(p)) t (x)
$$;

create function interno.momento(p text) returns timestamptz
language plpgsql stable set search_path = public, pg_temp
as $$
declare v timestamptz;
begin
  v := p::timestamptz;
  return case when isfinite(v) then v end;
exception when others then
  return null;
end $$;

-- Las preguntas siempre como lista ordenada de {question, answer, position}, sin lo que no sirve y con un largo razonable
create function interno.calendly_limpio(p jsonb) returns jsonb
language sql immutable set search_path = public, pg_temp
as $$
  select case when jsonb_typeof(p) is distinct from 'object' then '{}'::jsonb else p || jsonb_build_object('questions_and_answers', coalesce((
    select jsonb_agg(jsonb_build_object('question', left(q ->> 'question', 500), 'answer', left(q ->> 'answer', 5000), 'position', n - 1) order by n)
    from (select q, row_number() over (order by case when q ->> 'position' ~ '^\d{1,4}$' then (q ->> 'position')::int end nulls last, i) as n
          from jsonb_array_elements(case when jsonb_typeof(p -> 'questions_and_answers') = 'array' then p -> 'questions_and_answers' else '[]'::jsonb end)
               with ordinality as x (q, i)
          where jsonb_typeof(q) = 'object') t
    where n <= 60), '[]'::jsonb)) end
$$;
revoke all on function interno.ig_de_respuesta(text), interno.momento(text), interno.calendly_limpio(jsonb) from public, anon, authenticated;

-- Decisión: si alguien reserva otra vez sin cancelar la anterior, vale la hora nueva (antes la segunda no entraba). En la agenda
-- siguen las dos: el aviso de Discord pide cancelar la vieja. Si la anterior ya pasó y no tiene resultado, no se toca.
create or replace function interno.calendly_procesar(p_evento text, p jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_invitado text := p ->> 'uri';
  v_evento_uri text := coalesce(p #>> '{scheduled_event,uri}', p ->> 'event');
  v_inicio timestamptz := (p #>> '{scheduled_event,start_time}')::timestamptz;
  v_fin timestamptz := interno.momento(p #>> '{scheduled_event,end_time}');
  v_creada timestamptz := interno.momento(p ->> 'created_at');
  v_email text := interno.normalizar_email(p ->> 'email');
  v_nombre text := left(coalesce(nullif(trim(p ->> 'name'), ''),
                            nullif(trim(concat_ws(' ', p ->> 'first_name', p ->> 'last_name')), ''), v_email, 'Sin nombre'), 200);
  v_ig text := interno.ig_de_respuesta(interno.calendly_respuesta(p, 'instagram'));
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
  v_agenda text := interno.nombre_agenda(p);
  v_nota text;
  v_res text;
begin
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
        v_nueva := interno.reagendar(v_l.id, v_inicio, 'Reprogramada en ' || v_agenda, v_evento_uri, v_invitado, v_creada);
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
              'Creado por una reserva de ' || v_agenda, v_origen, v_src, v_med, v_cam, v_con, v_ter)
      returning id into v_contacto;
    else
      -- Primer toque: los UTM solo se llenan si el contacto no tenía ninguno
      -- El Instagram de otro contacto no se copia: queda en la nota de la llamada y la reserva entra igual
      update public.contactos c set
        instagram = coalesce(c.instagram, case when not exists (select 1 from public.contactos o where o.instagram = v_ig and o.id <> c.id) then v_ig end),
        telefono = coalesce(telefono, v_tel), email = coalesce(email, v_email),
        origen = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then coalesce(origen, v_origen) else origen end,
        utm_source = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_src else utm_source end,
        utm_medium = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_med else utm_medium end,
        utm_campaign = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_cam else utm_campaign end,
        utm_content = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_con else utm_content end,
        utm_term = case when num_nonnulls(utm_source, utm_medium, utm_campaign, utm_content, utm_term) = 0 then v_ter else utm_term end
      where id = v_contacto;
    end if;

    v_nota := nullif(left(concat_ws(' · ', p #>> '{scheduled_event,name}',
      (select string_agg((q ->> 'question') || ': ' || (q ->> 'answer'), ' · ')
         from jsonb_array_elements(p -> 'questions_and_answers') q)), 10000), '');
    v_creada := least(coalesce(v_creada, now()), v_inicio, now());
    select * into v_l from public.llamadas where contacto_id = v_contacto and estado = 'agendada' and inicio > now() for update;
    if not found then
      v_nueva := interno.agendar(v_contacto, v_inicio, v_nota, v_dur, null, null, v_creada, 'calendly', v_evento_uri, v_invitado, null);
      v_res := 'agendada: ' || v_nueva;
    elsif v_l.calendly_invitado_uri is not null and v_creada < v_l.agendada_el then
      return 'ignorado: ya tiene una reserva hecha después de esta';
    elsif v_l.inicio = v_inicio then
      -- La misma hora: es la misma llamada, y desde ahora sigue a esta reserva
      update public.llamadas set calendly_evento_uri = v_evento_uri, calendly_invitado_uri = v_invitado where id = v_l.id;
      v_res := 'ya estaba agendada a esa hora: ' || v_l.id;
    else
      v_nueva := interno.reagendar(v_l.id, v_inicio, left(concat_ws(' · ', 'Reservó otra vez sin cancelar la anterior', v_nota), 10000),
                                   v_evento_uri, v_invitado, v_creada);
      update public.llamadas set duracion_min = v_dur where id = v_nueva;
      v_res := 'reagendada: ' || v_nueva || ' (reservó otra vez)';
    end if;

    -- La aplicación y su nivel. Nada de esto puede tirar la reserva.
    begin
      perform interno.guardar_aplicacion(v_contacto,
        (select coalesce(jsonb_agg(jsonb_build_object('pregunta', q ->> 'question', 'respuesta', q ->> 'answer')
                                   order by (q ->> 'position')::int nulls last), '[]'::jsonb)
           from jsonb_array_elements(p -> 'questions_and_answers') q),
        'calendly', least(coalesce(v_creada, now()), now()));
    exception when others then
      null;
    end;
    return v_res;

  elsif p_evento = 'invitee.canceled' then
    if p ->> 'rescheduled' = 'true' then
      return 'ignorado: es una reprogramación (llega como reserva nueva)';
    end if;
    select * into v_l from public.llamadas where calendly_invitado_uri = v_invitado for update;
    if not found then return 'ignorado: no encontré esa reserva'; end if;
    if v_l.estado <> 'agendada' then return 'ignorado: la llamada ya estaba ' || v_l.estado; end if;
    update public.llamadas set estado = 'cancelada', resultado_el = now(),
      nota_resultado = coalesce('Cancelada en ' || v_agenda || ': ' || nullif(left(trim(p #>> '{cancellation,reason}'), 1000), ''), 'Cancelada en ' || v_agenda)
    where id = v_l.id;
    perform interno.evento(v_l.contacto_id, 'llamada_resultado', jsonb_build_object(
      'llamada_id', v_l.id, 'estado', 'cancelada', 'origen', 'calendly'));
    return 'cancelada: ' || v_l.id;
  end if;
  return 'ignorado: evento ' || coalesce(p_evento, '?');
end $$;

-- Un aviso que falló se puede volver a mandar (antes quedaba como «ya se procesó»), y una cancelación que llegó antes que su
-- reserva se aplica cuando la reserva llega. Los avisos de una misma reserva van de a uno.
create or replace function interno.calendly_evento(p_evento text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id bigint;
  v_res text;
  v_uri text := p_payload ->> 'uri';
  v_zona text;
  v_previa public.calendly_eventos;
begin
  perform set_config('app.via', 'webhook', true);
  if v_uri is not null then perform pg_advisory_xact_lock(hashtextextended(v_uri, 0)); end if;
  insert into public.calendly_eventos as e (evento, invitado_uri, payload)
  values (coalesce(p_evento, '?'), v_uri, p_payload)
  on conflict (evento, invitado_uri) do update set payload = excluded.payload, error = null, recibido_el = now() where e.error is not null
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', true, 'resultado', 'repetido: ya se procesó');
  end if;
  begin
    v_res := interno.calendly_procesar(p_evento, interno.calendly_limpio(p_payload));
    if p_evento = 'invitee.created' then
      v_zona := interno.zona_valida(p_payload ->> 'timezone');
      if v_zona is not null then
        update public.llamadas set zona_lead = v_zona where calendly_invitado_uri = v_uri and zona_lead is distinct from v_zona;
      end if;
      if v_res ~ '^(agendada|reagendada): ' then
        select * into v_previa from public.calendly_eventos
         where evento = 'invitee.canceled' and invitado_uri = v_uri and resultado = 'ignorado: no encontré esa reserva' for update;
        if found then
          v_res := interno.calendly_procesar('invitee.canceled', interno.calendly_limpio(v_previa.payload));
          update public.calendly_eventos set resultado = v_res where id = v_previa.id;
        end if;
      end if;
    end if;
    update public.calendly_eventos set resultado = v_res where id = v_id;
    return jsonb_build_object('ok', true, 'resultado', v_res);
  exception when others then
    update public.calendly_eventos set error = sqlerrm where id = v_id;
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
end $$;

-- 7) Restaurar: compara cada tabla con el conteo del respaldo, no acepta filas a medias y, si el respaldo no trae los ajustes
--    o las reglas de los leads, deja los de fábrica en vez de quedarse sin ellos.
create or replace function interno.restaurar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t text;
  v_n bigint;
  v_faltan text;
  v_columnas text;
  v_sobran text;
  v_filas jsonb;
  v_conteo jsonb := '{}'::jsonb;
begin
  if coalesce(p ->> 'version', '') <> '1' or jsonb_typeof(p -> 'tablas') is distinct from 'object' then
    raise exception 'Ese archivo no es un respaldo de este CRM.';
  end if;
  foreach t in array interno.tablas_respaldo() loop
    -- Si el conteo la nombra (o no hay conteo), el archivo está incompleto; si no, esa tabla todavía no existía
    if jsonb_typeof(p -> 'tablas' -> t) is distinct from 'array' and (jsonb_typeof(p -> 'conteo') is distinct from 'object' or p -> 'conteo' ? t or p -> 'tablas' ? t) then
      raise exception 'Al respaldo le falta la tabla %. No se restauró nada.', t;
    end if;
    if jsonb_typeof(p -> 'conteo' -> t) = 'number' and (p -> 'conteo' ->> t)::numeric <> jsonb_array_length(coalesce(p -> 'tablas' -> t, '[]'::jsonb)) then
      raise exception 'El respaldo está incompleto: la tabla % tenía % filas y el archivo trae %. No se restauró nada.',
        t, p -> 'conteo' ->> t, jsonb_array_length(coalesce(p -> 'tablas' -> t, '[]'::jsonb));
    end if;
  end loop;
  select string_agg(k, ', ') into v_sobran from jsonb_object_keys(p -> 'tablas') k where k <> all (interno.tablas_respaldo());
  if v_sobran is not null then raise exception 'El respaldo trae tablas que este CRM no tiene: %. No se restauró nada.', v_sobran; end if;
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
  if p -> 'tablas' ? 'ajustes' then delete from public.ajustes; end if;
  if p -> 'tablas' ? 'reglas_leads' then delete from public.reglas_leads; end if;
  delete from public.auditoria;
  foreach t in array interno.tablas_respaldo() loop
    continue when not p -> 'tablas' ? t;
    v_filas := p -> 'tablas' -> t;
    if jsonb_array_length(v_filas) > 0 then
      if (select count(distinct (select string_agg(k, ',' order by k) from jsonb_object_keys(f) k)) from jsonb_array_elements(v_filas) f) > 1 then
        raise exception 'El respaldo está dañado: en la tabla % no todas las filas tienen los mismos datos. No se restauró nada.', t;
      end if;
      -- Solo las columnas que trae el respaldo: las que se agregaron después toman su valor de fábrica
      select string_agg(format('%I', a.attname), ', ' order by a.attnum) into v_columnas
      from pg_attribute a where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
        and v_filas -> 0 ? a.attname;
      select string_agg(k, ', ') into v_sobran from jsonb_object_keys(v_filas -> 0) k
        where not exists (select 1 from pg_attribute a where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped and a.attname = k);
      if v_sobran is not null then raise exception 'El respaldo trae datos que la tabla % ya no tiene: %. No se restauró nada.', t, v_sobran; end if;
      execute format('insert into public.%1$I (%2$s) overriding system value
                      select %2$s from jsonb_populate_recordset(null::public.%1$I, $1)', t, v_columnas) using v_filas;
    end if;
    execute format('select count(*) from public.%I', t) into v_n;
    if v_n <> jsonb_array_length(v_filas) then
      raise exception 'La tabla % quedó con % filas y el respaldo tiene %. No se restauró nada.', t, v_n, jsonb_array_length(v_filas);
    end if;
    v_conteo := v_conteo || jsonb_build_object(t, v_n);
  end loop;
  -- Los contadores de cada tabla (también de las propias) siguen desde el último número
  for t, v_columnas in
    select c.relname, a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = any (interno.tablas_respaldo()) and a.attidentity <> '' and not a.attisdropped
  loop
    execute format('select setval(pg_get_serial_sequence(%L, %L), greatest((select coalesce(max(%I), 0) from public.%I), 1))', 'public.' || quote_ident(t), v_columnas, v_columnas, t);
  end loop;
  -- Revisar ya los enlaces que se comprueban al final (llamadas reagendadas)
  set constraints all immediate;
  foreach t in array interno.tablas_respaldo() loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;
  return v_conteo;
end $$;
