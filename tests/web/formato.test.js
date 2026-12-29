// Fechas y plata en distintos países (incluye los que cambian la hora).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { celdaCsv, crearFormato, finMes, inicioMes, sumarDias, sumarMeses } from '../../web/src/formato.ts';

const region = (zona_horaria, extra = {}) => crearFormato({ zona_horaria, idioma: 'es-PE', simbolo: 'US$', decimales: 2, ...extra });

test('la hora que se escribe es la del negocio, también con horario de verano', () => {
  const casos = [
    ['America/Lima', '2026-07-01T15:00', '2026-07-01T20:00:00.000Z'],
    ['America/Argentina/Buenos_Aires', '2026-07-01T15:00', '2026-07-01T18:00:00.000Z'],
    ['Europe/Madrid', '2026-01-15T10:00', '2026-01-15T09:00:00.000Z'],
    ['Europe/Madrid', '2026-07-15T10:00', '2026-07-15T08:00:00.000Z'],
    ['America/Santiago', '2026-01-15T10:00', '2026-01-15T13:00:00.000Z'],
    ['America/New_York', '2026-07-15T23:30', '2026-07-16T03:30:00.000Z'],
  ];
  for (const [zona, local, utc] of casos) assert.equal(region(zona).deInputLocal(local), utc, `${zona} ${local}`);
});

test('ida y vuelta: cada hora de un año vuelve igual en todas las zonas', () => {
  for (const zona of ['America/Lima', 'America/Mexico_City', 'America/Santiago', 'America/New_York', 'Europe/Madrid', 'Pacific/Auckland']) {
    const f = region(zona);
    for (let ts = Date.UTC(2026, 0, 1); ts < Date.UTC(2027, 0, 1); ts += 3 * 3600e3) {
      const local = f.aInputLocal(new Date(ts).toISOString());
      assert.equal(f.aInputLocal(f.deInputLocal(local)), local, `${zona} ${local}`);
    }
  }
});

test('la hora que no existe (cuando se adelanta el reloj) pasa a la siguiente; lo mal escrito se rechaza', () => {
  const f = region('Europe/Madrid');
  assert.equal(f.aInputLocal(f.deInputLocal('2026-03-29T02:30')), '2026-03-29T03:30');
  for (const malo of ['', 'ayer', '2026-13-45T10:00', '2026-01-01']) assert.equal(f.deInputLocal(malo), null, malo);
});

test('un día suelto nunca se corre, y un instante cae en el día del negocio', () => {
  for (const zona of ['Pacific/Auckland', 'America/Lima', 'Pacific/Honolulu']) assert.equal(region(zona).fecha('2026-03-01'), '01/03/2026', zona);
  assert.equal(region('America/Lima').diaLocal('2026-03-01T03:00:00Z'), '2026-02-28');
  assert.equal(region('Europe/Madrid').diaLocal('2026-03-01T03:00:00Z'), '2026-03-01');
  assert.equal(region('America/Lima').fecha(null), '—');
});

test('plata: símbolo, centavos, negativos y SIN DATO (nunca cero)', () => {
  const us = region('America/Lima');
  assert.equal(us.dinero(1234.5), 'US$ 1,234.50');
  assert.equal(us.dinero('-20'), '−US$ 20.00');
  assert.equal(us.dinero(0), 'US$ 0.00');
  for (const vacio of [null, undefined, '', 'abc']) assert.equal(us.dinero(vacio), 'SIN DATO');
  const clp = region('America/Santiago', { idioma: 'es-CL', simbolo: '$', decimales: 0 });
  assert.equal(clp.dinero(1234567), '$ 1.234.567');
  assert.equal(us.pct(null), 'SIN DATO');
  assert.equal(us.num(null), 'SIN DATO');
});

test('repartir en cuotas siempre suma exacto, con y sin centavos', () => {
  const us = region('America/Lima');
  const clp = region('America/Santiago', { decimales: 0 });
  assert.deepEqual(us.repartir(100, 3), [33.33, 33.33, 33.34]);
  assert.deepEqual(clp.repartir(100000, 3), [33333, 33333, 33334]);
  for (const [f, total] of [[us, 1199.99], [us, 0.1], [clp, 999999]]) {
    for (let n = 1; n <= 12; n++) assert.equal(f.redondear(f.repartir(total, n).reduce((a, b) => a + b, 0)), total, `${total} en ${n}`);
  }
});

test('meses y días', () => {
  assert.equal(finMes('2028-02-10'), '2028-02-29');
  assert.equal(inicioMes('2026-11-24'), '2026-11-01');
  assert.equal(sumarMeses('2026-12-01', 1), '2027-01-01');
  assert.equal(sumarDias('2026-12-31', 1), '2027-01-01');
});

test('CSV: lo que escribió un lead no se ejecuta como fórmula en Excel; los números quedan igual', () => {
  for (const [v, esperado] of [['=HYPERLINK("https://malo.test")', '"\'=HYPERLINK(""https://malo.test"")"'], ['@SUM(1)', "'@SUM(1)"], ['+cmd|x', "'+cmd|x"], ['-2+3+cmd', "'-2+3+cmd"], ['\t=1', "'\t=1"],
    ['-100.00', '-100.00'], [-5, '-5'], ['+51 987 654 321', '+51 987 654 321'], ['Ana; Pérez', '"Ana; Pérez"'], [null, ''], ['a=b', 'a=b']]) assert.equal(celdaCsv(v), esperado);
});
