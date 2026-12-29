-- =====================================================================
-- Módulo «cierre_etapas»: cómo se cuenta cada etapa
-- El embudo de setting compara cada etapa con la anterior. Eso solo es cierto si una conversación se cuenta en todas las
-- etapas a las que llegó, y la ayuda de antes se podía leer como «en cuál quedó». Cambia solo el texto, y solo si nadie lo cambió ya.
-- =====================================================================
update interno.preguntas_cierre
set ayuda = 'Cuántas conversaciones llegaron hoy a cada etapa. Si una pasó por varias, cuéntala en todas. Si no llegó ninguna, pon 0.'
where campo = 'oss_1_apertura_fria' and ayuda = 'Cuántas conversaciones tuviste en cada etapa de la OSS. Si fue 0, pon 0.';
