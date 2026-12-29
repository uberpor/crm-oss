-- =====================================================================
-- Módulo «cierre_etapas»: el cierre del día por etapas de la OSS
-- Se puede correr en una base que ya tiene estas columnas: no las crea dos veces ni toca sus datos.
-- Las preguntas de fábrica que no usa se apagan, no se borran: lo ya cargado sigue en la base, en el respaldo y en las sumas del embudo.
-- =====================================================================
alter table public.reportes_dia
  alter column calendarios_enviados drop not null, alter column calendarios_enviados drop default,
  add column if not exists oss_1_apertura_fria integer check (oss_1_apertura_fria between 0 and 10000),
  add column if not exists oss_2_segmentacion integer check (oss_2_segmentacion between 0 and 10000),
  add column if not exists oss_3_discovery integer check (oss_3_discovery between 0 and 10000),
  add column if not exists oss_4_cuali integer check (oss_4_cuali between 0 and 10000),
  add column if not exists oss_5_compromiso integer check (oss_5_compromiso between 0 and 10000),
  add column if not exists oss_6_offer_vehiculo integer check (oss_6_offer_vehiculo between 0 and 10000),
  add column if not exists oss_7_cta_agenda_precios integer check (oss_7_cta_agenda_precios between 0 and 10000),
  add column if not exists oss_8_setter_confirma_agenda integer check (oss_8_setter_confirma_agenda between 0 and 10000),
  add column if not exists conversaciones_abiertas integer check (conversaciones_abiertas between 0 and 10000);

update interno.preguntas_cierre set activa = false
where campo in ('calendarios_enviados', 'agendas_logradas', 'objecion_mas_escuchada', 'idea_mas_agendas');

insert into interno.preguntas_cierre (campo, etiqueta, corta, tipo, orden, se_suma, en_embudo, ayuda) values
  ('oss_1_apertura_fria', '1 · Apertura fría', '1', 'numero', 110, true, true, 'Cuántas conversaciones tuviste en cada etapa de la OSS. Si fue 0, pon 0.'),
  ('oss_2_segmentacion', '2 · Segmentación', '2', 'numero', 120, true, true, null),
  ('oss_3_discovery', '3 · Discovery', '3', 'numero', 130, true, true, null),
  ('oss_4_cuali', '4 · Cuali', '4', 'numero', 140, true, true, null),
  ('oss_5_compromiso', '5 · Compromiso', '5', 'numero', 150, true, true, null),
  ('oss_6_offer_vehiculo', '6 · Offer/vehículo', '6', 'numero', 160, true, true, null),
  ('oss_7_cta_agenda_precios', '7 · CTA/Agenda/Precios', '7', 'numero', 170, true, true, null),
  ('oss_8_setter_confirma_agenda', '8 · Setter confirma agenda', '8', 'numero', 180, true, true, null),
  ('conversaciones_abiertas', 'Conversaciones abiertas', 'Abiertas', 'numero', 190, false, false, 'Las que quedaron abiertas al cerrar el día.');

-- La base de las metas: las conversaciones nuevas y, en los cierres de antes de esa pregunta, la «Apertura fría»
create or replace function propio.embudo(p_desde date, p_hasta date) returns jsonb
language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('conversaciones', sum(coalesce(conversaciones_nuevas, oss_1_apertura_fria)))
  from public.reportes_dia where fecha between p_desde and p_hasta
$$;
revoke all on function propio.embudo(date, date) from public;

select interno.rehacer_vistas();
