import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { baseNueva, ID, montoRe, q, v, admin, hoyLocal, sumarDias } from './ayuda.js';

let db;
before(async () => { db = await baseNueva(); });

const HOY = hoyLocal();
const MES_INI = HOY.slice(0, 8) + '01';
const n = (x) => (x === null || x === undefined ? x : Number(x));

async function clienteConLlamada(nombre) {
  const c = await v(db, ID.dueno, `select fn_crear_contacto(p_nombre => $1)`, [nombre]);
  const l = await v(db, ID.dueno,
    `select fn_agendar_llamada($1, now() - interval '1 hour', p_agendada_el => now() - interval '2 days')`, [c]);
  await v(db, ID.dueno, `select fn_resultado_llamada($1, 'asistio', 'venta')`, [l]);
  return { c, l };
}
const venta = async (id) => (await admin(db, 'select * from v_ventas where id = $1', [id]))[0];
const cuotas = async (id) => admin(db, 'select * from cobros where venta_id = $1 order by n_cuota', [id]);
const plata = async (desde = MES_INI, hasta = sumarDias(HOY, 0)) =>
  v(db, ID.entrega, `select fn_plata($1::date, $2::date)`, [desde, hasta]);

test('venta de pago único sin cuotas: una cuota que vence el día del cierre', async () => {
  const { c, l } = await clienteConLlamada('Ana');
  const id = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa 1 a 1', 1800, p_llamada_id => $2)`, [c, l]);
  const f = await venta(id);
  assert.equal(f.plan_pago, 'unico');
  assert.equal(f.n_cuotas, 1);
  assert.equal(f.estado, 'activa');
  assert.equal(f.closer_id, ID.dueno);
  assert.equal(n(f.pendiente), 1800);
  const [cu] = await cuotas(id);
  assert.equal(cu.vence_el.toISOString().slice(0, 10), HOY);
  const [ct] = await admin(db, 'select etapa from contactos where id = $1', [c]);
  assert.equal(ct.etapa, 'cliente');
  const [h] = await admin(db, 'select cliente_el from v_hitos_contacto where contacto_id = $1', [c]);
  assert.ok(h.cliente_el);
});

test('venta en cuotas con seña pagada: valida la suma y ordena las cuotas por fecha', async () => {
  const { c, l } = await clienteConLlamada('Beto');
  const malas = JSON.stringify([{ monto: 500, vence_el: HOY }, { monto: 600, vence_el: sumarDias(HOY, 30) }]);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1200, $2::jsonb)`, [c, malas]),
    montoRe(1100));
  const buenas = JSON.stringify([
    { monto: 400, vence_el: sumarDias(HOY, 30) },
    { monto: 200, vence_el: HOY, pagado: true, medio: 'transferencia', pagado_el: HOY, referencia: 'op-1' },
    { monto: 600, vence_el: sumarDias(HOY, 60) },
  ]);
  const id = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa grupal', 1200, $2::jsonb, p_llamada_id => $3)`, [c, buenas, l]);
  const cs = await cuotas(id);
  assert.deepEqual(cs.map((x) => n(x.monto)), [200, 400, 600]);
  assert.deepEqual(cs.map((x) => x.estado), ['pagado', 'pendiente', 'pendiente']);
  assert.equal(cs[0].referencia, 'op-1');
  const f = await venta(id);
  assert.equal(f.plan_pago, 'cuotas');
  assert.equal(n(f.pagado), 200);
  assert.equal(n(f.pendiente), 1000);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, 'Otra', 100, p_llamada_id => $2)`, [c, l]), /ya tiene una venta/);
});

test('venta: valida precio, fechas, llamada de otro contacto y permisos', async () => {
  const { c } = await clienteConLlamada('Ceci');
  const otro = await clienteConLlamada('Otro');
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 0)`, [c]), /mayor que cero/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 10.999)`, [c]), /decimales/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, '', 100)`, [c]), /servicio/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 100, p_fecha_cierre => $2::date)`, [c, sumarDias(HOY, 1)]), /futura/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 100, p_llamada_id => $2)`, [c, otro.l]), /otro contacto/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 100, '{"monto":100}'::jsonb)`, [c]), /como lista/);
  await assert.rejects(v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 100, '[{"monto":"cien","vence_el":"2026-01-01"}]'::jsonb)`, [c]),
    /mal escrito/);
  await assert.rejects(v(db, ID.entrega, `select fn_crear_venta($1, 'Programa', 100)`, [c]), /No tienes permiso/);
  await assert.rejects(q(db, ID.dueno, `insert into ventas (contacto_id, servicio, precio_pactado, plan_pago, n_cuotas, fecha_cierre)
                                       values ($1, 'x', 1, 'unico', 1, current_date)`, [c]), /permission denied/);
});

test('registrar pago completo: la venta queda pagada y el cash sube', async () => {
  const antes = await plata();
  const { c } = await clienteConLlamada('Dani');
  const id = await v(db, ID.director, `select fn_crear_venta($1, 'Curso', 900)`, [c]);
  const [cu] = await cuotas(id);
  await assert.rejects(v(db, ID.director, `select fn_registrar_pago($1, 'transferencia', $2::date)`, [cu.id, sumarDias(HOY, 1)]), /futura/);
  await assert.rejects(v(db, ID.entrega, `select fn_registrar_pago($1)`, [cu.id]), /No tienes permiso/);
  const r = await v(db, ID.director, `select fn_registrar_pago($1, 'transferencia', p_referencia => 'BCP 123')`, [cu.id]);
  assert.equal(r.cobro_id, cu.id);
  assert.equal(r.saldo_cobro_id, null);
  const f = await venta(id);
  assert.equal(f.estado, 'pagada');
  await assert.rejects(v(db, ID.director, `select fn_registrar_pago($1)`, [cu.id]), /ya está pagada/);
  const despues = await plata();
  assert.equal(n(despues.cash_cobrado) - n(antes.cash_cobrado), 900);
  assert.equal(despues.n_pagos - antes.n_pagos, 1);
});

test('pago parcial: paga una parte y deja el saldo como cuota nueva', async () => {
  const { c } = await clienteConLlamada('Eli');
  const id = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000)`, [c]);
  const [cu] = await cuotas(id);
  await assert.rejects(v(db, ID.dueno, `select fn_registrar_pago($1, p_monto => 1500)`, [cu.id]), /mayor que la cuota/);
  const r = await v(db, ID.dueno, `select fn_registrar_pago($1, p_monto => 300)`, [cu.id]);
  assert.ok(r.saldo_cobro_id);
  const cs = await cuotas(id);
  assert.deepEqual(cs.map((x) => [x.n_cuota, n(x.monto), x.estado]), [[1, 300, 'pagado'], [2, 700, 'pendiente']]);
  assert.equal((await venta(id)).estado, 'activa');
});

test('mora: una cuota vencida sin pagar aparece en mora con sus días', async () => {
  const { c } = await clienteConLlamada('Fer');
  const cs = JSON.stringify([
    { monto: 500, vence_el: sumarDias(HOY, -20), pagado: true, pagado_el: sumarDias(HOY, -20), medio: 'transferencia' },
    { monto: 500, vence_el: sumarDias(HOY, -5) },
  ]);
  const id = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb, p_fecha_cierre => $3::date)`,
    [c, cs, sumarDias(HOY, -20)]);
  const f = await venta(id);
  assert.equal(n(f.en_mora), 500);
  assert.equal(f.dias_mora, 5);
  const p = await plata();
  assert.ok(n(p.en_mora) >= 500);
  assert.ok(p.clientes_en_mora >= 1);
  const hoy = await v(db, ID.entrega, `select fn_vence_hoy()`);
  assert.ok(hoy.cuotas_en_mora.some((x) => x.venta_id === id && x.dias_mora === 5));
});

test('reprogramar cuota y anular un pago cargado por error', async () => {
  const { c } = await clienteConLlamada('Gabi');
  const cs = JSON.stringify([{ monto: 300, vence_el: HOY }, { monto: 300, vence_el: sumarDias(HOY, 30) }]);
  const id = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 600, $2::jsonb)`, [c, cs]);
  const [c1, c2] = await cuotas(id);
  await v(db, ID.dueno, `select fn_reprogramar_cuota($1, $2::date, 'Cobra el 15')`, [c2.id, sumarDias(HOY, 45)]);
  assert.equal((await cuotas(id))[1].vence_el.toISOString().slice(0, 10), sumarDias(HOY, 45));
  await v(db, ID.dueno, `select fn_registrar_pago($1)`, [c1.id]);
  await assert.rejects(v(db, ID.dueno, `select fn_reprogramar_cuota($1, $2::date)`, [c1.id, HOY]), /pendiente/);
  await assert.rejects(v(db, ID.dueno, `select fn_anular_pago($1, '')`, [c1.id]), /por qué/);
  await v(db, ID.dueno, `select fn_anular_pago($1, 'Se cargó en la venta equivocada')`, [c1.id]);
  const [x] = await cuotas(id);
  assert.equal(x.estado, 'pendiente');
  assert.equal(x.pagado_el, null);
  assert.match(x.nota, /Pago anulado/);
});

test('cancelar venta: anula lo pendiente, conserva lo cobrado y el contacto vuelve a perdido', async () => {
  const { c } = await clienteConLlamada('Hugo');
  const cs = JSON.stringify([{ monto: 200, vence_el: HOY, pagado: true, medio: 'efectivo' }, { monto: 800, vence_el: sumarDias(HOY, 30) }]);
  const id = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb)`, [c, cs]);
  await assert.rejects(v(db, ID.dueno, `select fn_cancelar_venta($1, '')`, [id]), /por qué/);
  await v(db, ID.dueno, `select fn_cancelar_venta($1, 'Se arrepintió')`, [id]);
  const f = await venta(id);
  assert.equal(f.estado, 'cancelada');
  assert.equal(n(f.pagado), 200);
  assert.equal(n(f.pendiente), 0);
  assert.deepEqual((await cuotas(id)).map((x) => x.estado), ['pagado', 'anulado']);
  const [ct] = await admin(db, 'select etapa from contactos where id = $1', [c]);
  assert.equal(ct.etapa, 'perdido');
  await assert.rejects(v(db, ID.dueno, `select fn_cancelar_venta($1, 'otra vez')`, [id]), /ya está cancelada/);
  const [cu] = (await cuotas(id)).filter((x) => x.estado === 'anulado');
  await assert.rejects(v(db, ID.dueno, `select fn_registrar_pago($1)`, [cu.id]), /anulada/);
});

test('reembolso: parcial, tope en lo cobrado y total deja la venta reembolsada', async () => {
  const { c } = await clienteConLlamada('Iris');
  const cs = JSON.stringify([{ monto: 600, vence_el: HOY, pagado: true }, { monto: 400, vence_el: sumarDias(HOY, 30) }]);
  const id = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb)`, [c, cs]);
  await assert.rejects(v(db, ID.dueno, `select fn_registrar_reembolso($1, 700, 'Pidió devolución')`, [id]), montoRe(600));
  await assert.rejects(v(db, ID.dueno, `select fn_registrar_reembolso($1, 100, '')`, [id]), /motivo/);
  await assert.rejects(v(db, ID.entrega, `select fn_registrar_reembolso($1, 100, 'x')`, [id]), /No tienes permiso/);
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 100, 'Descuento por demora')`, [id]);
  let f = await venta(id);
  assert.equal(f.estado, 'activa');
  assert.equal(n(f.reembolsado), 100);
  await v(db, ID.dueno, `select fn_registrar_reembolso($1, 500, 'Devolución total')`, [id]);
  f = await venta(id);
  assert.equal(f.estado, 'reembolsada');
  assert.equal(n(f.pendiente), 0, 'las cuotas pendientes se anulan');
  const [ct] = await admin(db, 'select etapa from contactos where id = $1', [c]);
  assert.equal(ct.etapa, 'perdido');
  await assert.rejects(v(db, ID.dueno, `select fn_registrar_reembolso($1, 1, 'más')`, [id]), montoRe(0));
});

test('comisión: 20 % de lo cobrado menos 20 % de lo reembolsado', async () => {
  const base = await baseNueva();
  const c = await v(base, ID.dueno, `select fn_crear_contacto(p_nombre => 'Cliente')`);
  const cs = JSON.stringify([{ monto: 1000, vence_el: HOY, pagado: true }]);
  const id = await v(base, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb)`, [c, cs]);
  await v(base, ID.dueno, `select fn_registrar_reembolso($1, 200, 'Parcial')`, [id]);
  let [com] = await q(base, ID.director, `select * from fn_comision($1::date, $2::date)`, [MES_INI, HOY]);
  assert.equal(com.beneficiario_id, ID.director);
  assert.equal(n(com.cobrado), 1000);
  assert.equal(n(com.reembolsado), 200);
  assert.equal(n(com.comision_cobros), 200);
  assert.equal(n(com.comision_descontada), 40);
  assert.equal(n(com.comision), 160);
  const p = await v(base, ID.entrega, `select fn_plata($1::date, $2::date)`, [MES_INI, HOY]);
  assert.equal(n(p.cash_neto), 800);
  assert.equal(n(p.comisiones[0].comision), 160);

  // La regla es editable: desde este mes no descuenta reembolsos
  await assert.rejects(v(base, ID.entrega, `select fn_guardar_regla_comision($1, 20, false)`, [ID.director]), /Solo un administrador/);
  await v(base, ID.dueno, `select fn_guardar_regla_comision($1, 20, false, $2::date, 'Acuerdo nuevo')`, [ID.director, MES_INI]);
  [com] = await q(base, ID.director, `select * from fn_comision($1::date, $2::date)`, [MES_INI, HOY]);
  assert.equal(n(com.comision), 200);
  assert.equal(com.descuenta_reembolsos, false);

  // Y el porcentaje también
  await v(base, ID.director, `select fn_guardar_regla_comision($1, 25, true, $2::date)`, [ID.director, MES_INI]);
  [com] = await q(base, ID.director, `select * from fn_comision($1::date, $2::date)`, [MES_INI, HOY]);
  assert.equal(n(com.pct_vigente), 25);
  assert.equal(n(com.comision), 200); // 25 % de 1000 − 25 % de 200
  await assert.rejects(v(base, ID.director, `select fn_guardar_regla_comision($1, 120)`, [ID.director]), /0 a 100/);
});

test('ticket medio y ventas del periodo (las canceladas no cuentan)', async () => {
  const base = await baseNueva();
  for (const [nombre, precio] of [['A', 1000], ['B', 2000], ['C', 3000]]) {
    const c = await v(base, ID.dueno, `select fn_crear_contacto(p_nombre => $1)`, [nombre]);
    const id = await v(base, ID.dueno, `select fn_crear_venta($1, 'Programa', $2)`, [c, precio]);
    if (nombre === 'C') await v(base, ID.dueno, `select fn_cancelar_venta($1, 'No pagó')`, [id]);
  }
  const p = await v(base, ID.entrega, `select fn_plata()`);
  assert.equal(p.ventas, 2);
  assert.equal(n(p.contratado), 3000);
  assert.equal(n(p.ticket_medio), 1500);
  assert.equal(p.ventas_canceladas, 1);
  assert.equal(n(p.por_cobrar), 3000);
});

test('meses cerrados: no se paga, anula ni reembolsa con fecha de un mes cerrado', async () => {
  const base = await baseNueva();
  const mesPasado = sumarDias(MES_INI, -1).slice(0, 8) + '01';
  const diaPasado = sumarDias(MES_INI, -3);
  const c = await v(base, ID.dueno, `select fn_crear_contacto(p_nombre => 'Cierre')`);
  const cs = JSON.stringify([
    { monto: 500, vence_el: diaPasado, pagado: true, pagado_el: diaPasado },
    { monto: 500, vence_el: diaPasado },
  ]);
  const id = await v(base, ID.dueno, `select fn_crear_venta($1, 'Programa', 1000, $2::jsonb, p_fecha_cierre => $3::date)`, [c, cs, diaPasado]);
  await assert.rejects(v(base, ID.dueno, `select fn_cerrar_mes($1::date)`, [MES_INI]), /ya terminó/);
  await assert.rejects(v(base, ID.entrega, `select fn_cerrar_mes($1::date)`, [mesPasado]), /Solo un administrador/);
  await v(base, ID.director, `select fn_cerrar_mes($1::date, 'Comisión pagada')`, [mesPasado]);
  const [pagada, pendiente] = await admin(base, 'select * from cobros where venta_id = $1 order by n_cuota', [id]);
  await assert.rejects(v(base, ID.dueno, `select fn_registrar_pago($1, 'transferencia', $2::date)`, [pendiente.id, diaPasado]), /está cerrado/);
  await assert.rejects(v(base, ID.dueno, `select fn_anular_pago($1, 'error')`, [pagada.id]), /está cerrado/);
  await assert.rejects(v(base, ID.dueno, `select fn_registrar_reembolso($1, 100, 'x', $2::date)`, [id, diaPasado]), /está cerrado/);
  await assert.rejects(v(base, ID.dueno, `select fn_guardar_regla_comision($1, 30, true, $2::date)`, [ID.director, mesPasado]), /meses cerrados/);
  // el pago de hoy sí entra (mes abierto)
  await v(base, ID.dueno, `select fn_registrar_pago($1)`, [pendiente.id]);
  // reabrir pide motivo y queda en la auditoría
  await assert.rejects(v(base, ID.dueno, `select fn_reabrir_mes($1::date, '')`, [mesPasado]), /por qué/);
  await v(base, ID.dueno, `select fn_reabrir_mes($1::date, 'Faltó un reembolso')`, [mesPasado]);
  const aud = await admin(base, `select accion, despues from auditoria where tabla = 'meses_cerrados' order by id`);
  assert.deepEqual(aud.map((a) => a.accion), ['insert', 'delete', 'reabrir']);
  await v(base, ID.dueno, `select fn_registrar_reembolso($1, 100, 'Faltaba', $2::date)`, [id, diaPasado]);
});

test('ediciones directas en ventas y cobros: solo notas y referencia', async () => {
  const { c } = await clienteConLlamada('Juan');
  const id = await v(db, ID.dueno, `select fn_crear_venta($1, 'Programa', 100)`, [c]);
  const [cu] = await cuotas(id);
  await q(db, ID.director, `update ventas set nota = 'Pagará por Yape' where id = $1`, [id]);
  await q(db, ID.director, `update cobros set referencia = 'op 99' where id = $1`, [cu.id]);
  await assert.rejects(q(db, ID.director, `update ventas set precio_pactado = 1 where id = $1`, [id]), /permission denied/);
  await assert.rejects(q(db, ID.director, `update ventas set estado = 'pagada' where id = $1`, [id]), /permission denied/);
  await assert.rejects(q(db, ID.director, `update cobros set estado = 'pagado', pagado_el = current_date where id = $1`, [cu.id]), /permission denied/);
  await assert.rejects(q(db, ID.director, `update cobros set monto = 1 where id = $1`, [cu.id]), /permission denied/);
  await assert.rejects(q(db, ID.director, `delete from cobros where id = $1`, [cu.id]), /permission denied/);
  await assert.rejects(q(db, ID.director, `insert into reembolsos (venta_id, monto, fecha, motivo) values ($1, 1, current_date, 'x')`, [id]),
    /permission denied/);
  const n0 = await q(db, ID.entrega, `update ventas set nota = 'socia' where id = $1 returning id`, [id]);
  assert.equal(n0.length, 0, 'la socia no edita ventas');
});
