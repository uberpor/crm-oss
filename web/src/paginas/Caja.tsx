import { useState } from 'react';
import {
  conModulo, csv, esAdmin, fecha, finMes, inicioMes, leer, nombreMes, puedeCobrar, rpc, sb, sumarMeses, dinero, verComprobante, type Medio, nombreMedio, type BaseComision,
} from '../lib';
import {
  Boton, Cargando, Celda, Encabezado, Espera, Etiqueta, Fallo, Kpi, PedirMotivo, Pestanas, Seccion, SelectorMes, useAccion, useAvisar,
  useDatos, usePerfil, Vacio,
} from '../ui';
import { comisionesVisibles } from '../formato';
import { ModalComprobante, ModalPago, type CobroV } from '../modales';

export interface Comision {
  beneficiario_id: string; nombre: string; sobre: BaseComision; pct_vigente: number | null; descuenta_reembolsos: boolean | null;
  cobrado: number; reembolsado: number; comision_cobros: number; comision_descontada: number; comision: number;
}
export interface Plata {
  desde: string; hasta: string; cash_cobrado: number; n_pagos: number; reembolsado: number; cash_neto: number; por_cobrar: number;
  vence_en_periodo: number; en_mora: number; clientes_en_mora: number; ventas: number; contratado: number; ticket_medio: number | null;
  ventas_canceladas: number; comisiones: Comision[];
}

const SIN_IVA = conModulo('iva') ? ' sin IVA' : '';
export const SOBRE: Record<BaseComision, string> = { todo: `de lo cobrado${SIN_IVA}`, closer: `de lo cobrado${SIN_IVA} en sus ventas como closer`, setter: `de lo cobrado${SIN_IVA} en sus ventas como setter` };

export function TarjetaComision({ c, propia }: { c: Comision; propia?: boolean }) {
  const pct = c.pct_vigente ?? 0;
  return (
    <div className="comision">
      <div className="comision-cabeza"><span>{propia ? 'Tu comisión' : `Comisión de ${c.nombre}`}</span><strong>{dinero(c.comision)}</strong></div>
      <div className="comision-cuenta">
        {pct} % {propia ? SOBRE[c.sobre].replace('sus ventas', 'tus ventas') : SOBRE[c.sobre]} ({dinero(c.cobrado)})
        {Number(c.reembolsado) > 0 ? (c.descuenta_reembolsos
          ? <> = {dinero(c.comision_cobros)}, menos {pct} % de lo reembolsado{SIN_IVA} ({dinero(c.reembolsado)}) = −{dinero(c.comision_descontada)}</>
          : <>. Los reembolsos ({dinero(c.reembolsado)}) no descuentan</>) : null}
      </div>
    </div>
  );
}

type Pestana = 'cobrado' | 'por_cobrar' | 'reembolsos' | 'cierre';

interface ReembolsoV { id: string; monto: number; fecha: string; motivo: string; medio: Medio; venta_id: string; servicio: string; contacto_nombre: string }

export default function Caja() {
  const perfil = usePerfil();
  const avisar = useAvisar();
  const [mes, setMes] = useState(inicioMes());
  const [pestana, setPestana] = useState<Pestana>('cobrado');
  const [pago, setPago] = useState<CobroV | null>(null);
  const [subir, setSubir] = useState<CobroV | null>(null);
  const [cerrar, setCerrar] = useState<string | null>(null);
  const [reabrir, setReabrir] = useState<string | null>(null);
  const accion = useAccion();
  const fin = finMes(mes);
  const plata = useDatos(() => rpc<Plata>('fn_plata', { p_desde: mes, p_hasta: fin }), [mes]);
  const lista = useDatos(async () => {
    if (pestana === 'cobrado') return leer<CobroV>(sb.from('v_cobros').select('*').eq('estado', 'pagado').gte('pagado_el', mes).lte('pagado_el', fin).order('pagado_el', { ascending: false }));
    if (pestana === 'por_cobrar') return leer<CobroV>(sb.from('v_cobros').select('*').eq('estado', 'pendiente').eq('venta_estado', 'activa').order('vence_el').limit(500));
    return [];
  }, [pestana, mes]);
  const reembolsos = useDatos(() => pestana === 'reembolsos'
    ? leer<ReembolsoV>(sb.from('v_reembolsos').select('*').gte('fecha', mes).lte('fecha', fin).order('fecha', { ascending: false }))
    : Promise.resolve([] as ReembolsoV[]), [pestana, mes]);
  const cerrados = useDatos(() => leer<{ mes: string; nota: string | null; cerrado_el: string }>(sb.from('meses_cerrados').select('*').order('mes', { ascending: false })), []);
  const p = plata.datos;
  const mesCerrado = cerrados.datos?.some((m) => m.mes === mes);
  const recargarTodo = () => { plata.recargar(); lista.recargar(); };
  const anterior = sumarMeses(inicioMes(), -1);
  return (
    <>
      <Encabezado titulo="Caja" sub="La plata que entró, por fecha de pago">
        <SelectorMes mes={mes} onCambio={setMes} />
      </Encabezado>
      {mesCerrado ? <div className="aviso-fijo">{nombreMes(mes)} está cerrado: no se pueden registrar ni anular pagos o reembolsos con fecha de este mes.</div> : null}
      <Fallo error={plata.error} recargar={plata.recargar} />
      {!p ? <Espera error={plata.error} /> : (
        <>
          <div className="kpis">
            <Kpi titulo="Cash cobrado" valor={dinero(p.cash_cobrado)} tono="verde" detalle={p.n_pagos === 1 ? '1 pago' : `${p.n_pagos} pagos`} grande />
            <Kpi titulo="Reembolsado" valor={dinero(p.reembolsado)} tono={Number(p.reembolsado) > 0 ? 'ambar' : undefined} />
            <Kpi titulo="Cash neto" valor={dinero(p.cash_neto)} detalle="cobrado − reembolsado" grande />
            <Kpi titulo="Por cobrar (a hoy)" valor={dinero(p.por_cobrar)} detalle={`${dinero(p.vence_en_periodo)} vence en ${nombreMes(mes).split(' ')[0].toLowerCase()}`} />
            <Kpi titulo="En mora (a hoy)" valor={dinero(p.en_mora)} tono={Number(p.en_mora) > 0 ? 'rojo' : undefined} detalle={p.clientes_en_mora === 1 ? '1 cliente' : `${p.clientes_en_mora} clientes`} />
          </div>
          {comisionesVisibles(p.comisiones).length ? <div className="comisiones">{comisionesVisibles(p.comisiones).map((c) => <TarjetaComision key={c.beneficiario_id + c.sobre} c={c} />)}</div> : (
            <Vacio>{p.comisiones.length ? 'Nadie tiene comisión en este mes. Las reglas están en Ajustes → Comisión.' : 'No hay reglas de comisión. Se configuran en Ajustes → Comisión.'}</Vacio>
          )}
        </>
      )}
      <div className="espacio" />
      <Pestanas principal valor={pestana} onCambio={setPestana} opciones={[['cobrado', 'Cobrado en el mes'], ['por_cobrar', 'Por cobrar'], ['reembolsos', 'Reembolsos'], ['cierre', 'Cierre de mes']]} />
      {pestana === 'cobrado' || pestana === 'por_cobrar' ? (
        <Seccion acciones={pestana === 'cobrado' && lista.datos?.length ? <Boton variante="fantasma" onClick={() => csv(`cobros-${mes.slice(0, 7)}.csv`, lista.datos!.map((c) => ({
          fecha_pago: c.pagado_el, cliente: c.contacto_nombre, servicio: c.servicio, cuota: `${c.n_cuota}/${c.n_cuotas}`, monto: c.monto,
          medio: c.medio ? nombreMedio(c.medio) : '', referencia: c.referencia ?? '', comprobantes: c.n_comprobantes,
        })))}>Descargar CSV</Boton> : undefined}>
          <Fallo error={lista.error} recargar={lista.recargar} />
          {lista.cargando && !lista.datos ? <Cargando /> : !lista.datos?.length ? <Vacio>{pestana === 'cobrado' ? 'Sin pagos en este mes.' : 'No hay cuotas pendientes. ✓'}</Vacio> : (
            <div className="tabla-envoltura">
              <table className="tabla fichas" role="table">
                <thead><tr><th>{pestana === 'cobrado' ? 'Pagado' : 'Vence'}</th><th>Cliente</th><th>Cuota</th><th className="num">Monto</th><th>{pestana === 'cobrado' ? 'Medio' : 'Estado'}</th><th /></tr></thead>
                <tbody>
                  {lista.datos.map((c) => (
                    <tr key={c.id} className={c.en_mora ? 'fila-mora' : ''}>
                      <Celda t={pestana === 'cobrado' ? 'Pagado' : 'Vence'}>{fecha(pestana === 'cobrado' ? c.pagado_el : c.vence_el)}</Celda>
                      <Celda lugar="titulo"><a href={`#/ventas/${c.venta_id}`}><strong>{c.contacto_nombre}</strong></a><br /><small className="tenue">{c.servicio}</small></Celda>
                      <Celda t="Cuota">{c.n_cuota}/{c.n_cuotas}</Celda>
                      <Celda num lugar="lado">{dinero(c.monto)}</Celda>
                      <Celda t={pestana === 'cobrado' ? 'Medio' : 'Estado'}>{pestana === 'cobrado' ? <>{nombreMedio(c.medio)}{c.referencia ? <small className="tenue">, {c.referencia}</small> : null}</>
                        : c.en_mora ? <Etiqueta tono="rojo">{c.dias_mora} d de mora</Etiqueta> : <Etiqueta tono="azul">Pendiente</Etiqueta>}</Celda>
                      <td className="acciones-fila">
                        {pestana === 'por_cobrar' && puedeCobrar(perfil) ? <Boton variante="primario" onClick={() => setPago(c)}>Registrar pago</Boton> : null}
                        {pestana === 'cobrado' ? (Number(c.n_comprobantes) > 0
                          ? <Boton variante="fantasma" onClick={async () => {
                            const [x] = await leer<{ ruta: string }>(sb.from('comprobantes').select('ruta').eq('cobro_id', c.id).order('subido_el', { ascending: false }).limit(1));
                            if (x) verComprobante(x.ruta).catch((e) => avisar(e.message, 'error'));
                          }}>Ver comprobante</Boton>
                          : puedeCobrar(perfil) ? <Boton variante="secundario" onClick={() => setSubir(c)}>Subir comprobante</Boton> : <Etiqueta tono="ambar">Sin comprobante</Etiqueta>) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Seccion>
      ) : null}
      {pestana === 'reembolsos' ? (
        <Seccion>
          {reembolsos.cargando && !reembolsos.datos ? <Cargando /> : !reembolsos.datos?.length ? <Vacio>Sin reembolsos en este mes.</Vacio> : (
            <table className="tabla fichas" role="table">
              <thead><tr><th>Fecha</th><th>Cliente</th><th className="num">Monto</th><th>Medio</th><th>Motivo</th></tr></thead>
              <tbody>
                {reembolsos.datos.map((r) => (
                  <tr key={r.id}><Celda t="Fecha">{fecha(r.fecha)}</Celda><Celda lugar="titulo"><a href={`#/ventas/${r.venta_id}`}>{r.contacto_nombre}</a><br /><small className="tenue">{r.servicio}</small></Celda>
                    <Celda num lugar="lado">{dinero(r.monto)}</Celda><Celda t="Medio">{nombreMedio(r.medio)}</Celda><Celda t="Motivo">{r.motivo}</Celda></tr>
                ))}
              </tbody>
            </table>
          )}
        </Seccion>
      ) : null}
      {pestana === 'cierre' ? (
        <Seccion titulo="Cierre de mes">
          <p className="ayuda">Cerrar un mes congela su caja (por ejemplo, cuando ya se pagó la comisión): no se pueden registrar ni anular pagos o reembolsos con fecha de ese mes. Reabrirlo pide un motivo y queda en el historial.</p>
          {esAdmin(perfil) && !cerrados.datos?.some((m) => m.mes === anterior) ? (
            <Boton variante="primario" onClick={() => setCerrar(anterior)}>Cerrar {nombreMes(anterior)}</Boton>
          ) : null}
          {!cerrados.datos?.length ? <Vacio>Todavía no hay meses cerrados.</Vacio> : (
            <table className="tabla">
              <thead><tr><th>Mes</th><th>Cerrado el</th><th>Nota</th><th /></tr></thead>
              <tbody>
                {cerrados.datos.map((m) => (
                  <tr key={m.mes}><td>{nombreMes(m.mes)}</td><td>{fecha(m.cerrado_el)}</td><td>{m.nota ?? '—'}</td>
                    <td>{esAdmin(perfil) ? <Boton variante="fantasma" onClick={() => setReabrir(m.mes)}>Reabrir</Boton> : null}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Seccion>
      ) : null}
      <ModalPago cobro={pago} onCerrar={() => setPago(null)} alTerminar={() => { setPago(null); recargarTodo(); }} />
      <ModalComprobante cobro={subir} onCerrar={() => setSubir(null)} alTerminar={() => { setSubir(null); lista.recargar(); }} />
      <PedirMotivo titulo={cerrar ? `Cerrar ${nombreMes(cerrar)}` : ''} abierto={!!cerrar} onCerrar={() => setCerrar(null)} etiqueta="Nota (por ejemplo: comisión pagada el 5/12)" boton="Cerrar mes"
        alConfirmar={(nota) => accion.correr(async () => { await rpc('fn_cerrar_mes', { p_mes: cerrar, p_nota: nota }); cerrados.recargar(); }, 'Mes cerrado')} />
      <PedirMotivo titulo={reabrir ? `Reabrir ${nombreMes(reabrir)}` : ''} abierto={!!reabrir} onCerrar={() => setReabrir(null)} boton="Reabrir mes" peligro
        alConfirmar={(motivo) => accion.correr(async () => { await rpc('fn_reabrir_mes', { p_mes: reabrir, p_motivo: motivo }); cerrados.recargar(); }, 'Mes reabierto')} />
    </>
  );
}
