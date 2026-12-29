// Mensaje de triage y respuestas pegadas a mano (web/src/leads.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bloquesDelRol, capa, leerRespuestas, mensajeSeguimiento, pasosConfirmacion, mensajeTriage } from '../../web/src/leads.ts';
import { CLIENTE } from '../../web/src/cliente.ts';

const TEXTOS = { mensaje: 'Hola {nombre}, confirmemos tu aplicación:', cierre: '¿Todo correcto?' };

test('triage: saludo con el primer nombre, sin las preguntas de contacto, y el nombre corto del scoring', () => {
  const m = mensajeTriage('  Ana   María Torres ', [
    { pregunta: '¿Cuál es tu Instagram?', respuesta: '@ana' },
    { pregunta: 'Número de WhatsApp', respuesta: '+51 987 654 321' },
    { pregunta: '¿A qué te dedicas?', respuesta: 'Tengo   una agencia' },
    { pregunta: '¿Cuánto puedes invertir?', respuesta: '2.000' },
    { pregunta: '¿Algo más?', respuesta: '   ' },
  ], [{ nombre: 'Cuánto puede invertir', capa: 'calificacion', respuesta: '2.000', puntos: 5, minimo: -10, maximo: 5 }], TEXTOS);
  assert.equal(m, 'Hola Ana, confirmemos tu aplicación:\n\n• A qué te dedicas: Tengo una agencia\n• Cuánto puede invertir: 2.000\n\n¿Todo correcto?');
});

test('triage: una respuesta muy larga se corta y sin nombre no queda «Hola ,»', () => {
  const m = mensajeTriage('', [{ pregunta: 'Costo', respuesta: 'x'.repeat(400) }], [], TEXTOS);
  assert.match(m, /^Hola, confirmemos/);
  assert.ok(m.includes('x'.repeat(299) + '…') && !m.includes('x'.repeat(300)));
});

test('triage: sin textos propios usa los de cliente.json', () => {
  const m = mensajeTriage('Luis', [{ pregunta: 'Ocupación', respuesta: 'Empresario' }]);
  assert.ok(m.startsWith(CLIENTE.triage.mensaje.replaceAll('{nombre}', 'Luis')) && m.endsWith(CLIENTE.triage.cierre), m);
});

test('respuestas pegadas: «¿Pregunta?: respuesta», «Pregunta: respuesta» y «¿Pregunta? respuesta»', () => {
  assert.deepEqual(leerRespuestas('¿A qué te dedicas?: Tengo una tienda\nPresupuesto: 1.500 dólares (a las 10:30)\n\n¿Cuándo empiezas? Ya mismo\nlínea sin pregunta'), [
    { pregunta: '¿A qué te dedicas?', respuesta: 'Tengo una tienda' },
    { pregunta: 'Presupuesto', respuesta: '1.500 dólares (a las 10:30)' },
    { pregunta: '¿Cuándo empiezas?', respuesta: 'Ya mismo' },
  ]);
  assert.deepEqual(leerRespuestas('Pregunta:   '), []);
  assert.deepEqual(leerRespuestas('¿A qué te dedicas? ¿Y tu trabajo?: Soy empresaria\nInversión:1500'), [
    { pregunta: '¿A qué te dedicas? ¿Y tu trabajo?', respuesta: 'Soy empresaria' }, { pregunta: 'Inversión', respuesta: '1500' }]);
});

test('capa: con coma decimal o SIN DATO, nunca 0', () => {
  assert.equal(capa(7.5), '7,5 / 10');
  assert.equal(capa(10), '10 / 10');
  assert.equal(capa(null), 'SIN DATO');
});

test('seguimiento: {nombre} es el primer nombre y sin nombre no queda una coma suelta', () => {
  assert.equal(mensajeSeguimiento(' Ana María ', '{nombre}, ¿puede entrar a la llamada?'), 'Ana, ¿puede entrar a la llamada?');
  assert.equal(mensajeSeguimiento('', '{nombre}, ¿puede entrar a la llamada?'), '¿puede entrar a la llamada?');
});

test('confirmación: cada paso sale con los datos puestos, en la hora del negocio', () => {
  const datos = { nombre: 'Ana María', closer: 'Diego Pérez', quien: 'Sara Setter', dia: 'miércoles 23 de diciembre', hora: '18:30', fecha: '23/12' };
  const pasos = pasosConfirmacion(datos, [
    { titulo: 'Crea el grupo', copiar: 'Llamada {nombre} {fecha}' },
    { titulo: 'Escribe por privado', mensaje: '¿Cómo estás, {nombre}? Te escribe {quien}, del equipo de {marca}. Hablas con {closer}.', whatsapp: true },
    { titulo: 'Confirma', mensaje: 'Quedó para el {dia} a las {hora} (hora de {zona}). ¿Es correcto?' }]);
  assert.deepEqual([pasos[0].copiar, pasos[0].mensaje], ['Llamada Ana 23/12', undefined]);
  assert.equal(pasos[1].mensaje, `¿Cómo estás, Ana? Te escribe Sara, del equipo de ${CLIENTE.marca}. Hablas con Diego.`);
  assert.equal(pasos[1].whatsapp, true);
  assert.equal(pasos[2].mensaje, `Quedó para el miércoles 23 de diciembre a las 18:30 (hora de ${CLIENTE.hora_de}). ¿Es correcto?`);
  const uno = (d, mensaje) => pasosConfirmacion({ ...datos, ...d }, [{ titulo: 'x', mensaje }])[0].mensaje;
  assert.equal(uno({ nombre: '' }, '¿Cómo estás, {nombre}? Hola.'), '¿Cómo estás? Hola.', 'sin nombre no queda una coma suelta');
  assert.equal(uno({}, 'Hola {otro}'), 'Hola {otro}', 'una llave desconocida queda como está');
  assert.equal(uno({ quien: undefined }, 'Soy {quien}'), 'Soy Diego', 'si no se dice quién confirma, es el closer');
  assert.equal(uno({ dia: 'jueves 24 de diciembre', hora: '00:30', zona: 'España' }, '{dia} a las {hora} (hora de {zona})'), 'jueves 24 de diciembre a las 00:30 (hora de España)');
  for (const p of pasosConfirmacion(datos)) assert.doesNotMatch(`${p.titulo}${p.copiar}${p.mensaje}`, /\{\w+\}/, 'los de cliente.json quedan sin llaves');
});

test('bloques por rol: triage para el setter; la confirmación, para quien diga cliente.json', () => {
  const conSetter = { setter: {}, closer: {} };
  const ve = (rol, administra, roles, confirma) => { const b = bloquesDelRol(rol, administra, roles, confirma); return [b.triage, b.confirmacion]; };
  assert.deepEqual([ve('setter', false, conSetter, 'closer'), ve('closer', false, conSetter, 'closer')], [[true, false], [false, true]]);
  assert.deepEqual([ve('setter', false, conSetter, 'setter'), ve('closer', false, conSetter, 'setter')], [[true, true], [false, false]]);
  for (const confirma of ['closer', 'setter']) {
    assert.deepEqual(ve('director', true, conSetter, confirma), [true, true]);
    assert.deepEqual(ve('entrega', false, conSetter, confirma), [false, false]);
    assert.deepEqual(ve('closer', false, { closer: {} }, confirma), [true, true], 'sin setter, las dos son del closer');
  }
});
