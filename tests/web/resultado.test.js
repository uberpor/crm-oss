// El resultado de la llamada en una sola pregunta (web/src/resultado.ts): qué se pide y qué llega a la base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardarResultado, noCalificaVieja, notaGuardada, preguntas, respuestaGuardada, RESPUESTAS } from '../../web/src/resultado.ts';

const nueva = { estado: 'agendada', resultado: null, calificado: null, objecion_principal: null, sena: null, nota_resultado: null };
const form = (respuesta, extra = {}) => ({ respuesta, califica: true, objecion: '', sena: '', grabacion: '', nota: '', motivo: '', ...extra });
const datos = (r, extra, l = nueva) => guardarResultado('x', form(r, extra), l).datos;

test('una llamada sin resultado no trae nada marcado', () => assert.equal(respuestaGuardada(nueva), null));

test('cada respuesta guarda un estado y un resultado, y al volver a abrirla se reconoce', () => {
  const esperado = {
    compro: ['asistio', 'venta'], piensa: ['asistio', 'seguimiento'], no_compro: ['asistio', 'no_compra'], no_se_presento: ['no_show', null], cancelo: ['cancelada', null],
  };
  assert.deepEqual(Object.keys(RESPUESTAS).sort(), [...Object.keys(esperado), 'no_califica'].sort());
  for (const [r, [estado, resultado]] of Object.entries(esperado)) {
    const g = guardarResultado('x', form(r), nueva);
    assert.equal(g.fn, 'fn_resultado_llamada');
    assert.deepEqual([g.datos.p_estado, g.datos.p_resultado], [estado, resultado], r);
    assert.equal(respuestaGuardada({ estado, resultado, calificado: null }), r);
  }
  assert.equal(RESPUESTAS.piensa.texto, 'Seguimiento');
});

test('no califica: se descalifica con su motivo, sin asistencia; sin motivo no se guarda', () => {
  assert.deepEqual(guardarResultado('x', form('no_califica', { motivo: ' Sin capital ', grabacion: 'https://fathom.video/x', sena: '5' }), nueva),
    { fn: 'fn_descalificar_llamada', datos: { p_llamada_id: 'x', p_motivo: 'Sin capital' }, resultado: null, sena: null });
  assert.throws(() => guardarResultado('x', form('no_califica', { nota: 'algo' }), nueva), /por qué no califica/);
  assert.equal(respuestaGuardada({ estado: 'cancelada', resultado: null, calificado: false }), 'no_califica');
});

test('llegó y no calificaba: no compró, con asistencia y calificado en no', () => {
  const d = datos('no_compro', { califica: false });
  assert.deepEqual([d.p_estado, d.p_resultado, d.p_calificado], ['asistio', 'no_compra', false]);
});

test('el link de Fathom se pide solo si hubo llamada; la nota, siempre menos en no califica', () => {
  const ve = (campo) => Object.keys(RESPUESTAS).filter((r) => preguntas(r, nueva)[campo]).sort();
  assert.deepEqual(ve('grabacion'), ['compro', 'no_compro', 'piensa']);
  assert.deepEqual(ve('nota'), ['cancelo', 'compro', 'no_compro', 'no_se_presento', 'piensa']);
  assert.deepEqual(ve('motivo'), ['no_califica']);
  assert.equal(preguntas(null, nueva).nota, false);
  assert.equal(datos('compro').p_grabacion_url, null, 'no es obligatorio');
});

test('no se guarda lo que la pantalla no pregunta: link, seña u objeción escritos antes de cambiar de respuesta', () => {
  const d = datos('no_se_presento', { sena: '200', objecion: 'Precio', grabacion: 'https://fathom.video/x', nota: ' No contestó ' });
  assert.deepEqual([d.p_sena, d.p_objecion_principal, d.p_calificado, d.p_grabacion_url, d.p_nota], [null, null, null, null, 'No contestó']);
  assert.equal(datos('compro', { sena: '200' }).p_sena, 200);
});

test('un dato que ya estaba guardado se sigue viendo, para no borrarlo a escondidas', () => {
  const guardada = { ...nueva, estado: 'asistio', resultado: 'no_compra', objecion_principal: 'Precio', sena: 100 };
  assert.equal(preguntas('no_compro', guardada).sena, true);
  assert.equal(preguntas('compro', guardada).objecion, true);
  assert.equal(preguntas('compro', nueva).objecion, false);
});

test('un «No califica» de antes no trae nada marcado: guardar sin elegir no cambia los números', () => {
  const vieja = { estado: 'asistio', resultado: 'no_califica', calificado: false };
  assert.equal(respuestaGuardada(vieja), null);
  assert.equal(noCalificaVieja(vieja), true);
  assert.equal(noCalificaVieja({ estado: 'asistio', resultado: 'no_compra' }), false);
});

test('la nota y el motivo se separan al volver a abrir', () => {
  const n = (nota_resultado, x = { estado: 'cancelada', calificado: false }) => notaGuardada({ ...x, nota_resultado });
  assert.deepEqual(n('Descalificada: Sin capital'), { nota: '', motivo: 'Sin capital' });
  assert.deepEqual(n('Llamó ayer · Descalificada: Sin\ncapital'), { nota: 'Llamó ayer', motivo: 'Sin\ncapital' });
  assert.deepEqual(n(null), { nota: '', motivo: '' });
  assert.deepEqual(n('Descalificada: x', { estado: 'asistio', calificado: true }), { nota: 'Descalificada: x', motivo: '' });
});
