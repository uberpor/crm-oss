-- =====================================================================
-- 3/5 · Permisos (RLS), privilegios y almacenamiento
-- Nadie toca nada por defecto; se da solo lo justo:
--   · todo el equipo lee contactos, llamadas y cierres del día;
--   · la plata (ventas, cobros, caja, historial) solo la lee quien tiene ve_plata;
--   · datos sueltos (teléfono, notas, link de Fathom) se editan directo;
--   · plata y estados solo por funciones fn_ (archivo 2/4).
-- =====================================================================

-- 1) Quitar todo lo que Supabase da por defecto
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;
revoke all on all functions in schema interno from public, anon, authenticated;
alter default privileges in schema interno revoke all on functions from public, anon, authenticated;

-- 2) Lectura para usuarios con sesión (la RLS decide qué filas)
grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;

-- 3) Ediciones directas permitidas (solo columnas que no son plata ni estado)
grant insert (nombre, instagram, telefono, email, pais, interes, fuente, responsable_id, notas)
  on public.contactos to authenticated;
grant update (nombre, instagram, telefono, email, pais, interes, fuente, responsable_id, notas)
  on public.contactos to authenticated;
grant delete on public.contactos to authenticated;
grant update (grabacion_url, nota_agenda, objecion_principal, nota_resultado) on public.llamadas to authenticated;
grant update (servicio, nota) on public.ventas to authenticated;
grant update (referencia, nota) on public.cobros to authenticated;
grant insert (contacto_id, para_el, nota) on public.seguimientos to authenticated;
grant update (para_el, nota, hecho, hecho_el) on public.seguimientos to authenticated;
grant delete on public.seguimientos to authenticated;

-- 4) Funciones que puede llamar la web / el conector
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as firma
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (p.proname like 'fn\_%' or p.proname in ('zona_horaria', 'moneda', 'hoy_local', 'mi_rol', 'mis_permisos', 'es_miembro', 've_plata', 'puede_operar',
                                                     'puede_cobrar', 'es_admin', 'llamada_tiene_venta'))
  loop
    execute format('grant execute on function %s to authenticated', f.firma);
  end loop;
end $$;

-- 5) RLS en todas las tablas (si una tabla nueva queda sin RLS, una prueba falla)
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- Lo lee todo el equipo
  foreach t in array array['perfiles', 'permisos_rol', 'ajustes', 'contactos', 'contactos_calificacion', 'seguimientos',
                           'llamadas', 'reportes_dia']
  loop
    execute format('create policy miembros_leen on public.%I for select to authenticated using ((select public.es_miembro()))', t);
  end loop;
  -- Lo lee solo quien ve la plata
  foreach t in array array['ventas', 'cobros', 'comprobantes', 'reembolsos', 'meses_cerrados', 'auditoria']
  loop
    execute format('create policy ve_plata_lee on public.%I for select to authenticated using ((select public.ve_plata()))', t);
  end loop;
end $$;
-- Cada quien ve su propia regla de comisión
create policy propia_o_ve_plata on public.reglas_comision for select to authenticated
  using ((select public.es_miembro()) and (beneficiario_id = (select auth.uid()) or (select public.ve_plata())));
-- La línea de tiempo se lee sin los movimientos de plata si el rol no los ve
create policy miembros_leen on public.eventos_contacto for select to authenticated
  using ((select public.es_miembro()) and ((select public.ve_plata()) or tipo in
    ('creado', 'calificacion', 'llamada_agendada', 'llamada_reagendada', 'llamada_resultado', 'llamada_descalificada', 'etapa')));
alter table interno.claves_hash enable row level security;

create policy propias_o_admin on public.claves_conector for select to authenticated
  using ((select public.es_miembro()) and (perfil_id = (select auth.uid()) or (select public.es_admin())));
create policy admin_lee on public.calendly_eventos for select to authenticated
  using ((select public.es_admin()));

create policy operar_crea on public.contactos for insert to authenticated
  with check ((select public.puede_operar()));
create policy miembros_editan on public.contactos for update to authenticated
  using ((select public.es_miembro())) with check ((select public.es_miembro()));
create policy admin_borra on public.contactos for delete to authenticated
  using ((select public.es_admin()));

create policy operar_edita on public.llamadas for update to authenticated
  using ((select public.puede_operar())) with check ((select public.puede_operar()));
create policy cobrar_edita on public.ventas for update to authenticated
  using ((select public.puede_cobrar())) with check ((select public.puede_cobrar()));
create policy cobrar_edita on public.cobros for update to authenticated
  using ((select public.puede_cobrar())) with check ((select public.puede_cobrar()));

create policy miembros_crean on public.seguimientos for insert to authenticated
  with check ((select public.es_miembro()) and autor_id = (select auth.uid()));
create policy miembros_editan on public.seguimientos for update to authenticated
  using ((select public.es_miembro())) with check ((select public.es_miembro()));
create policy autor_o_admin_borra on public.seguimientos for delete to authenticated
  using ((select public.es_miembro()) and (autor_id = (select auth.uid()) or (select public.es_admin())));

-- 6) Comprobantes: bucket privado (los ven quienes ven la plata; suben quienes cobran)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "comprobantes: leen quienes ven la plata" on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and (select public.ve_plata()));
create policy "comprobantes: cobradores suben" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'comprobantes'
    and (select public.puede_cobrar())
    and exists (select 1 from public.cobros c where c.id::text = (storage.foldername(name))[1])
  );
