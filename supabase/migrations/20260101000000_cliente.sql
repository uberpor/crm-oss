-- =====================================================================
-- 0/5 · Datos de este cliente (GENERADO desde cliente.json: no editar a mano)
-- Después de publicar no se cambia: una corrección va en una migración nueva.
-- =====================================================================
create schema if not exists interno;
revoke all on schema interno from public;
comment on schema interno is 'Funciones y datos internos. No se exponen a la web ni al conector.';

create function public.zona_horaria() returns text
language sql immutable parallel safe set search_path = ''
as $$ select 'America/Lima'::text $$;
comment on function public.zona_horaria() is 'Zona horaria del negocio.';
create function public.moneda() returns text
language sql immutable parallel safe set search_path = ''
as $$ select 'USD'::text $$;
comment on function public.moneda() is 'Moneda de todos los montos.';
create function interno.marca_inicial() returns text
language sql immutable parallel safe set search_path = ''
as $$ select 'OSS Consulting'::text $$;
create function interno.hora_de() returns text
language sql immutable parallel safe set search_path = ''
as $$ select 'Lima'::text $$;
create function interno.simbolo() returns text
language sql immutable parallel safe set search_path = ''
as $$ select 'US$'::text $$;
create function interno.decimales() returns integer
language sql immutable parallel safe set search_path = ''
as $$ select 2::integer $$;
create function interno.monto_maximo() returns numeric
language sql immutable parallel safe set search_path = ''
as $$ select 1000000::numeric $$;
create function interno.pais() returns text
language sql immutable parallel safe set search_path = ''
as $$ select 'Perú'::text $$;
create function interno.prefijo_telefono() returns text
language sql immutable parallel safe set search_path = ''
as $$ select '+51'::text $$;
create function interno.celular_local() returns text
language sql immutable parallel safe set search_path = ''
as $$ select '^9[0-9]{8}$'::text $$;
create function interno.telefono_ejemplo() returns text
language sql immutable parallel safe set search_path = ''
as $$ select '+51 987 654 321'::text $$;
create function interno.fuente_principal() returns text
language sql immutable parallel safe set search_path = ''
as $$ select 'instagram'::text $$;
create function interno.prefijo_clave() returns text
language sql immutable parallel safe set search_path = ''
as $$ select 'crmoss'::text $$;
create function interno.permisos_iniciales() returns jsonb
language sql immutable parallel safe set search_path = ''
as $$ select '{"dueno":{"ve_plata":true,"opera":true,"cobra":true,"administra":true},"director":{"ve_plata":true,"opera":true,"cobra":true,"administra":true},"sistemas":{"ve_plata":true,"opera":true,"cobra":false,"administra":true},"closer":{"ve_plata":false,"opera":true,"cobra":false,"administra":false},"setter":{"ve_plata":false,"opera":true,"cobra":false,"administra":false}}'::jsonb $$;
create function interno.scoring_inicial() returns jsonb
language sql immutable parallel safe set search_path = ''
as $$ select '{}'::jsonb $$;
comment on function interno.scoring_inicial() is 'Reglas del scoring con que nace el CRM (cliente.json). Las vigentes están en reglas_leads.';
create function interno.patron_pagado_inicial() returns text
language sql immutable parallel safe set search_path = ''
as $$ select '(^|[^a-z])(paid|cpc|ppc|ads?|pauta|anuncios?)([^a-z]|$)'::text $$;
comment on function interno.patron_pagado_inicial() is 'Qué UTM cuentan como pauta pagada al nacer el CRM (cliente.json). El vigente está en reglas_leads.';
