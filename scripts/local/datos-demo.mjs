// Datos de mentira para la demo: un mes de trabajo creíble, con las funciones reales (mismas reglas que el CRM de verdad).
import { CLIENTE, hoyLocal, sumarDias } from '../../tests/db/ayuda.js';

const NOMBRES = ['Ana Torres', 'Bruno Díaz', 'Carla Ruiz', 'Diego Soto', 'Elena Vega', 'Felipe Mora', 'Gabriela León', 'Hugo Paz', 'Inés Rojas',
  'Javier Luna', 'Karen Silva', 'Luis Campos', 'María Ríos', 'Nicolás Vera', 'Olga Cruz', 'Pablo Nieto', 'Rosa Peña', 'Sergio Gil', 'Tania Lobo', 'Víctor Sanz'];

// Aplicaciones de ejemplo (como llegan de Calendly) y la atribución de cada uno: anuncios, orgánico y sin UTM.
const APLICACIONES = [
  ['Tengo una agencia de marketing (soy dueña)', 'Unos 2.000 dólares', 'Lo antes posible',
   'Si sigo igual voy a tener que despedir a parte del equipo: llevo seis meses con las ventas estancadas y los costos suben cada mes. No quiero cerrar el año así.'],
  ['Soy gerente comercial en una empresa', 'Entre 500 y 1.000', 'En un mes', 'Sigo con el mismo sueldo y sin crecer.'],
  ['Profesional independiente', 'Mi presupuesto es limitado', 'Estoy buscando información', 'Nada, no me afectaría'],
  ['Emprendedor con una tienda online', '1500', 'Esta semana',
   'Pierdo plata todos los meses en anuncios que no venden y no sé por qué. Si no lo arreglo ahora, en marzo tengo que cerrar la tienda y volver a un trabajo.'],
  ['Estoy sin trabajo por ahora', 'No puedo invertir ahora', 'Más adelante', 'Nada'],
];
const ANUNCIOS = [
  { utm_source: 'ig', utm_medium: 'paid', utm_campaign: 'Clase gratis dic', utm_content: 'AD1 reel testimonio', utm_term: 'Instagram_Reels', origen: 'pagado' },
  { utm_source: 'fb', utm_medium: 'paid', utm_campaign: 'Clase gratis dic', utm_content: 'AD2 carrusel', utm_term: 'Facebook_Feed', origen: 'pagado' },
  { utm_source: 'instagram', utm_medium: 'link-in-bio', origen: 'organico' },
  null,
];

export async function sembrar({ db, conRol, ids }) {
  const aplicacionDemo = async (c, i) => {
    const [dedica, invierte, cuando, costo] = APLICACIONES[i % APLICACIONES.length];
    await una(setter, 'select fn_guardar_aplicacion($1, $2::jsonb)', [c, JSON.stringify([
      { pregunta: '¿A qué te dedicas?', respuesta: dedica }, { pregunta: '¿Cuánto puedes invertir para resolverlo?', respuesta: invierte },
      { pregunta: '¿Cuándo quieres empezar?', respuesta: cuando }, { pregunta: '¿Qué pasa si no haces nada en los próximos 12 meses?', respuesta: costo },
    ])]);
    const utm = ANUNCIOS[i % ANUNCIOS.length];
    if (utm) {
      const cols = Object.keys(utm);
      await una(setter, `update contactos set ${cols.map((k, j) => `${k} = $${j + 2}`).join(', ')} where id = $1 returning id`, [c, ...cols.map((k) => utm[k])]);
    }
  };
  const hoy = hoyLocal();
  const closer = ids.closer ?? ids.dueno;
  const setter = ids.setter ?? ids.director ?? ids.dueno;
  const una = (uid, sql, params = []) => conRol(uid, async (tx) => Object.values((await tx.query(sql, params)).rows[0] ?? {})[0]);
  // Precio de ejemplo proporcional a la moneda (por ejemplo 1.000 en USD o 1.000.000 en CLP)
  const base = 10 ** Math.max(2, Math.round(Math.log10(CLIENTE.monto_maximo)) - 3);

  // Horarios de oficina del negocio: día = hoy + N, a una hora entre las 9 y las 18
  const CUANDO = '((public.hoy_local() + $2::int + make_interval(hours => $3::int)) at time zone public.zona_horaria())';
  const horaDe = (i) => 9 + ((i * 4) % 10);

  const sinComprar = []; // llamadas a las que fueron y no compraron: para la demo de seguimientos
  for (const [i, nombre] of NOMBRES.entries()) {
    const c = await una(setter, `select fn_crear_contacto(p_nombre => $1, p_instagram => $2, p_interes => $3, p_etapa => $4::text::public.etapa_contacto)`,
      [nombre, nombre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]+/g, '.'), CLIENTE.interes.opciones[i % CLIENTE.interes.opciones.length], i % 5 === 4 ? 'nuevo' : 'conversacion']);
    if (i % 5 === 4) continue;
    await aplicacionDemo(c, i);
    if (i >= 16) { // llamadas por venir
      await una(setter, `select fn_agendar_llamada($1, ${CUANDO}, p_closer_id => $4, p_nota_agenda => 'Viene de una historia')`, [c, i - 15, horaDe(i), closer]);
      continue;
    }
    const dias = 1 + Math.floor(i * 0.8);
    if (i === 0) { // una llamada de hace un rato sin resultado, para mostrar el aviso
      await una(setter, `select fn_agendar_llamada($1, now() - interval '1 hour', p_closer_id => $2, p_agendada_el => now() - interval '1 day')`, [c, closer]);
      continue;
    }
    const l = await una(setter, `select fn_agendar_llamada($1, ${CUANDO}, p_closer_id => $4, p_agendada_el => ${CUANDO} - interval '30 hours')`, [c, -dias, horaDe(i), closer]);
    if (i % 6 === 2) { await una(closer, `select fn_resultado_llamada($1, 'no_show')`, [l]); continue; }
    if (i % 6 === 3) { await una(closer, `select fn_resultado_llamada($1, 'asistio', 'no_compra', true, $2)`, [l, CLIENTE.objeciones[0]]); sinComprar.push(l); continue; }
    if (i % 6 === 5) { await una(closer, `select fn_resultado_llamada($1, 'asistio', 'seguimiento', true, $2)`, [l, CLIENTE.objeciones[1 % CLIENTE.objeciones.length]]); sinComprar.push(l); continue; }
    await una(closer, `select fn_resultado_llamada($1, 'asistio', 'venta', true)`, [l]);
    const cierre = sumarDias(hoy, -dias);
    const precio = base * (1 + (i % 3) * 0.5);
    const cuotas = i % 2
      ? [{ monto: precio, vence_el: cierre, pagado: true, pagado_el: cierre, medio: Object.keys(CLIENTE.medios)[0] }]
      : [{ monto: precio * 0.4, vence_el: cierre, pagado: true, pagado_el: cierre }, { monto: precio * 0.3, vence_el: sumarDias(hoy, i === 6 ? -2 : 0) },
        { monto: precio * 0.3, vence_el: sumarDias(hoy, 30) }];
    await una(ids.dueno, `select fn_crear_venta($1, $2, $3::text::numeric, $4::text::jsonb, $5::date, $6)`,
      [c, CLIENTE.servicios[i % CLIENTE.servicios.length], String(precio), JSON.stringify(cuotas), cierre, l]);
  }
  // Seguimientos post-call: dos en marcha (al primero ya se le escribió hoy); el resto queda «para iniciar».
  for (const [k, l] of sinComprar.slice(0, 2).entries()) {
    const f = await una(closer, 'select fn_iniciar_fup($1)', [l]);
    if (k === 0) await una(closer, 'select fn_fup_enviado($1)', [f]);
  }
  // Auditor de llamadas: dos llamadas con grabación revisadas por el agente (una ya vista) y una esperando.
  const DEMO_FATHOM = 'https://fathom.video/share/demo';
  for (const [k, l] of sinComprar.slice(0, 3).entries()) {
    await una(ids.dueno, `update llamadas set grabacion_url = $2 where id = $1`, [l, `${DEMO_FATHOM}-${k + 1}`]);
    if (k === 2) continue;
    const hallazgos = [
      { minuto: '04:12', etiqueta: 'sin-marco', que_paso: 'Arrancó a vender sin explicar cómo iba a ser la llamada', que_decir: '«Te cuento cómo vamos a hacer: primero entiendo tu caso y al final vemos si tiene sentido trabajar juntos. ¿Te parece?»', regla: 'C-02' },
      { minuto: '18:40', etiqueta: 'precio-antes-de-valor', que_paso: 'Dio el precio antes de cerrar el dolor', costo: 'El lead se enfrió y pidió pensarlo', que_decir: '«Antes de hablar de inversión: si en 60 días esto está resuelto, ¿qué cambia para ti?»', regla: 'C-04' },
      { minuto: '31:05', etiqueta: 'objecion-sin-aislar', que_paso: `Aceptó «${CLIENTE.objeciones[1 % CLIENTE.objeciones.length]}» sin preguntar si era lo único`, que_decir: '«Además de eso, ¿hay algo más que te frene?»', regla: 'C-11' },
    ].slice(0, k === 0 ? 3 : 2);
    const a = await una(ids.dueno, `select fn_guardar_auditoria($1, $2::jsonb, $3, $4, $5)`, [l, JSON.stringify(hallazgos), k === 0 ? 58 : 76,
      k === 0 ? 'Buen diagnóstico, pero el precio llegó antes que el dolor y la objeción quedó sin aislar.' : 'Llamada ordenada; faltó el marco al inicio.',
      'Muy bien cómo escuchaste el caso al principio. Para la próxima: 1) Arranca con el marco de la llamada (min 04:12). 2) No des el precio hasta cerrar el dolor (min 18:40).']);
    if (k === 1) await una(closer, 'select fn_auditoria_vista($1)', [a]);
  }
  const preguntas = await una(setter, 'select fn_preguntas_cierre()');
  for (let d = 0; d < 14; d++) {
    const obj = CLIENTE.objeciones[d % CLIENTE.objeciones.length];
    const ideas = ['Mandar el link de Calendly apenas dice que sí', 'Responder más rápido los DMs de la tarde', 'Usar más el audio de invitación'];
    // Las preguntas de este CRM: las de fábrica con números creíbles, las 8 etapas de la OSS (si las tiene) y las demás, cada una un poco menor que la anterior
    const etapas = [0.46, 0.88, 0.68, 0.71, 0.78, 0.36, 0.88].reduce((xs, t) => [...xs, xs.at(-1) * t], [30 + ((d * 7) % 11)]).map(Math.round);
    const deFabrica = { conversaciones_nuevas: 14 + ((d * 5) % 9), calendarios_enviados: 2 + (d % 3), agendas_logradas: 1 + (d % 2), objecion_mas_escuchada: obj, idea_mas_agendas: ideas[d % 3] };
    const datos = Object.fromEntries(preguntas.map((p, i) => [p.campo, deFabrica[p.campo] ?? etapas[/^oss_(\d)_/.exec(p.campo)?.[1] - 1] ?? (p.tipo === 'texto' ? 'Ejemplo' : Math.max(1, 13 - i + (d % 3)))]));
    await una(setter, 'select fn_guardar_cierre($1::date, $2::text::jsonb)', [sumarDias(hoy, -d), JSON.stringify(datos)]);
  }
  if (CLIENTE.marketing?.activo) await sembrarMarketing({ db, hoy });
  const mes = hoy.slice(0, 8) + '01';
  const regla = (id, pct, sobre) => una(ids.dueno, `select fn_guardar_regla_comision($1, $2, true, $3::date, 'Ejemplo', $4::text::public.base_comision)`, [id, pct, mes, sobre]);
  if (ids.director) await regla(ids.director, 5, 'todo');
  if (ids.closer) await regla(ids.closer, 10, 'closer');
  if (ids.setter) await regla(ids.setter, 5, 'setter');
}

// ---------------------------------------------------------------- Marketing (solo si el cliente lo usa)
// [días desde que salió, tipo, título, palabra que pide, vistas a las que llega, segundos promedio, tasa de salto, gente que comenta]
const PIEZAS = [
  [44, 'reel', 'Tres señales de que tu oferta no se entiende', 'GUIA', 4200, 7.1, 0.41, 5], [40, 'reel', 'Lo que nadie revisa antes de subir el precio', 'PRECIO', 5100, 8.4, 0.38, 6],
  [36, 'reel', 'El error de responder tarde los mensajes', 'GUIA', 3900, 6.2, 0.47, 4], [32, 'reel', 'Cómo ordenar tu semana en 20 minutos', null, 4700, 7.7, 0.44, 0],
  [28, 'reel', 'Por qué te dicen «lo voy a pensar»', 'GUIA', 6800, 9.3, 0.33, 9], [24, 'reel', 'Antes y después de una agenda llena', 'AGENDA', 4400, 6.9, 0.42, 6],
  [19, 'reel', 'La pregunta que abre una conversación', 'GUIA', 5600, 8.8, 0.36, 10], [15, 'reel', 'No necesitas más seguidores', 'AGENDA', 5200, 7.4, 0.4, 8],
  [12, 'carrusel', 'Checklist: tu perfil en 7 pasos', 'GUIA', 2300, null, null, 5], [10, 'reel', 'Una historia de una clienta que casi abandona', 'AGENDA', 7900, 10.2, 0.29, 14],
  [6, 'reel', 'Tres frases para dejar de perseguir clientes', 'GUIA', 11800, 9.8, 0.31, 9], [4, 'reel', 'Mi rutina de los lunes', null, 3100, 5.1, 0.55, 0],
  [3, 'reel', 'El guion que uso en cada llamada', 'AGENDA', 9700, 8.1, 0.37, 7], [1, 'reel', 'Lo que cambió cuando dije que no', 'GUIA', 5400, 7.9, 0.39, 3],
];
const codigoDemo = (i) => `DEMO${String(i + 1).padStart(2, '0')}reel`;

async function sembrarMarketing({ db, hoy }) {
  const una = async (sql, p) => Object.values((await db.query(sql, p)).rows[0] ?? {})[0];
  const zona = CLIENTE.zona_horaria;
  const momento = async (dias, hora = 12) => new Date(await una(`select least(now(), (($1::date - $2::int) + make_interval(hours => $3::int)) at time zone '${zona}')`, [hoy, dias, hora])).toISOString();
  const importar = (datos) => una(`select interno.importar_contenido('meta', $1::text::jsonb)`, [JSON.stringify(datos)]);
  const evento = (e, cuando) => una('select interno.manychat_evento($1::text::jsonb, $2::timestamptz)', [JSON.stringify(e), cuando]);
  const link = (i) => `https://www.instagram.com/${PIEZAS[i][1] === 'reel' ? 'reel' : 'p'}/${codigoDemo(i)}/`;

  // Una foto por día, como si la conexión hubiera corrido cada noche
  for (let d = 44; d >= 0; d--) {
    const piezas = [];
    for (const [i, [sale, tipo, titulo, palabra, techo, seg, salto, gente]] of PIEZAS.entries()) {
      if (sale < d || (sale === d && d === 0)) continue;
      const v = Math.round(techo * (1 - Math.exp(-(sale - d + 0.6) / 2.5)));
      piezas.push({ permalink: link(i), tipo, titulo, palabra_clave: palabra, publicado_el: await momento(sale), vistas: v, alcance: Math.round(v * 0.82), me_gusta: Math.round(v * 0.045),
        comentarios: Math.round((v / techo) * gente * 2 + 3), guardados: Math.round(v * 0.018), compartidos: Math.round(v * 0.009), segundos_promedio: seg, tasa_salto: salto });
    }
    const vistas = 2600 + ((d * 379) % 1900);
    await importar({ medido_el: await momento(d, 23), piezas, cuenta: d ? [{ fecha: sumarDias(hoy, -d), seguidores: 18400 - d * 21, seguidores_nuevos: 12 + ((d * 7) % 19), vistas, alcance: Math.round(vistas * 0.7) }] : [] });
  }

  // Como si la conexión estuviera sana: la diaria encendida y el permiso renovado hace una semana
  await una(`select interno.metricas_programar('https://demo.invalid/functions/v1/metricas')`);
  await una(`select interno.metricas_clave('demo')`);
  await una(`select interno.metricas_renovada('demo', 'clave-de-mentira', ${53 * 86400})`);

  // El camino de los contactos: comentan un reel, reciben el recurso, conversan y después agendan
  const contactos = (await db.query(`select c.instagram, ($1::date - (min(l.agendada_el) at time zone '${zona}')::date)::int as agenda
    from contactos c join llamadas l on l.contacto_id = c.id group by c.id, c.instagram, c.nombre order by c.nombre`, [hoy])).rows;
  const paso = async (id, instagram, i, dias) => {
    const base = { manychat_id: id, instagram, palabra: PIEZAS[i]?.[3], reel: i === null ? null : link(i) };
    await evento({ ...base, tipo: 'comento' }, await momento(dias, 13));
    await evento({ ...base, tipo: 'recurso' }, await momento(dias, 14));
  };
  for (const [n, c] of contactos.entries()) {
    if (n % 5 === 4) continue; // llegaron por otro lado: sin rastro
    const dias = c.agenda + 1 + (n % 2);
    if (n % 5 === 3) { await evento({ manychat_id: `demo-c${n}`, instagram: c.instagram, tipo: 'escribio', palabra: 'GUIA' }, await momento(dias, 11)); continue; } // usó la palabra, sin reel
    const posibles = PIEZAS.map((p, i) => i).filter((i) => PIEZAS[i][3] && PIEZAS[i][0] > dias);
    await paso(`demo-c${n}`, c.instagram, posibles[posibles.length - 1 - (n % 3)], dias);
    await evento({ manychat_id: `demo-c${n}`, instagram: c.instagram, tipo: 'conversacion' }, await momento(dias, 15));
  }
  // Y mucha gente que comentó y no llegó a agendar
  let otra = 0;
  for (const [i, p] of PIEZAS.entries()) {
    for (let k = 0; k < p[7]; k++, otra++) {
      const dias = Math.max(0, p[0] - 1 - (k % 4));
      await paso(`demo-p${otra}`, `persona.demo.${otra}`, i, dias);
      if (k % 3 === 0) await evento({ manychat_id: `demo-p${otra}`, tipo: 'conversacion' }, await momento(dias, 18));
    }
  }
}
