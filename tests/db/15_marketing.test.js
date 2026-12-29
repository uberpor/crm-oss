// Métricas de marketing: importar sin duplicar, avisos de ManyChat, atribución con rastro y SIN DATO.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, ZONA, q, v, admin, hoyLocal, sumarDias, guardarEod } from './ayuda.js';

const HOY = hoyLocal();
const D = (n) => sumarDias(HOY, n);
let db;
before(async () => { db = await baseNueva(); });
const limpiar = () => admin(db, `truncate contenidos, contenido_metricas, cuenta_metricas, importaciones_contenido, manychat_personas,
  manychat_eventos, contactos, llamadas, ventas, cobros, reportes_dia cascade`);

// Mediodía local de hace n días (hoy: ahora mismo), para que ninguna prueba dependa de la hora en que corre
const mediodia = async (n) => (n === 0 ? new Date().toISOString() : (await admin(db, `select ((public.hoy_local() + $1::int + time '12:00') at time zone '${ZONA}') as t`, [n]))[0].t.toISOString());
const link = (c) => `https://www.instagram.com/reel/${c}/`;
const pieza = (codigo, publicado, vistas, mas = {}) => ({ permalink: link(codigo), publicado_el: publicado, vistas, ...mas });
const importar = async (fuente, datos) => (await admin(db, 'select interno.importar_contenido($1, $2::text::jsonb) as r', [fuente, JSON.stringify(datos)]))[0].r;
const evento = async (p, dias = 0) => (await admin(db, 'select interno.manychat_evento($1::text::jsonb, $2::timestamptz) as r', [JSON.stringify(p), await mediodia(dias)]))[0].r;
const marketing = (quien, desde = D(-6), hasta = HOY) => v(db, quien, 'select fn_marketing($1::date, $2::date)', [desde, hasta]);
const contacto = (ig) => v(db, ID.dueno, 'select fn_crear_contacto(p_nombre => $1, p_instagram => $1)', [ig]);
const agendar = async (c, diasLlamada, diasAgenda) => v(db, ID.dueno, 'select fn_agendar_llamada($1, $2::timestamptz, p_agendada_el => $3::timestamptz)',
  [c, await mediodia(diasLlamada), await mediodia(diasAgenda)]);
const vender = async (c, l, dias, monto) => {
  await v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'venta', true)`, [l]);
  return v(db, ID.dueno, 'select fn_crear_venta($1, $2, $3, $4::jsonb, $5::date, $6)',
    [c, 'Programa', monto, JSON.stringify([{ monto, vence_el: D(dias), pagado: true, pagado_el: D(dias) }]), D(dias), l]);
};

test('sin nada cargado, la página responde SIN DATO y no ceros inventados', async () => {
  await limpiar();
  const m = await marketing(ID.dueno);
  assert.deepEqual(m.contenidos, []);
  assert.deepEqual(m.palabras, []);
  for (const k of ['comentaron', 'recibieron', 'conversaron']) assert.equal(m.embudo[k], null, k);
  for (const k of ['vistas', 'seguidores', 'seguidores_nuevos', 'medido_el']) assert.equal(m.embudo.cuenta[k], null, k);
  assert.equal(m.fuentes.contenido, null);
  assert.equal(m.fuentes.manychat_desde, null);
  assert.equal(m.embudo.comparacion.conversaciones.dias, 0);
  assert.equal(m.embudo.comparacion.conversaciones.eod, null);
});

test('importar dos veces no duplica; otra fecha agrega una foto y otra fuente no crea otra pieza', async () => {
  await limpiar();
  const datos = { medido_el: await mediodia(-1), piezas: [pieza('AAAAA11111', D(-3), 1000, { alcance: 800, titulo: 'Uno', palabra_clave: ' guía ' })],
    cuenta: [{ fecha: D(-1), vistas: 5000, seguidores: 900, seguidores_nuevos: -2 }] };
  assert.deepEqual(await importar('csv', datos), { piezas: 1, nuevas: 1, dias: 1 });
  assert.deepEqual(await importar('csv', datos), { piezas: 1, nuevas: 0, dias: 1 });
  // El mismo reel desde la API, con el link escrito de otra forma
  await importar('meta', { medido_el: await mediodia(0), piezas: [{ permalink: 'https://instagram.com/cuenta/reel/AAAAA11111?igsh=xyz', publicado_el: await mediodia(-3), vistas: 1500 }] });
  const n = (await admin(db, `select (select count(*)::int from contenidos) as c, (select count(*)::int from contenido_metricas) as m,
    (select count(*)::int from cuenta_metricas) as d, (select palabra_clave from contenidos) as p`))[0];
  assert.deepEqual(n, { c: 1, m: 2, d: 1, p: 'GUIA' });
  const [f] = (await marketing(ID.dueno)).contenidos;
  assert.equal(f.vistas, 1500);
  assert.equal(f.fuente, 'meta');
  assert.equal(f.alcance, null, 'la foto nueva no trajo alcance: SIN DATO, no el viejo disfrazado de nuevo');
  assert.ok(f.medido_el);
});

test('un CSV viejo cargado hoy no se hace pasar por reciente', async () => {
  await limpiar();
  const cuando = await mediodia(-9);
  await importar('csv', { medido_el: cuando, piezas: [pieza('VIEJO11111', D(-12), 10)] });
  const { fuentes } = await marketing(ID.dueno);
  assert.equal(new Date(fuentes.contenido.medido_el).toISOString(), cuando);
});

test('un dato vacío no borra el que había, y una importación atrasada no pisa a la más nueva', async () => {
  await limpiar();
  await importar('meta', { medido_el: await mediodia(-1), piezas: [pieza('BBBBB11111', D(-3), 700, { guardados: 9 })] });
  const mas = new Date(new Date(await mediodia(-1)).getTime() + 3600e3).toISOString();
  await importar('meta', { medido_el: mas, piezas: [pieza('BBBBB11111', D(-3), 750, { guardados: null })] });
  await importar('meta', { medido_el: await mediodia(-1), piezas: [pieza('BBBBB11111', D(-3), 1)] });
  const [m] = await admin(db, 'select vistas::int, guardados::int, alcance from contenido_metricas');
  assert.deepEqual(m, { vistas: 750, guardados: 9, alcance: null });
});

test('una fila mala no deja nada a medias y dice cuál es', async () => {
  await limpiar();
  const mala = (x) => importar('csv', { piezas: [pieza('CCCCC11111', D(-3), 10), x] });
  await assert.rejects(mala({ permalink: 'https://ejemplo.com/x', publicado_el: D(-2) }), /Pieza 2: falta el link/);
  await assert.rejects(mala({ permalink: link('CCCCC22222') }), /Pieza 2: falta cuándo se publicó/);
  await assert.rejects(mala(pieza('CCCCC22222', D(-2), 'mil')), /Pieza 2: «vistas» no es un número válido \(mil\)/);
  await assert.rejects(mala(pieza('CCCCC22222', D(-2), -5)), /no es un número válido/);
  await assert.rejects(mala(pieza('CCCCC11111', D(-2), 5)), /repetido/);
  await assert.rejects(mala(pieza('CCCCC22222', D(5), 5)), /después de la fecha/);
  await assert.rejects(importar('csv', { piezas: [] }), /No hay nada/);
  await assert.rejects(importar('csv', { cuenta: [{ fecha: D(1), vistas: 1 }] }), /todavía no pasa/);
  await assert.rejects(importar('otra', { piezas: [pieza('CCCCC11111', D(-3), 1)] }), /Fuente desconocida/);
  assert.equal((await admin(db, 'select count(*)::int as n from contenidos'))[0].n, 0);
});

test('permisos: importa quien administra, anota palabras quien opera, nadie escribe directo y el extraño no ve nada', async () => {
  await limpiar();
  const datos = JSON.stringify({ piezas: [pieza('DDDDD11111', D(-3), 10)] });
  const imp = (quien) => v(db, quien, 'select fn_importar_contenido($1::text::jsonb)', [datos]);
  for (const r of ['closer', 'setter', 'entrega', 'extrano']) await assert.rejects(imp(ID[r]), /administrador/, r);
  assert.equal((await imp(ID.dueno)).nuevas, 1);
  const [c] = await admin(db, 'select id from contenidos');
  await q(db, ID.setter, 'select fn_palabra_contenido($1, $2)', [c.id, 'método']);
  assert.equal((await admin(db, 'select palabra_clave as p from contenidos'))[0].p, 'METODO');
  await assert.rejects(q(db, ID.entrega, `select fn_palabra_contenido($1, 'X')`, [c.id]), /permiso/);
  await evento({ manychat_id: '1', tipo: 'comento', palabra: 'metodo' });
  for (const t of ['contenidos', 'contenido_metricas', 'cuenta_metricas', 'importaciones_contenido', 'manychat_personas', 'manychat_eventos']) {
    await assert.rejects(q(db, ID.dueno, `delete from ${t}`), /permission denied/, `borrar ${t}`);
    assert.equal((await q(db, ID.extrano, `select * from ${t}`)).length, 0, `extraño lee ${t}`);
  }
  assert.equal((await q(db, ID.entrega, 'select * from contenidos')).length, 1);
  await assert.rejects(marketing(ID.extrano), /acceso/);
  await assert.rejects(q(db, ID.dueno, `select interno.manychat_evento('{}'::jsonb)`), /permission denied/);
});

test('cada paso de ManyChat cuenta una vez; sin persona o con un tipo raro no entra', async () => {
  await limpiar();
  const e = { manychat_id: '77', instagram: '@Ana.Demo', tipo: 'comento', palabra: 'Guía', reel: link('EEEEE11111') };
  assert.equal((await evento(e, -1)).resultado, 'registrado');
  assert.match((await evento(e, -1)).resultado, /repetido/);
  assert.match((await evento({ ...e, palabra: 'GUIA' }, -1)).resultado, /repetido/);
  assert.equal((await evento(e, 0)).resultado, 'registrado', 'otro día es otro paso');
  assert.equal((await evento({ ...e, tipo: 'recurso' }, 0)).resultado, 'registrado');
  await assert.rejects(evento({ ...e, manychat_id: '' }), /número de la persona/);
  await assert.rejects(evento({ ...e, tipo: 'compro' }), /desconocido/);
  assert.match((await evento({ ...e, tipo: 'escribio', reel: 'no es un link!' })).aviso, /no reconocí/);
  const m = await marketing(ID.dueno);
  assert.equal(m.embudo.comentaron, 1, 'la misma persona dos días es una persona');
  assert.equal(m.embudo.recibieron, 1);
  assert.equal(m.fuentes.reels_sin_cargar, 1);
  assert.equal((await admin(db, 'select count(*)::int as n from contactos'))[0].n, 0, 'comentar no crea un contacto');
});

test('atribución: solo con rastro anterior a la agenda; la palabra sola no le da ventas a un reel', async () => {
  await limpiar();
  await importar('meta', { medido_el: await mediodia(0), piezas: ['FFFFF11111', 'FFFFF22222', 'FFFFF33333'].map((c) => pieza(c, D(-5), 100, { palabra_clave: 'GUIA' })) });
  const [ana, beto, caro, dina] = [await contacto('ana'), await contacto('beto'), await contacto('caro'), await contacto('dina')];
  // Ana: comentó el reel 1, después el 2, agendó, fue y compró → es del primero
  await evento({ manychat_id: '1', instagram: 'ana', tipo: 'comento', palabra: 'guia', reel: 'FFFFF11111' }, -4);
  await evento({ manychat_id: '1', instagram: 'ana', tipo: 'comento', palabra: 'guia', reel: 'FFFFF22222' }, -3);
  await evento({ manychat_id: '1', instagram: 'ana', tipo: 'conversacion' }, -3);
  const la = await agendar(ana, -1, -2);
  await vender(ana, la, -1, 500);
  // Beto: agendó ANTES de comentar → no cuenta como agenda del reel
  await agendar(beto, 1, -4);
  await evento({ manychat_id: '2', instagram: 'beto', tipo: 'comento', reel: 'FFFFF11111' }, -2);
  // Caro: usó la palabra pero sin reel → a la palabra sí, a ningún reel
  await evento({ manychat_id: '3', instagram: 'caro', tipo: 'escribio', palabra: 'guia' }, -3);
  await agendar(caro, 1, -2);
  // Dina: sin ManyChat, pero su link de agenda traía el código del reel 2
  await admin(db, `update contactos set utm_content = 'FFFFF22222' where id = $1`, [dina]);
  await agendar(dina, 1, -1);

  const m = await marketing(ID.dueno);
  const r = Object.fromEntries(m.contenidos.map((c) => [c.codigo, c]));
  assert.deepEqual(r.FFFFF11111.total, { comentaron: 2, conversaron: 1, agendaron: 1, asistieron: 1, ventas: 1, cobrado: 500 });
  assert.equal(r.FFFFF22222.total.agendaron, 1, 'Dina, por utm_content');
  assert.equal(r.FFFFF22222.total.ventas, 0);
  assert.equal(r.FFFFF33333.total, null, 'sin rastro: SIN DATO');
  assert.equal(m.embudo.agendas, 4);
  assert.equal(m.embudo.agendas_con_reel, 2);
  assert.equal(m.embudo.ventas, 1);
  assert.equal(m.embudo.ventas_con_reel, 1);
  assert.equal(Number(m.embudo.cobrado), 500);
  const [g] = m.palabras;
  assert.equal(g.palabra, 'GUIA');
  assert.deepEqual([g.usaron, g.sin_reel, g.agendaron, g.ventas, g.reels], [2, 1, 2, 1, 3]);

  // Quien no ve la plata recibe vacío, no cero
  const s = await marketing(ID.setter);
  assert.equal(s.embudo.cobrado, null);
  assert.equal(s.contenidos.find((c) => c.codigo === 'FFFFF11111').total.cobrado, null);
  assert.equal(s.contenidos.find((c) => c.codigo === 'FFFFF11111').total.ventas, 1);
  assert.equal(s.palabras[0].cobrado, null);
});

test('la persona se enlaza aunque su contacto se cree después, y dos cuentas de ManyChat no duplican una venta', async () => {
  await limpiar();
  await importar('meta', { medido_el: await mediodia(0), piezas: [pieza('GGGGG11111', D(-5), 100), pieza('GGGGG22222', D(-5), 100)] });
  await evento({ manychat_id: '10', instagram: 'eva', tipo: 'comento', reel: 'GGGGG11111' }, -4);
  await evento({ manychat_id: '11', instagram: 'eva', tipo: 'comento', reel: 'GGGGG22222' }, -3);
  const eva = await contacto('eva');
  await vender(eva, await agendar(eva, -1, -2), -1, 300);
  const m = await marketing(ID.dueno);
  assert.equal(m.contenidos.reduce((s, c) => s + c.total.ventas, 0), 1);
  assert.equal(m.contenidos.find((c) => c.codigo === 'GGGGG11111').total.cobrado, 300);
});

test('múltiplo: contra la mediana del mismo tipo a la misma edad; con pocas piezas, SIN DATO', async () => {
  await limpiar();
  const cod = (i) => `HHHHH0000${i}`;
  // Cinco reels viejos: a los 3 días tenían 100…500 vistas; hoy tienen muchas más
  for (let i = 1; i <= 4; i++) {
    await importar('meta', { medido_el: await mediodia(-20 - i + 3), piezas: [pieza(cod(i), await mediodia(-20 - i), i * 100)] });
    await importar('meta', { medido_el: await mediodia(0), piezas: [pieza(cod(i), await mediodia(-20 - i), i * 10000)] });
  }
  await importar('meta', { medido_el: await mediodia(0), piezas: [pieza('HHHHHNUEVO', await mediodia(-3), 900)] });
  let n = (await marketing(ID.dueno)).contenidos.find((c) => c.codigo === 'HHHHHNUEVO');
  assert.equal(n.multiplo, null, 'con 4 piezas no hay mediana');
  assert.equal(n.comparadas, 4);
  await importar('meta', { medido_el: await mediodia(-22), piezas: [pieza(cod(5), await mediodia(-25), 500)] });
  await importar('meta', { medido_el: await mediodia(0), piezas: [{ ...pieza('HHHHHFOTO1', await mediodia(-10), 99999), tipo: 'imagen' }] });
  n = (await marketing(ID.dueno)).contenidos.find((c) => c.codigo === 'HHHHHNUEVO');
  assert.deepEqual([Number(n.mediana), n.base, n.comparadas, Number(n.multiplo)], [300, 'misma_edad', 5, 3]);
});

test('ManyChat y EOD se comparan solo en los días que midieron los dos, y nunca se suman', async () => {
  await limpiar();
  await evento({ manychat_id: '1', tipo: 'conversacion' }, -2);
  await evento({ manychat_id: '2', tipo: 'conversacion' }, -2);
  await evento({ manychat_id: '3', tipo: 'conversacion' }, -1);
  await v(db, ID.setter, `select fn_guardar_dia($1::date, 9, 1, 3)`, [D(-4)]); // antes de que existiera ManyChat
  await v(db, ID.setter, `select fn_guardar_dia($1::date, 5, 1, 3)`, [D(-2)]);
  await guardarEod(db, ID.setter, D(-1), 6, 2, 'Precio', 'Nada', null, 4);
  // Un día en que un setter cargó conversaciones y otro no: no se compara a medias
  await evento({ manychat_id: '4', tipo: 'conversacion' }, 0);
  await guardarEod(db, ID.setter, D(0), 0, 0, 'Precio', 'Nada', null, 7);
  await admin(db, `insert into reportes_dia (fecha, setter_id, calendarios_enviados, guardado_por) values ($1, $2, 0, $2)`, [D(0), ID.dueno]);
  await agendar(await contacto('fer'), 1, -1);
  const { embudo: e } = await marketing(ID.dueno);
  assert.equal(e.conversaron, 4);
  assert.deepEqual(e.comparacion.conversaciones, { dias: 2, eod: 9, otra: 3 });
  assert.deepEqual([e.eod.conversaciones, e.eod.dias_conversaciones, e.eod.dias], [25, 4, 4]);
  assert.deepEqual(e.comparacion.agendas, { dias: 1, eod: 2, otra: 1 });
  assert.equal(e.eod.calendarios, 12);
});

test('un reembolso baja lo cobrado, y un reel viejo que trae gente esta semana aparece aparte', async () => {
  await limpiar();
  await importar('meta', { medido_el: await mediodia(0), piezas: [pieza('IIIII11111', D(-40), 100)] });
  await evento({ manychat_id: '1', instagram: 'gil', tipo: 'comento', reel: 'IIIII11111' }, -3);
  const gil = await contacto('gil');
  const venta = await vender(gil, await agendar(gil, -1, -2), -1, 400);
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 100, 'Parcial')`, [venta]);
  const [c] = (await marketing(ID.dueno)).contenidos;
  assert.equal(c.en_rango, false);
  assert.equal(c.periodo.personas, 1);
  assert.equal(Number(c.periodo.cobrado), 300);
  assert.equal((await marketing(ID.dueno, D(-20), D(-10))).contenidos.length, 0);
});

test('fechas: por defecto la semana de lunes a domingo; al revés o demasiado largo, avisa', async () => {
  const m = await v(db, ID.dueno, 'select fn_marketing()');
  assert.equal(new Date(m.desde + 'T12:00:00Z').getUTCDay(), 1);
  assert.equal(sumarDias(m.desde, 6), m.hasta);
  await assert.rejects(marketing(ID.dueno, HOY, D(-1)), /anterior/);
  await assert.rejects(marketing(ID.dueno, D(-500), HOY), /400 días/);
});

test('las métricas van y vuelven en el respaldo', async () => {
  await limpiar();
  await importar('meta', { medido_el: await mediodia(0), piezas: [pieza('JJJJJ11111', D(-2), 100)], cuenta: [{ fecha: D(-1), vistas: 9 }] });
  const c = await contacto('hana');
  await evento({ manychat_id: '1', instagram: 'hana', tipo: 'comento', palabra: 'GUIA', reel: 'JJJJJ11111' }, -1);
  await agendar(c, 1, 0);
  const [{ r }] = await admin(db, 'select interno.exportar() as r');
  const nueva = await baseNueva({ usuarios: false });
  for (const p of r.tablas.perfiles) await nueva.query('insert into auth.users (id, email) values ($1, $2)', [p.id, p.email]);
  await admin(nueva, 'select interno.restaurar($1::jsonb)', [JSON.stringify(r)]);
  assert.deepEqual(await v(nueva, ID.dueno, 'select fn_marketing($1::date, $2::date)', [D(-6), HOY]).then((x) => x.contenidos), (await marketing(ID.dueno)).contenidos);
});
