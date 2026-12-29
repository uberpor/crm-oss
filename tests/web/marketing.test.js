// El CSV y el resumen del domingo (web/src/marketing.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerCsv, leerDecimal, leerEntero, partirCsv, PLANTILLA_CSV, resumir, semanaDe } from '../../web/src/marketing.ts';

const L = 'https://www.instagram.com/reel/AAAAA11111/';

test('semana: siempre de lunes a domingo', () => {
  assert.deepEqual(semanaDe('2026-12-20'), ['2026-12-14', '2026-12-20']); // domingo
  assert.deepEqual(semanaDe('2026-12-21'), ['2026-12-21', '2026-12-27']); // lunes
  assert.deepEqual(semanaDe('2027-01-01'), ['2026-12-28', '2027-01-03']);
});

test('números: miles, vacío como SIN DATO y nunca un cero inventado', () => {
  for (const [v, n] of [['12345', 12345], ['12.345', 12345], ['1,234,567', 1234567], ['0', 0], ['', null], ['—', null], ['SIN DATO', null], ['1.5', undefined], ['12,34', undefined], ['1.2K', undefined], ['1.234,567', undefined]]) {
    assert.equal(leerEntero(v), n, v);
  }
  for (const [v, n] of [['7,5', 7.5], ['42.5%', 42.5], ['8 s', 8], ['', null], ['ocho', undefined]]) assert.equal(leerDecimal(v), n, v);
});

test('CSV: comillas, saltos de línea dentro de una celda y los tres separadores', () => {
  assert.deepEqual(partirCsv('\uFEFFa;b\r\n"x;1";"di ""hola""\ny chau"\r\n\r\n'), [['a', 'b'], ['x;1', 'di "hola"\ny chau']]);
  assert.deepEqual(partirCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.throws(() => partirCsv('a,b\n"x,1'), /comillas/);
});

test('publicaciones: reconoce encabezados en español e inglés, y avisa lo que no usa', () => {
  const r = leerCsv(`Link;Publicado;Tipo;Título;Palabra clave;Vistas;Alcance;Segundos promedio;Tasa de salto %;Color\n${L};2026-12-18;Reel;Hola;guia;1.200;;7,5;42,5;rojo`);
  assert.deepEqual(r, { clase: 'piezas', errores: [], ignoradas: ['Color'], aviso: null,
    filas: [{ permalink: L, publicado_el: '2026-12-18', tipo: 'reel', titulo: 'Hola', palabra_clave: 'guia', vistas: 1200, alcance: null, segundos_promedio: 7.5, tasa_salto: 0.425 }] });
  const en = leerCsv(`Permalink,Publish time,Post type,Views,Saves\n${L},12/18/2026 09:30,IG reel,900,4`);
  assert.deepEqual([en.filas[0].publicado_el, en.filas[0].tipo, en.filas[0].guardados], ['2026-12-18', 'reel', 4]);
  assert.match(en.aviso, /mes\/día/);
  assert.deepEqual(leerCsv(PLANTILLA_CSV.join(';') + `\n${L};2026-12-18${';'.repeat(11)}`).ignoradas, [], 'la plantilla propia se lee entera');
});

test('fechas dudosas: avisa; mezcladas o imposibles, no deja importar', () => {
  assert.match(leerCsv(`Link,Publicado,Vistas\n${L},03/04/2026,1`).aviso, /revísalas/);
  assert.throws(() => leerCsv(`Link,Publicado\n${L},18/12/2026\n${L},12/18/2026`), /mezcla/);
  assert.match(leerCsv(`Link,Publicado\n${L},2026-02-31`).errores[0], /Fila 2: no entiendo «2026-02-31»/);
});

test('un dato que no se entiende frena la importación, con su fila', () => {
  const r = leerCsv(`Link,Publicado,Vistas\n${L},2026-12-18,1.2K\nhttps://otra.com/x,2026-12-18,5`);
  assert.equal(r.errores.length, 2);
  assert.match(r.errores[0], /Fila 2.*1\.2K.*Vistas/);
  assert.match(r.errores[1], /Fila 3.*otra\.com/);
  assert.match(leerCsv(`Link,Vistas\n${L},5`).errores[0], /Publicado/);
  assert.throws(() => leerCsv('Nombre,Vistas\nx,1'), /«Link»/);
  assert.throws(() => leerCsv(`Link,Publicado,Vistas,Views\n${L},2026-12-18,1,2`), /mismo dato/);
  assert.throws(() => leerCsv('Link,Vistas'), /no tiene filas/);
});

test('cuenta por día: los seguidores nuevos pueden bajar', () => {
  const r = leerCsv('Fecha,Seguidores,Seguidores nuevos,Vistas\n2026-12-18,1200,-3,5000');
  assert.deepEqual([r.clase, r.errores, r.filas], ['cuenta', [], [{ fecha: '2026-12-18', seguidores: 1200, seguidores_nuevos: -3, vistas: 5000 }]]);
});

test('resumen: un reel sin rastro no se acusa de no traer agendas', () => {
  const trajo = (agendaron, ventas = 0) => ({ comentaron: 5, conversaron: 2, agendaron, asistieron: 0, ventas, cobrado: null, personas: 5 });
  const c = (id, multiplo, total, en_rango = true, edad = 5) => ({ id, edad, multiplo, total, periodo: total, en_rango });
  const r = resumir({ contenidos: [c('a', 2.1, trajo(0)), c('b', 3, null), c('c', 0.5, trajo(2, 1)), c('d', null, trajo(0)), c('viejo', 4, trajo(1), false), c('ayer', 1.2, trajo(0), true, 1)] });
  const ids = (x) => x.map((y) => y.id);
  assert.deepEqual(ids(r.rindieron), ['b', 'a']);
  assert.deepEqual(ids(r.trajeron), ['c', 'viejo']);
  assert.deepEqual(ids(r.sinAgendas), ['a']);
  assert.deepEqual(ids(r.temprano), ['ayer'], 'un reel de ayer todavía no se juzga');
  assert.deepEqual(ids(r.sinRastro), ['b']);
  assert.deepEqual(ids(r.sinComparar), ['d']);
});

test('avisos de la conexión: con margen antes de vencer, y nada cuando todo va bien', async () => {
  const { avisosMetricas } = await import('../../web/src/marketing.ts');
  const T = Date.parse('2026-12-20T15:00:00Z');
  const en = (d) => new Date(T + d * 86400e3).toISOString();
  const permiso = (x) => ({ conectada_el: en(-40), vence_el: null, renovada_el: null, error: null, error_el: null, ...x });
  const tipos = (x) => avisosMetricas({ ultima_ok: en(-0.2), fallo: null, diaria: null, permiso: null, ...x }, T).map((a) => `${a.tipo}${a.grave ? '!' : ''}`);
  assert.deepEqual(tipos({}), []);
  assert.deepEqual(tipos({ permiso: permiso({ vence_el: en(40) }) }), []);
  assert.deepEqual(tipos({ permiso: permiso({ vence_el: en(29) }) }), [], 'recién empieza a intentar renovarlo');
  assert.deepEqual(tipos({ permiso: permiso({ vence_el: en(24), error: 'x' }) }), ['permiso_no_renueva']);
  assert.deepEqual(tipos({ permiso: permiso({ vence_el: en(6), error: 'x' }) }), ['permiso_no_renueva!']);
  assert.deepEqual(tipos({ permiso: permiso({ vence_el: en(-1) }) }), ['permiso_vencido!']);
  assert.deepEqual(tipos({ permiso: permiso({ conectada_el: en(-1), error: 'x' }) }), [], 'las primeras 24 horas Meta no deja renovar');
  assert.deepEqual(tipos({ permiso: permiso({ conectada_el: en(-5), error: 'x' }) }), ['permiso_no_renueva']);
  const [sinFecha] = avisosMetricas({ ultima_ok: null, fallo: null, diaria: null, permiso: permiso({ conectada_el: en(-61) }) }, T);
  assert.deepEqual([sinFecha.tipo, sinFecha.seguro], ['permiso_vencido', false], 'sin fecha conocida no afirma que venció');
  const diaria = (x) => ({ programada_el: en(-10), ultimo_el: en(-0.1), sin_respuesta: false, ...x });
  assert.deepEqual(tipos({ diaria: diaria() }), []);
  assert.deepEqual(tipos({ diaria: diaria({ sin_respuesta: true }) }), ['sin_respuesta!']);
  assert.deepEqual(tipos({ diaria: diaria({ sin_respuesta: true, ultimo_el: en(-0.001) }) }), [], 'acaba de llamarse: todavía puede contestar');
  assert.deepEqual(tipos({ ultima_ok: en(-3), diaria: diaria({ ultimo_el: en(-3) }) }), ['diaria_atrasada!']);
  assert.deepEqual(tipos({ ultima_ok: null, diaria: diaria({ programada_el: en(-0.5), ultimo_el: null }) }), [], 'recién encendida');
});
