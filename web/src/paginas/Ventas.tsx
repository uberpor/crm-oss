import { useEffect, useMemo, useState } from 'react';
import {
  conModulo, ESTADOS_VENTA, fecha, finMes, hoyLocal, inicioMes, leer, MEDIOS, puedeCobrar, redondear, repartir, rpc, sb, SERVICIOS, sumarDias, dinero, type EstadoVenta, type Medio, CLIENTE, SIMBOLO, PASO_MONTO, MEDIO_INICIAL, permisosDeRol,
} from '../lib';
import {
  Area, Boton, Cargando, Celda, Encabezado, Entrada, Etiqueta, Fallo, ir, Kpi, Pestanas, Seccion, Selector, SelectorMes,
  useAccion, useDatos, useEquipo, usePerfil, useRuta, Vacio,
} from '../ui';
import { BuscarContacto, type ContactoMin, type LlamadaV } from '../modales';

export interface VentaV {
  id: string; contacto_id: string; contacto_nombre: string; instagram: string | null; telefono: string | null; servicio: string;
  precio_pactado: number; plan_pago: 'unico' | 'cuotas'; n_cuotas: number; estado: EstadoVenta; fecha_cierre: string;
  closer_nombre: string | null; setter_nombre: string | null; nota: string | null; llamada_id: string | null;
  pagado: number; reembolsado: number; pendiente: number; en_mora: number; proximo_vencimiento: string | null; dias_mora: number | null;
  motivo_cancelacion: string | null; cancelada_el: string | null; closer_id: string | null; setter_id: string | null;
  /** Solo con el módulo «iva». */
  iva_pct?: number;
}

export function EstadoVentaEtiqueta({ v }: { v: Pick<VentaV, 'estado' | 'en_mora' | 'dias_mora'> }) {
  if (v.estado === 'activa' && Number(v.en_mora) > 0) return <Etiqueta tono="rojo">{v.dias_mora ? `${v.dias_mora} d de mora` : 'En mora'}</Etiqueta>;
  const tono = { activa: 'azul', pagada: 'verde', cancelada: 'gris', reembolsada: 'ambar' } as const;
  return <Etiqueta tono={tono[v.estado]}>{ESTADOS_VENTA[v.estado]}</Etiqueta>;
}

type Filtro = 'todas' | 'activas' | 'mora' | 'pagadas' | 'canceladas';

function Lista() {
  const perfil = usePerfil();
  const [mes, setMes] = useState(inicioMes());
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [todoElTiempo, setTodoElTiempo] = useState(false);
  const [buscar, setBuscar] = useState('');
  const datos = useDatos(async () => {
    let c = sb.from('v_ventas').select('*').order('fecha_cierre', { ascending: false }).order('creado_el', { ascending: false });
    if (!todoElTiempo) c = c.gte('fecha_cierre', mes).lte('fecha_cierre', finMes(mes));
    return leer<VentaV>(c.limit(1000));
  }, [mes, todoElTiempo]);
  const lista = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    return (datos.datos ?? []).filter((v) => {
      if (filtro === 'activas' && v.estado !== 'activa') return false;
      if (filtro === 'mora' && !(Number(v.en_mora) > 0)) return false;
      if (filtro === 'pagadas' && v.estado !== 'pagada') return false;
      if (filtro === 'canceladas' && !(v.estado === 'cancelada' || v.estado === 'reembolsada')) return false;
      return !t || `${v.contacto_nombre} ${v.servicio} ${v.instagram ?? ''}`.toLowerCase().includes(t);
    });
  }, [datos.datos, filtro, buscar]);
  const vigentes = lista.filter((v) => v.estado !== 'cancelada');
  const suma = (k: keyof VentaV) => vigentes.reduce((a, v) => a + Number(v[k] ?? 0), 0);
  return (
    <>
      <Encabezado titulo="Ventas" sub={`En ${CLIENTE.moneda}, por fecha de cierre`}>
        {puedeCobrar(perfil) ? <Boton variante="primario" onClick={() => ir('ventas/nueva')}>+ Nueva venta</Boton> : null}
      </Encabezado>
      <div className="barra-filtros">
        <Pestanas valor={filtro} onCambio={setFiltro} opciones={[['todas', 'Todas'], ['activas', 'Activas'], ['mora', 'En mora'], ['pagadas', 'Pagadas'], ['canceladas', 'Canceladas o reembolsadas']]} />
        <input className="buscar" type="search" placeholder="Buscar cliente o servicio…" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar venta" />
        {!todoElTiempo ? <SelectorMes mes={mes} onCambio={setMes} /> : null}
        <label className="interruptor"><input type="checkbox" checked={todoElTiempo} onChange={(e) => setTodoElTiempo(e.target.checked)} /> Todas las fechas</label>
      </div>
      <div className="kpis">
        <Kpi titulo="Ventas" valor={vigentes.length} detalle="sin contar canceladas" />
        <Kpi titulo="Contratado" valor={dinero(suma('precio_pactado'))} />
        <Kpi titulo="Cobrado de estas ventas" valor={dinero(suma('pagado'))} tono="verde" />
        <Kpi titulo="Pendiente" valor={dinero(suma('pendiente'))} detalle={suma('en_mora') > 0 ? <span className="rojo">{dinero(suma('en_mora'))} en mora</span> : 'nada en mora'} tono={suma('en_mora') > 0 ? 'rojo' : undefined} />
      </div>
      <Fallo error={datos.error} recargar={datos.recargar} />
      {datos.cargando && !datos.datos ? <Cargando /> : !lista.length ? <Vacio>No hay ventas con este filtro.</Vacio> : (
        <div className="tabla-envoltura">
          <table className="tabla fichas" role="table">
            <thead><tr><th>Cierre</th><th>Cliente</th><th>Servicio</th><th className="num">Precio</th><th>Plan</th><th className="num">Pagado</th><th className="num">Pendiente</th><th>Estado</th></tr></thead>
            <tbody>
              {lista.map((v) => (
                <tr key={v.id} className="clicable" onClick={() => ir(`ventas/${v.id}`)}>
                  <Celda t="Cierre">{fecha(v.fecha_cierre)}</Celda>
                  <Celda lugar="titulo"><a href={`#/ventas/${v.id}`}><strong>{v.contacto_nombre}</strong></a></Celda>
                  <Celda t="Servicio">{v.servicio}</Celda>
                  <Celda num t="Precio">{dinero(v.precio_pactado)}</Celda>
                  <Celda t="Plan" className="solo-ancho">{v.plan_pago === 'unico' ? 'Pago único' : `${v.n_cuotas} cuotas`}</Celda>
                  <Celda num t="Pagado">{dinero(v.pagado)}</Celda>
                  <Celda num t="Pendiente" vacia={!Number(v.pendiente)}>{Number(v.pendiente) ? dinero(v.pendiente) : '—'}{v.proximo_vencimiento ? <><br /><small className="tenue">vence {fecha(v.proximo_vencimiento)}</small></> : null}</Celda>
                  <Celda lugar="lado"><EstadoVentaEtiqueta v={v} /></Celda>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

interface CuotaForm { monto: string; vence_el: string; pagado: boolean; medio: Medio; pagado_el: string; referencia: string }

function NuevaVenta() {
  const { params } = useRuta();
  const perfil = usePerfil();
  const equipo = useEquipo();
  const hoy = hoyLocal();
  const [contacto, setContacto] = useState<ContactoMin | null>(null);
  const [llamadaId, setLlamadaId] = useState(params.get('llamada') ?? '');
  const [servicio, setServicio] = useState('');
  const [precio, setPrecio] = useState('');
  const [cierre, setCierre] = useState(hoy);
  const [closer, setCloser] = useState('');
  const [setter, setSetter] = useState('');
  const [plan, setPlan] = useState<'unico' | 'cuotas'>(params.get('sena') ? 'cuotas' : 'unico');
  const [n, setN] = useState('2');
  const [intervalo, setIntervalo] = useState('30');
  const [primera, setPrimera] = useState(() => (params.get('sena') ? sumarDias(hoy, 30) : hoy));
  const [conSena, setConSena] = useState(Boolean(params.get('sena')));
  const [montoSena, setMontoSena] = useState(params.get('sena') ?? '');
  const [cuotas, setCuotas] = useState<CuotaForm[]>([]);
  const [nota, setNota] = useState('');
  const [sinIva, setSinIva] = useState(false);
  const { ocupado, correr } = useAccion();

  useEffect(() => {
    const id = params.get('contacto');
    if (!id) return;
    leer<ContactoMin>(sb.from('contactos').select('id, nombre, instagram, telefono, etapa').eq('id', id)).then(([c]) => c && setContacto(c));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const llamadas = useDatos(async () => contacto
    ? leer<LlamadaV>(sb.from('v_llamadas').select('*').eq('contacto_id', contacto.id).eq('estado', 'asistio').eq('tiene_venta', false).order('inicio', { ascending: false }))
    : [], [contacto?.id]);
  useEffect(() => {
    const ll = llamadas.datos?.find((l) => l.id === llamadaId);
    if (ll?.closer_id && !closer) setCloser(ll.closer_id);
  }, [llamadas.datos, llamadaId, closer]);
  // El setter cobra por las ventas que genera y las agendas de Calendly llegan sin setter: hay que elegirlo siempre.
  const setters = (equipo.datos ?? []).filter((p) => p.activo && p.rol === 'setter');
  useEffect(() => {
    const ll = llamadas.datos?.find((l) => l.id === llamadaId);
    if (ll?.setter_id && !setter && setters.some((p) => p.id === ll.setter_id)) setSetter(ll.setter_id);
  }, [llamadas.datos, llamadaId, setter, setters]);
  const faltaSetter = setters.length > 0 && !setter;

  // Generar cuotas cuando cambian los datos del plan
  useEffect(() => {
    const total = Number(precio);
    if (!(total > 0)) { setCuotas([]); return; }
    const nuevaCuota = (monto: number, vence: string, pagado = false): CuotaForm =>
      ({ monto: monto.toFixed(CLIENTE.decimales), vence_el: vence, pagado, medio: MEDIO_INICIAL, pagado_el: cierre, referencia: '' });
    if (plan === 'unico') { setCuotas([nuevaCuota(total, cierre)]); return; }
    const cantidad = Math.min(Math.max(Number(n) || 2, 2), 36);
    const paso = Math.max(Number(intervalo) || 30, 1);
    const sena = conSena ? Math.min(Number(montoSena) || 0, total) : 0;
    if (conSena && sena > 0) {
      const resto = repartir(redondear(total - sena), cantidad - 1);
      setCuotas([nuevaCuota(sena, cierre, true), ...resto.map((m, i) => nuevaCuota(m, sumarDias(primera, paso * i)))]);
    } else {
      setCuotas(repartir(total, cantidad).map((m, i) => nuevaCuota(m, sumarDias(primera, paso * i))));
    }
  }, [precio, plan, n, intervalo, primera, conSena, montoSena, cierre]);

  const sumaCuotas = redondear(cuotas.reduce((a, c) => a + (Number(c.monto) || 0), 0));
  const diferencia = redondear(sumaCuotas - (Number(precio) || 0));
  const cambiarCuota = (i: number, k: keyof CuotaForm, v: string | boolean) => setCuotas((lista) => lista.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  const dueno = equipo.datos?.find((p) => p.rol === 'dueno' && p.activo)?.id ?? '';
  // Lo que falta para poder registrarla, dicho junto al botón
  const falta = [
    !contacto ? 'el contacto' : '', !servicio.trim() ? 'el servicio' : '', !(Number(precio) > 0) ? 'el precio' : '',
    faltaSetter ? 'qué setter la generó' : '', Number(precio) > 0 && diferencia !== 0 ? 'que las cuotas sumen el precio' : '',
  ].filter(Boolean);
  const guardar = () => correr(async () => {
    if (!contacto) throw new Error('Elige el contacto.');
    if (faltaSetter) throw new Error('Elige qué setter generó la venta.');
    if (diferencia !== 0) throw new Error('La suma de las cuotas tiene que ser igual al precio.');
    const id = await rpc<string>('fn_crear_venta', {
      p_contacto_id: contacto.id, p_servicio: servicio, p_precio_pactado: Number(precio), p_fecha_cierre: cierre,
      p_llamada_id: llamadaId || null, p_closer_id: closer || dueno || null,
      // «Ninguno»: queda quien la registra, para que no la herede el setter de la llamada
      p_setter_id: setter === 'ninguno' ? perfil.id : setter || null, p_nota: nota || null,
      p_cuotas: cuotas.map((c) => ({ monto: Number(c.monto), vence_el: c.vence_el, ...(c.pagado ? { pagado: true, medio: c.medio, pagado_el: c.pagado_el, referencia: c.referencia || null } : {}) })),
    });
    if (conModulo('iva') && sinIva) await rpc('fn_cambiar_iva_venta', { p_venta_id: id, p_iva_pct: 0 });
    ir(`ventas/${id}${cuotas.some((c) => c.pagado) ? '?comprobantes=1' : ''}`);
  }, 'Venta registrada');

  return (
    <>
      <Encabezado titulo="Nueva venta" sub={`Precios en ${CLIENTE.moneda}`}>
        <Boton variante="fantasma" onClick={() => history.back()}>← Volver</Boton>
      </Encabezado>
      <div className="dos-columnas">
        <Seccion titulo="La venta">
          <div className="rejilla">
            <BuscarContacto elegido={contacto} onElegir={(c) => { setContacto(c); setLlamadaId(''); }} />
            {contacto && llamadas.datos?.length ? (
              <Selector etiqueta="Llamada en la que cerró" value={llamadaId} onChange={(e) => setLlamadaId(e.target.value)} vacio="Sin llamada" ancho="completo"
                opciones={llamadas.datos.map((l) => [l.id, `${fecha(l.inicio)} · ${l.closer_nombre ?? 'sin closer'}`])} />
            ) : null}
            <Entrada etiqueta="Servicio" value={servicio} onChange={(e) => setServicio(e.target.value)} list="servicios" ancho="completo" placeholder={`Ej.: ${SERVICIOS[0]}`} required />
            <datalist id="servicios">{SERVICIOS.map((s) => <option key={s} value={s} />)}</datalist>
            <Entrada etiqueta={`Precio pactado (${SIMBOLO})`} type="number" min={PASO_MONTO} step={PASO_MONTO} value={precio} onChange={(e) => setPrecio(e.target.value)} ancho="medio" required />
            <Entrada etiqueta="Fecha de cierre" type="date" max={hoy} value={cierre} onChange={(e) => setCierre(e.target.value)} ancho="medio" />
            <Selector etiqueta="Closer" value={closer || dueno} onChange={(e) => setCloser(e.target.value)} ancho="medio"
              opciones={(equipo.datos ?? []).filter((p) => p.activo && permisosDeRol(p.rol).opera).map((p) => [p.id, p.nombre])} />
            {setters.length ? (
              <Selector etiqueta="¿Qué setter la generó?" value={setter} vacio="Elige" onChange={(e) => setSetter(e.target.value)} ancho="medio"
                opciones={[...setters.map((p) => [p.id, p.nombre] as [string, string]), ['ninguno', 'Ninguno, llegó sola']]} />
            ) : null}
            {conModulo('iva') ? <label className="interruptor campo-completo"><input type="checkbox" checked={sinIva} onChange={(e) => setSinIva(e.target.checked)} /> Esta venta no lleva IVA (si no, el precio incluye el {CLIENTE.iva_pct} %)</label> : null}
            <Area etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} />
          </div>
        </Seccion>
        <Seccion titulo="Cómo paga">
          <div className="opciones">
            <label className={`opcion ${plan === 'unico' ? 'elegida' : ''}`}><input type="radio" checked={plan === 'unico'} onChange={() => setPlan('unico')} />Pago único</label>
            <label className={`opcion ${plan === 'cuotas' ? 'elegida' : ''}`}><input type="radio" checked={plan === 'cuotas'} onChange={() => setPlan('cuotas')} />En cuotas</label>
          </div>
          {plan === 'cuotas' ? (
            <div className="rejilla">
              <Entrada etiqueta="Cantidad de cuotas" type="number" min="2" max="36" value={n} onChange={(e) => setN(e.target.value)} ancho="tercio" />
              <Entrada etiqueta={conSena ? 'Primera cuota después de la seña' : 'Primera cuota vence'} type="date" value={primera} onChange={(e) => setPrimera(e.target.value)} ancho="tercio" />
              <Selector etiqueta="Cada" value={intervalo} onChange={(e) => setIntervalo(e.target.value)} ancho="tercio"
                opciones={[['7', '7 días'], ['15', '15 días'], ['30', '30 días'], ['45', '45 días'], ['60', '60 días']]} />
              <label className="interruptor campo-completo"><input type="checkbox" checked={conSena} onChange={(e) => { const si = e.target.checked; setConSena(si); if (si && primera <= cierre) setPrimera(sumarDias(cierre, Number(intervalo) || 30)); }} /> Dejó una seña (ya pagada) que cuenta como primera cuota</label>
              {conSena ? <Entrada etiqueta={`Seña (${SIMBOLO})`} type="number" min={PASO_MONTO} step={PASO_MONTO} value={montoSena} onChange={(e) => setMontoSena(e.target.value)} ancho="medio" /> : null}
            </div>
          ) : null}
          {cuotas.length ? (
            <div className="tabla-envoltura">
              <table className="tabla cuotas-form fichas" role="table">
                <thead><tr><th>#</th><th>Monto {SIMBOLO}</th><th>Vence</th><th>¿Ya pagó?</th></tr></thead>
                <tbody>
                  {cuotas.map((c, i) => (
                    <tr key={i}>
                      <Celda lugar="titulo"><span className="solo-celular">Cuota </span>{i + 1}</Celda>
                      <Celda t="Monto"><input type="number" min={PASO_MONTO} step={PASO_MONTO} value={c.monto} onChange={(e) => cambiarCuota(i, 'monto', e.target.value)} aria-label={`Monto cuota ${i + 1}`} /></Celda>
                      <Celda t="Vence"><input type="date" value={c.vence_el} onChange={(e) => cambiarCuota(i, 'vence_el', e.target.value)} aria-label={`Vencimiento cuota ${i + 1}`} /></Celda>
                      <Celda>
                        <label className="interruptor"><input type="checkbox" checked={c.pagado} onChange={(e) => cambiarCuota(i, 'pagado', e.target.checked)} /> Pagada</label>
                        {c.pagado ? (
                          <div className="mini-rejilla">
                            <select value={c.medio} onChange={(e) => cambiarCuota(i, 'medio', e.target.value)} aria-label="Medio">{Object.entries(MEDIOS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
                            <input type="date" max={hoy} value={c.pagado_el} onChange={(e) => cambiarCuota(i, 'pagado_el', e.target.value)} aria-label="Fecha de pago" />
                            <input placeholder="N.º operación" value={c.referencia} onChange={(e) => cambiarCuota(i, 'referencia', e.target.value)} aria-label="Referencia" />
                          </div>
                        ) : null}
                      </Celda>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Vacio>Escribe el precio para armar las cuotas.</Vacio>}
          {cuotas.length ? <div className={`suma ${diferencia === 0 ? 'ok' : 'mal'}`}>
            {diferencia === 0 ? <>Las cuotas suman {dinero(sumaCuotas)}, igual que el precio.</>
              : <>Las cuotas suman {dinero(sumaCuotas)} y el precio es {dinero(Number(precio) || 0)}: <strong>{diferencia > 0 ? 'sobran' : 'faltan'} {dinero(Math.abs(diferencia))}</strong>.</>}
          </div> : null}
          <Boton variante="primario" ocupado={ocupado} disabled={falta.length > 0} onClick={guardar} className="ancho-completo">
            Registrar venta de {dinero(Number(precio) || 0)}
          </Boton>
          {falta.length ? <p className="falta-para" role="status">Falta {falta.length > 1 ? `${falta.slice(0, -1).join(', ')} y ${falta.at(-1)}` : falta[0]}.</p> : null}
          <p className="ayuda">Las fotos de los comprobantes de lo ya pagado se suben en la siguiente pantalla.</p>
        </Seccion>
      </div>
    </>
  );
}

export default function Ventas({ nueva }: { nueva?: boolean }) {
  const perfil = usePerfil();
  if (nueva) return puedeCobrar(perfil) ? <NuevaVenta /> : <Vacio>Tu rol no registra ventas.</Vacio>;
  return <Lista />;
}
