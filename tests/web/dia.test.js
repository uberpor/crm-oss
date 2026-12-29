// El día de trabajo en orden de hora (web/src/dia.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuantoFalta, momento, partirDia, resumenDelDia } from '../../web/src/dia.ts';

const AHORA = Date.parse('2026-05-05T15:20:00Z');
const llamada = (hora, estado = 'agendada', duracion_min = 45) => ({ inicio: `2026-05-05T${hora}:00Z`, duracion_min, estado });

test('la llamada que toca es la que está en curso o la próxima agendada; una con resultado no se destaca', () => {
  const pasada = llamada('14:00');
  const enCurso = llamada('15:00');
  const luego = llamada('16:00');
  assert.deepEqual([pasada, enCurso, luego].map((l) => momento(l, AHORA)), ['pasada', 'en_curso', 'por_venir']);
  assert.deepEqual(partirDia([luego, enCurso, pasada], AHORA), { antes: [pasada], siguiente: enCurso, despues: [luego] });
  const yaCargada = llamada('15:00', 'asistio');
  assert.deepEqual(partirDia([luego, yaCargada, pasada], AHORA), { antes: [pasada, yaCargada], siguiente: luego, despues: [] });
});

test('sin llamadas por delante no se destaca ninguna, y ninguna se pierde', () => {
  const dia = [llamada('13:00'), llamada('14:00', 'no_show'), llamada('18:00', 'cancelada')];
  const p = partirDia(dia, AHORA);
  assert.equal(p.siguiente, null);
  assert.equal(p.antes.length + p.despues.length, dia.length);
});

test('cuánto falta se dice en minutos u horas', () => {
  assert.equal(cuantoFalta('2026-05-05T15:20:30Z', AHORA), 'En 1 min');
  assert.equal(cuantoFalta('2026-05-05T16:00:00Z', AHORA), 'En 40 min');
  assert.equal(cuantoFalta('2026-05-05T17:20:00Z', AHORA), 'En 2 h');
  assert.equal(cuantoFalta('2026-05-05T17:30:00Z', AHORA), 'En 2 h 10 min');
  assert.equal(cuantoFalta('2026-05-05T15:00:00Z', AHORA), 'En curso');
});

test('el resumen del día se lee como una frase, en singular y en plural', () => {
  assert.equal(resumenDelDia({ quedan: 0, sinResultado: 0 }), 'No quedan llamadas hoy.');
  assert.equal(resumenDelDia({ quedan: 1, sinResultado: 1 }), 'Queda 1 llamada hoy. Falta cargar 1 resultado.');
  assert.equal(resumenDelDia({ quedan: 3, sinResultado: 2, ventasSinRegistrar: 1, cobros: 4 }), 'Quedan 3 llamadas hoy. Falta cargar 2 resultados, registrar 1 venta y cobrar 4 cuotas.');
});
