import { useState } from 'react';
import {
  CLIENTE, conModulo, fecha, fechaHora, hoyLocal, leer, MEDIOS, puedeCobrar, redondear, rpc, sb, dinero, verComprobante, whatsapp, type Medio, nombreMedio, MEDIO_INICIAL, SIMBOLO, PASO_MONTO,
} from '../lib';
import {
  Area, Boton, Cargando, Celda, Encabezado, Entrada, Etiqueta, Fallo, Kpi, Modal, PedirMotivo, Seccion, Selector,
  useAccion, useAvisar, useDatos, usePerfil, useRuta, Vacio,
} from '../ui';
import { ModalComprobante, ModalPago, type CobroV } from '../modales';
import { EstadoVentaEtiqueta, type VentaV } from './Ventas';

interface Comprobante { id: string; cobro_id: string; ruta: string; nombre_archivo: string | null; subido_el: string }
interface Reembolso { id: string; monto: number; fecha: string; motivo: string; medio: Medio; registrado_el: string }

type PropsReembolso = { venta: VentaV; abierto: boolean; onCerrar: () => void; alTerminar: () => void };
function ModalReembolso(props: PropsReembolso) { return props.abierto ? <FormReembolso {...props} /> : null; }

function FormReembolso({ venta, onCerrar, alTerminar }: PropsReembolso) {
  const tope = redondear(Number(venta.pagado) - Number(venta.reembolsado));
  const [monto, setMonto] = useState(String(tope));
  const [fechaR, setFechaR] = useState(hoyLocal);
  const [medio, setMedio] = useState<Medio>(MEDIO_INICIAL);
  const [motivo, setMotivo] = useState('');
  const { ocupado, correr } = useAccion();
  return (
    <Modal titulo="Registrar reembolso" abierto onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton variante="peligro" ocupado={ocupado} disabled={!motivo.trim() || !(Number(monto) > 0)}
        onClick={() => correr(async () => {
          await rpc('fn_registrar_reembolso', { p_venta_id: venta.id, p_monto: Number(monto), p_motivo: motivo, p_fecha: fechaR, p_medio: medio });
          alTerminar();
        }, 'Reembolso registrado')}>Registrar reembolso de {dinero(Number(monto) || 0)}</Boton></>}>
      <p className="texto-modal">Se puede devolver hasta <b>{dinero(tope)}</b> (lo cobrado menos lo ya devuelto). El reembolso resta del cash del mes en que se registra y, si la regla lo dice, también de la comisión. Si devuelves todo, la venta queda «Reembolsada» y sus cuotas pendientes se anulan.</p>
      <div className="rejilla">
        <Entrada etiqueta={`Monto devuelto (${SIMBOLO})`} type="number" min={PASO_MONTO} max={tope} step={PASO_MONTO} value={monto} onChange={(e) => setMonto(e.target.value)} ancho="medio" />
        <Entrada etiqueta="Fecha" type="date" max={hoyLocal()} value={fechaR} onChange={(e) => setFechaR(e.target.value)} ancho="medio" />
        <Selector etiqueta="Medio" value={medio} onChange={(e) => setMedio(e.target.value as Medio)} opciones={Object.entries(MEDIOS) as [string, string][]} ancho="medio" />
        <Area etiqueta="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      </div>
    </Modal>
  );
}

type PropsReprogramar = { cobro: CobroV | null; onCerrar: () => void; alTerminar: () => void };
function ModalReprogramar(props: PropsReprogramar) {
  return props.cobro ? <FormReprogramar key={props.cobro.id} {...props} cobro={props.cobro} /> : null;
}

function FormReprogramar({ cobro, onCerrar, alTerminar }: PropsReprogramar & { cobro: CobroV }) {
  const [vence, setVence] = useState(cobro.vence_el);
  const [motivo, setMotivo] = useState('');
  const { ocupado, correr } = useAccion();
  return (
    <Modal titulo={`Cambiar vencimiento de la cuota ${cobro.n_cuota}`} abierto onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton variante="primario" ocupado={ocupado} onClick={() => correr(async () => {
        await rpc('fn_reprogramar_cuota', { p_cobro_id: cobro.id, p_vence_el: vence, p_motivo: motivo || null }); alTerminar();
      }, 'Vencimiento cambiado')}>Guardar</Boton></>}>
      <div className="rejilla">
        <Entrada etiqueta="Nueva fecha de vencimiento" type="date" value={vence} onChange={(e) => setVence(e.target.value)} ancho="medio" />
        <Area etiqueta="Motivo (opcional)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      </div>
    </Modal>
  );
}

export default function Venta({ id }: { id: string }) {
  const perfil = usePerfil();
  const cobra = puedeCobrar(perfil);
  const avisar = useAvisar();
  const { params } = useRuta();
  const datos = useDatos(async () => {
    const [v] = await leer<VentaV>(sb.from('v_ventas').select('*').eq('id', id));
    if (!v) throw new Error('Esa venta no existe o no tienes acceso.');
    const [cobros, reembolsos, eventos] = await Promise.all([
      leer<CobroV>(sb.from('v_cobros').select('*').eq('venta_id', id).order('vence_el').order('n_cuota')),
      leer<Reembolso>(sb.from('reembolsos').select('*').eq('venta_id', id).order('fecha')),
      leer<{ id: number; tipo: string; detalle: Record<string, unknown>; ocurrido_el: string; via: string }>(
        sb.from('eventos_contacto').select('id, tipo, detalle, ocurrido_el, via').eq('detalle->>venta_id', id).order('ocurrido_el', { ascending: false })),
    ]);
    const comprobantes = cobros.length
      ? await leer<Comprobante>(sb.from('comprobantes').select('id, cobro_id, ruta, nombre_archivo, subido_el').in('cobro_id', cobros.map((c) => c.id)).order('subido_el'))
      : [];
    return { v, cobros, reembolsos, comprobantes, eventos };
  }, [id]);
  const [pago, setPago] = useState<CobroV | null>(null);
  const [subir, setSubir] = useState<CobroV | null>(null);
  const [reprogramar, setReprogramar] = useState<CobroV | null>(null);
  const [anular, setAnular] = useState<CobroV | null>(null);
  const [cancelar, setCancelar] = useState(false);
  const [reembolso, setReembolso] = useState(false);
  const [nota, setNota] = useState<string | null>(null);
  const accion = useAccion();
  if (datos.cargando && !datos.datos) return <Cargando />;
  if (!datos.datos) return <Fallo error={datos.error} recargar={datos.recargar} />;
  const { v, cobros, reembolsos, comprobantes, eventos } = datos.datos;
  const activa = v.estado === 'activa';
  const faltanComprobantes = cobros.filter((c) => c.estado === 'pagado' && !Number(c.n_comprobantes));
  const wa = whatsapp(v.telefono);
  return (
    <>
      <Encabezado titulo={v.contacto_nombre} sub={<>
        <EstadoVentaEtiqueta v={v} /><span>{v.servicio}, {v.plan_pago === 'unico' ? 'pago único' : `${v.n_cuotas} cuotas`}</span><span>Cerrada el {fecha(v.fecha_cierre)}</span>
        {v.closer_nombre ? <span>Closer: {v.closer_nombre}</span> : null}{v.setter_nombre ? <span>Setter: {v.setter_nombre}</span> : null}
        <a href={`#/contacto/${v.contacto_id}`}>Ver contacto</a>{wa ? <a href={wa} target="_blank" rel="noreferrer">WhatsApp</a> : null}
      </>}>
        <Boton variante="fantasma" onClick={() => history.back()}>← Volver</Boton>
        {cobra && Number(v.pagado) - Number(v.reembolsado) > 0 ? <Boton variante="peligro" onClick={() => setReembolso(true)}>Reembolso</Boton> : null}
        {cobra && conModulo('iva') ? <Boton variante="fantasma" ocupado={accion.ocupado} onClick={() => accion.correr(async () => { await rpc('fn_cambiar_iva_venta', { p_venta_id: v.id, p_iva_pct: Number(v.iva_pct) > 0 ? 0 : CLIENTE.iva_pct }); datos.recargar(); }, 'IVA cambiado')}>{Number(v.iva_pct) > 0 ? 'No lleva IVA' : `Lleva IVA del ${CLIENTE.iva_pct} %`}</Boton> : null}
        {cobra && activa ? <Boton variante="peligro" onClick={() => setCancelar(true)}>Cancelar venta</Boton> : null}
      </Encabezado>
      {v.estado === 'cancelada' ? <div className="fallo">Venta cancelada el {fechaHora(v.cancelada_el)}: {v.motivo_cancelacion}</div> : null}
      {params.get('comprobantes') && faltanComprobantes.length ? (
        <div className="aviso-fijo">Venta registrada. Sube la foto del comprobante de lo que ya pagó (botón «Subir comprobante» en la cuota).</div>
      ) : null}
      <div className="kpis">
        <Kpi titulo="Precio pactado" valor={dinero(v.precio_pactado)} detalle={!conModulo('iva') ? undefined : Number(v.iva_pct) > 0 ? `IVA del ${Number(v.iva_pct)} % incluido` : 'sin IVA'} />
        <Kpi titulo="Cobrado" valor={dinero(v.pagado)} tono="verde" detalle={Number(v.reembolsado) ? `${dinero(v.reembolsado)} devuelto` : undefined} />
        <Kpi titulo="Pendiente" valor={dinero(v.pendiente)} detalle={v.proximo_vencimiento ? `próximo vence ${fecha(v.proximo_vencimiento)}` : undefined} />
        <Kpi titulo="En mora" valor={dinero(v.en_mora)} tono={Number(v.en_mora) > 0 ? 'rojo' : undefined} detalle={v.dias_mora ? `${v.dias_mora} días de atraso` : undefined} />
      </div>
      <Seccion titulo="Cuotas">
        <div className="tabla-envoltura">
          <table className="tabla fichas" role="table">
            <thead><tr><th>#</th><th>Vence</th><th className="num">Monto</th><th>Estado</th><th>Comprobantes</th><th /></tr></thead>
            <tbody>
              {cobros.map((c) => {
                const mias = comprobantes.filter((x) => x.cobro_id === c.id);
                return (
                  <tr key={c.id} className={c.en_mora ? 'fila-mora' : ''}>
                    <Celda lugar="titulo"><span className="solo-celular">Cuota </span>{c.n_cuota}</Celda>
                    <Celda t="Vence">{fecha(c.vence_el)}</Celda>
                    <Celda num lugar="lado">{dinero(c.monto)}</Celda>
                    <Celda t="Estado">
                      {c.estado === 'pagado' ? <><Etiqueta tono="verde">Pagada</Etiqueta> <small>{fecha(c.pagado_el)}, {nombreMedio(c.medio)}{c.referencia ? `, ${c.referencia}` : ''}</small></>
                        : c.estado === 'anulado' ? <Etiqueta tono="gris">Anulada</Etiqueta>
                          : c.en_mora ? <Etiqueta tono="rojo">{c.dias_mora} d de mora</Etiqueta>
                            : c.vence_el === hoyLocal() ? <Etiqueta tono="ambar">Vence hoy</Etiqueta> : <Etiqueta tono="azul">Pendiente</Etiqueta>}
                      {c.nota ? <div><small className="tenue">{c.nota}</small></div> : null}
                    </Celda>
                    <Celda t="Comprobantes" vacia={!mias.length && c.estado !== 'pagado'}>
                      {mias.map((x, i) => (
                        <button key={x.id} type="button" className="enlace" onClick={() => verComprobante(x.ruta).catch((e) => avisar(e.message, 'error'))}>Ver {i + 1}</button>
                      ))}
                      {c.estado === 'pagado' && !mias.length ? <Etiqueta tono="ambar">Falta</Etiqueta> : null}
                    </Celda>
                    <td className="acciones-fila">
                      {cobra && c.estado === 'pendiente' && activa ? <>
                        <Boton variante="primario" onClick={() => setPago(c)}>Registrar pago</Boton>
                        <Boton variante="fantasma" onClick={() => setReprogramar(c)}>Cambiar fecha</Boton>
                      </> : null}
                      {cobra && c.estado === 'pagado' ? <>
                        <Boton variante="secundario" onClick={() => setSubir(c)}>Subir comprobante</Boton>
                        {v.estado === 'activa' || v.estado === 'pagada' ? <Boton variante="fantasma" onClick={() => setAnular(c)}>Anular pago</Boton> : null}
                      </> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Seccion>
      {reembolsos.length ? (
        <Seccion titulo="Reembolsos">
          <table className="tabla"><tbody>
            {reembolsos.map((r) => <tr key={r.id}><td>{fecha(r.fecha)}</td><td className="num">{dinero(r.monto)}</td><td>{nombreMedio(r.medio)}</td><td>{r.motivo}</td></tr>)}
          </tbody></table>
        </Seccion>
      ) : null}
      <div className="dos-columnas">
        <Seccion titulo="Nota de la venta">
          {cobra ? (
            <div className="rejilla">
              <Area etiqueta="Nota" value={nota ?? v.nota ?? ''} onChange={(e) => setNota(e.target.value)} />
              <Boton ocupado={accion.ocupado} disabled={nota === null} onClick={() => accion.correr(async () => {
                const { error } = await sb.from('ventas').update({ nota: nota || null }).eq('id', v.id);
                if (error) throw error;
                setNota(null); datos.recargar();
              }, 'Nota guardada')}>Guardar nota</Boton>
            </div>
          ) : <p>{v.nota ?? '—'}</p>}
        </Seccion>
        <Seccion titulo="Historial de la venta">
          {!eventos.length ? <Vacio>Sin movimientos.</Vacio> : (
            <ol className="linea-tiempo">
              {eventos.map((e) => (
                <li key={e.id}><strong>{e.tipo.replace(/_/g, ' ')}</strong> <span className="tenue">{fechaHora(e.ocurrido_el)}{e.via !== 'web' ? ` · ${e.via}` : ''}</span>
                  {e.detalle.monto ? <div>{dinero(e.detalle.monto as number)}{e.detalle.motivo ? ` · ${e.detalle.motivo}` : ''}</div> : e.detalle.motivo ? <div>{String(e.detalle.motivo)}</div> : null}
                </li>
              ))}
            </ol>
          )}
        </Seccion>
      </div>
      <ModalPago cobro={pago} onCerrar={() => setPago(null)} alTerminar={() => { setPago(null); datos.recargar(); }} />
      <ModalComprobante cobro={subir} onCerrar={() => setSubir(null)} alTerminar={() => { setSubir(null); datos.recargar(); }} />
      <ModalReprogramar cobro={reprogramar} onCerrar={() => setReprogramar(null)} alTerminar={() => { setReprogramar(null); datos.recargar(); }} />
      <ModalReembolso venta={v} abierto={reembolso} onCerrar={() => setReembolso(false)} alTerminar={() => { setReembolso(false); datos.recargar(); }} />
      <PedirMotivo titulo="Anular pago" abierto={!!anular} onCerrar={() => setAnular(null)} boton="Anular pago" peligro
        texto={<>Úsalo solo si el pago se cargó por error: la cuota {anular?.n_cuota} ({dinero(anular?.monto)}) vuelve a pendiente. Si el cliente pidió su plata, usa «Reembolso».</>}
        alConfirmar={(motivo) => accion.correr(async () => { await rpc('fn_anular_pago', { p_cobro_id: anular!.id, p_motivo: motivo }); datos.recargar(); }, 'Pago anulado')} />
      <PedirMotivo titulo="Cancelar venta" abierto={cancelar} onCerrar={() => setCancelar(false)} boton="Cancelar venta" peligro
        texto={<>Las cuotas pendientes ({dinero(v.pendiente)}) se anulan. Lo ya cobrado ({dinero(v.pagado)}) se queda; si se devuelve, regístralo como reembolso.</>}
        alConfirmar={(motivo) => accion.correr(async () => { await rpc('fn_cancelar_venta', { p_venta_id: v.id, p_motivo: motivo }); datos.recargar(); }, 'Venta cancelada')} />
    </>
  );
}
