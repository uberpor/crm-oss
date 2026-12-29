import { useMemo, useState } from 'react';
import {
  AGENDA, diaCorto, diaLargo, esAdmin, ESTADOS_LLAMADA, ETAPAS, fecha, fechaHora, hora, hoyLocal, instagram, leer, puedeOperar, RESULTADOS, rpc, sb, dinero, whatsapp, type Etapa, type EstadoLlamada, puedeCobrar, CLIENTE,
} from '../lib';
import { Boton, Cargando, Celda, Copiar, Encabezado, Etiqueta, Fallo, ir, Pestanas, Seccion, Selector, useAccion, useAhora, usePerfil, useDatos, Vacio } from '../ui';
import { descalificada } from '../resultado';
import { ModalAgendar, ModalContacto, ModalReagendar, ModalResultado, type LlamadaV } from '../modales';
import { bloquesDelRol, pasosConfirmacion, NIVELES, ORIGENES, type Nivel, type Origen } from '../leads';
import { horaLead } from '../zona';
import { cuantoFalta, momento } from '../dia';

export const TONO_LLAMADA: Record<EstadoLlamada, 'azul' | 'verde' | 'rojo' | 'gris' | 'ambar'> = {
  agendada: 'azul', asistio: 'verde', no_show: 'rojo', cancelada: 'gris', reagendada: 'ambar',
};
export const TONO_ETAPA: Record<Etapa, 'gris' | 'azul' | 'violeta' | 'verde' | 'rojo' | 'ambar'> = {
  nuevo: 'gris', conversacion: 'azul', agendado: 'violeta', llamada: 'ambar', cliente: 'verde', perdido: 'rojo', no_califica: 'rojo',
};

type Filtro = 'hoy_proximas' | 'sin_resultado' | 'pasadas' | 'todas';

/**
 * Una llamada, con el botón que toca según el momento: confirmar antes, cargar el resultado después.
 * En el celular el resto de las acciones queda en «⋯»; en la computadora están a la vista.
 * `siguiente`: la próxima del día, en grande.
 */
export function FilaLlamada({ l, onResultado, onReagendar, compacta, siguiente, ahora = Date.now() }: {
  l: LlamadaV; onResultado?: () => void; onReagendar?: () => void; compacta?: boolean; siguiente?: boolean; ahora?: number;
}) {
  const perfil = usePerfil();
  const cuando = momento(l, ahora);
  const agendada = l.estado === 'agendada';
  const falta = agendada && cuando === 'pasada';
  const suya = horaLead(l.inicio, l.zona_lead, CLIENTE.zona_horaria); // la hora para el lead, donde agendó
  const wa = whatsapp(l.telefono, `Hola ${l.contacto_nombre.split(' ')[0]}, `);
  const enSuHora = suya?.distinta ? suya : null;
  const [confirmar, setConfirmar] = useState(false);
  const [mas, setMas] = useState(false);
  // La confirmación la ve quien la hace en este CRM (y quien administra), mientras la llamada está por venir.
  const veConfirmacion = agendada && cuando === 'por_venir' && bloquesDelRol(perfil?.rol ?? '', esAdmin(perfil)).confirmacion;
  // Al lead se le escribe en su hora; si no se sabe su zona (o es la misma hora), en la del negocio.
  const conf = veConfirmacion ? pasosConfirmacion({ nombre: l.contacto_nombre, closer: l.closer_nombre ?? perfil?.nombre ?? '', quien: perfil?.nombre ?? '',
    dia: enSuHora?.dia ?? diaLargo(l.inicio), hora: enSuHora?.hora ?? hora(l.inicio), fecha: enSuHora?.fecha ?? diaCorto(l.inicio), zona: enSuHora?.lugar }) : null;

  const opera = puedeOperar(perfil);
  const faltaVenta = l.resultado === 'venta' && !l.tiene_venta;
  const resultado = opera && l.estado !== 'reagendada' && !l.tiene_venta && onResultado ? onResultado : null;
  const reagendar = opera && (agendada || ((l.estado === 'no_show' || l.estado === 'cancelada') && !l.reagendada_a)) && onReagendar ? onReagendar : null;
  const yaEmpezo = agendada && cuando !== 'por_venir';
  // Un solo botón fuerte: el que toca ahora
  const fuerte = opera && conf ? <Boton variante={siguiente ? 'primario' : 'secundario'} aria-expanded={confirmar} onClick={() => setConfirmar((x) => !x)}><span>{confirmar ? 'Ocultar' : 'Confirmar'}<span className={siguiente ? '' : 'solo-ancho'}> {confirmar ? 'confirmación' : 'llamada'}</span></span></Boton>
    : yaEmpezo && resultado ? <Boton variante={falta ? 'aviso' : 'primario'} onClick={resultado}>Resultado</Boton>
      : opera && faltaVenta && puedeCobrar(perfil) ? <Boton variante="primario" onClick={() => ir(`ventas/nueva?contacto=${l.contacto_id}&llamada=${l.id}${l.sena ? `&sena=${l.sena}` : ''}`)}>Registrar venta</Boton>
        : siguiente ? <a className="boton boton-primario" href={`#/contacto/${l.contacto_id}`}>Abrir ficha</a> : null;
  const otras = [
    wa ? <a key="wa" className="boton boton-fantasma" href={wa} target="_blank" rel="noreferrer">WhatsApp</a> : null,
    reagendar ? <Boton key="re" variante="fantasma" onClick={reagendar}>Reagendar</Boton> : null,
    resultado && !yaEmpezo ? <Boton key="res" variante="fantasma" onClick={resultado}>{agendada ? 'Resultado' : 'Corregir'}</Boton> : null,
  ].filter(Boolean);
  const conCloser = l.closer_nombre && l.closer_id !== perfil?.id ? `con ${l.closer_nombre}` : '';
  return (
    <div className={`fila-llamada ${falta ? 'pendiente' : ''} ${siguiente ? 'siguiente' : ''}`}>
      <div className="cuando">
        <strong>{compacta ? hora(l.inicio) : fechaHora(l.inicio)}</strong>
        <small>{l.duracion_min} min</small>
      </div>
      <div className="llamada">
        <div className="quien">
          {siguiente ? <div className="falta-min">{cuantoFalta(l.inicio, ahora)}</div> : null}
          <a className="nombre" href={`#/contacto/${l.contacto_id}`}>{l.contacto_nombre}</a>
          <div className="estado">
            {falta ? <Etiqueta tono="ambar">Falta el resultado</Etiqueta>
              : agendada && cuando === 'en_curso' && !siguiente ? <Etiqueta tono="azul">En curso</Etiqueta>
                : agendada ? null : l.resultado ? null : <Etiqueta tono={TONO_LLAMADA[l.estado]}>{descalificada(l) ? RESULTADOS.no_califica : ESTADOS_LLAMADA[l.estado]}</Etiqueta>}
            {l.resultado ? <Etiqueta tono={l.resultado === 'venta' ? 'verde' : 'gris'}>{RESULTADOS[l.resultado]}</Etiqueta> : null}
            {faltaVenta ? <Etiqueta tono="rojo">Venta sin registrar</Etiqueta> : null}
            {l.sena ? <small>Seña {dinero(l.sena)}</small> : null}
            {l.instagram ? <small><a href={instagram(l.instagram)!} target="_blank" rel="noreferrer">@{l.instagram}</a></small> : null}
            {conCloser ? <small>{conCloser}</small> : null}
            {l.fuente === 'calendly' ? <small>por {AGENDA}</small> : null}
            {l.grabacion_url ? <a href={l.grabacion_url} target="_blank" rel="noreferrer" className="enlace-fathom">▶ Fathom</a> : null}
          </div>
          {suya ? <small>Agendó desde {suya.lugar}{suya.distinta ? <>: allá es el {suya.fecha} a las <strong>{suya.hora}</strong></> : ', a la misma hora'}</small> : null}
          {l.nota_agenda && (!compacta || siguiente) ? <small className="nota">{l.nota_agenda}</small> : null}
        </div>
        {fuerte || otras.length ? (
          <div className="acciones-llamada">
            {fuerte}
            {otras.length ? <>
              {siguiente ? null : <button type="button" className="boton boton-fantasma mas" aria-expanded={mas} aria-label={`Más acciones para ${l.contacto_nombre}`} onClick={() => setMas((x) => !x)}>⋯</button>}
              <div className={`otras ${mas || siguiente ? 'a-la-vista' : ''}`}>{otras}</div>
            </> : null}
          </div>
        ) : null}
        {conf && confirmar ? (
          <div className="confirmacion-llamada">
            <small className={suya ? 'tenue' : 'aviso-zona'}>{enSuHora ? <>El mensaje va en la hora de {enSuHora.lugar}, donde agendó. Para el equipo: {fechaHora(l.inicio)} (hora de {CLIENTE.hora_de}).</>
              : suya ? <>Agendó desde {suya.lugar}: es la misma hora que en {CLIENTE.hora_de}.</>
                : <>No se sabe desde qué zona horaria agendó: el mensaje va en hora de {CLIENTE.hora_de}. Pregúntale desde dónde se conecta.</>}</small>
            <ol className="pasos-confirmar">
              {conf.map((p) => {
                const wa = p.mensaje && p.whatsapp ? whatsapp(l.telefono, p.mensaje) : null;
                return (
                  <li key={p.titulo}><span>{p.titulo}</span>
                    {p.mensaje ? <pre className="mensaje-triage">{p.mensaje}</pre> : null}
                    {p.mensaje || p.copiar ? (
                      <div className="botonera">
                        {wa ? <a className="boton boton-primario" href={wa} target="_blank" rel="noreferrer">Abrir en WhatsApp</a> : p.whatsapp ? <small className="tenue">Sin WhatsApp cargado.</small> : null}
                        {p.mensaje ? <Copiar texto={p.mensaje} etiqueta="Copiar" /> : null}
                        {p.copiar ? <Copiar texto={p.copiar} etiqueta={`Copiar «${p.copiar}»`} /> : null}
                      </div>
                    ) : null}</li>
                );
              })}
            </ol>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Después de cargar un resultado "venta", lleva a registrar la venta (si su rol las registra). */
export function despuesDeResultado(l: LlamadaV, resultado: string | null, sena: number | null, recargar: () => void, cobra: boolean) {
  if (resultado === 'venta' && cobra) ir(`ventas/nueva?contacto=${l.contacto_id}&llamada=${l.id}${sena ? `&sena=${sena}` : ''}`);
  else recargar();
}

interface Grabacion { id: number; titulo: string | null; url: string; inicio: string; invitados: string[]; detalle: string; sugerida_id: string | null }

/** Grabaciones de Fathom que no se pudieron asignar solas: quien administra elige su llamada o las descarta. */
function GrabacionesSinAsignar({ alCambiar }: { alCambiar: () => void }) {
  const [elegida, setElegida] = useState<Record<number, string>>({});
  const accion = useAccion();
  const datos = useDatos(async () => {
    const g = await leer<Grabacion>(sb.from('grabaciones_fathom').select('id, titulo, url, inicio, invitados, detalle, sugerida_id')
      .eq('estado', 'sin_asignar').order('inicio', { ascending: false }).limit(50));
    const l = g.length ? await leer<LlamadaV>(sb.from('v_llamadas').select('*').is('grabacion_url', null).neq('estado', 'reagendada')
      .lt('inicio', new Date(Date.now() + 864e5).toISOString()).order('inicio', { ascending: false }).limit(100)) : [];
    return { g, l };
  }, []);
  const listo = () => { datos.recargar(); alCambiar(); };
  if (datos.error) return <Fallo error={datos.error} recargar={datos.recargar} />;
  if (!datos.datos?.g.length) return null;
  const { g, l } = datos.datos;
  return (
    <Seccion titulo="Grabaciones de Fathom sin asignar">
      <p className="ayuda">El CRM no está seguro de qué llamada son. Elige la llamada o descártala: al descartarla se borran su título y su link.</p>
      {g.map((x) => {
        const valor = elegida[x.id] ?? (l.some((y) => y.id === x.sugerida_id) ? x.sugerida_id! : '');
        return (
          <div key={x.id} className="bloque grabacion-fathom">
            <p><a href={x.url} target="_blank" rel="noreferrer"><strong>{x.titulo ?? 'Sin título'}</strong></a>, {fechaHora(x.inicio)}<br />
              <small className="tenue">{x.detalle}.{x.invitados.length ? ` Invitados: ${x.invitados.join(', ')}.` : ''}</small></p>
            <Selector etiqueta="Llamada" value={valor} vacio="Elige la llamada" onChange={(e) => { const v = e.target.value; setElegida((m) => ({ ...m, [x.id]: v })); }}
              opciones={l.map((y) => [y.id, `${y.contacto_nombre} · ${fechaHora(y.inicio)}`] as [string, string])} ancho="completo" />
            <div className="botonera">
              <Boton variante="primario" disabled={!valor} ocupado={accion.ocupado} onClick={() => accion.correr(async () => {
                await rpc('fn_asignar_grabacion', { p_id: x.id, p_llamada_id: valor }); listo();
              }, 'Grabación asignada')}>Asignar</Boton>
              <Boton variante="fantasma" ocupado={accion.ocupado} onClick={() => accion.correr(async () => {
                await rpc('fn_descartar_grabacion', { p_id: x.id }); listo();
              }, 'Grabación descartada')}>No es una llamada de ventas</Boton>
            </div>
          </div>
        );
      })}
    </Seccion>
  );
}

function Agenda({ agendar, setAgendar }: { agendar: boolean; setAgendar: (x: boolean) => void }) {
  const perfil = usePerfil();
  const [filtro, setFiltro] = useState<Filtro>('hoy_proximas');
  const [buscar, setBuscar] = useState('');
  const [resultado, setResultado] = useState<LlamadaV | null>(null);
  const [reagendar, setReagendar] = useState<LlamadaV | null>(null);
  const hoy = hoyLocal();
  const ahora = useAhora();
  const datos = useDatos(async () => {
    let c = sb.from('v_llamadas').select('*');
    const ahora = new Date().toISOString();
    // Todas las de hoy (también las que ya pasaron) y, de los días siguientes, las que siguen agendadas:
    // así una reserva para dentro de varios días se ve apenas entra, para confirmarla.
    if (filtro === 'hoy_proximas') {
      c = c.gte('dia_local', hoy).neq('estado', 'reagendada').or(`dia_local.eq.${hoy},estado.eq.agendada`).order('inicio').limit(300);
    }
    if (filtro === 'sin_resultado') c = c.lt('inicio', ahora).eq('estado', 'agendada').order('inicio');
    if (filtro === 'pasadas') c = c.lt('inicio', ahora).neq('estado', 'reagendada').order('inicio', { ascending: false }).limit(200);
    if (filtro === 'todas') c = c.order('inicio', { ascending: false }).limit(300);
    return leer<LlamadaV>(c);
  }, [filtro]);
  const lista = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    return (datos.datos ?? []).filter((l) => !t || `${l.contacto_nombre} ${l.instagram ?? ''} ${l.telefono ?? ''}`.toLowerCase().includes(t));
  }, [datos.datos, buscar]);
  const porDia = useMemo(() => {
    const g = new Map<string, LlamadaV[]>();
    for (const l of lista) g.set(l.dia_local, [...(g.get(l.dia_local) ?? []), l]);
    return [...g.entries()];
  }, [lista]);
  return (
    <>
      <div className="barra-filtros">
        <Pestanas valor={filtro} onCambio={setFiltro} opciones={[['hoy_proximas', 'Hoy y próximas'], ['sin_resultado', 'Sin resultado'], ['pasadas', 'Pasadas'], ['todas', 'Todas']]} />
        <input className="buscar" type="search" placeholder="Buscar nombre, @ o teléfono…" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar llamada" />
      </div>
      {esAdmin(perfil) ? <GrabacionesSinAsignar alCambiar={datos.recargar} /> : null}
      <Fallo error={datos.error} recargar={datos.recargar} />
      {datos.cargando && !datos.datos ? <Cargando /> : !lista.length ? (
        <Vacio>{filtro === 'hoy_proximas' ? 'No hay llamadas hoy ni más adelante.' : filtro === 'sin_resultado' ? 'Todas las llamadas pasadas tienen resultado. ✓' : 'No hay llamadas aquí.'}</Vacio>
      ) : (
        porDia.map(([dia, ls]) => (
          <div key={dia} className="grupo-dia">
            <h2>{dia === hoy ? 'Hoy' : fecha(dia, true)} <small className="tenue">{ls.length === 1 ? '1 llamada' : `${ls.length} llamadas`}</small></h2>
            {ls.map((l) => <FilaLlamada key={l.id} l={l} compacta ahora={ahora} onResultado={() => setResultado(l)} onReagendar={() => setReagendar(l)} />)}
          </div>
        ))
      )}
      <ModalAgendar abierto={agendar} onCerrar={() => setAgendar(false)} alTerminar={() => { setAgendar(false); datos.recargar(); }} />
      <ModalResultado llamada={resultado} onCerrar={() => setResultado(null)}
        alTerminar={(l, r, s) => { setResultado(null); despuesDeResultado(l, r, s, datos.recargar, puedeCobrar(perfil)); }} />
      <ModalReagendar llamada={reagendar} onCerrar={() => setReagendar(null)} alTerminar={() => { setReagendar(null); datos.recargar(); }} />
    </>
  );
}

interface ContactoV {
  id: string; nombre: string; instagram: string | null; telefono: string | null; email: string | null; interes: string | null;
  etapa: Etapa; etapa_cambiada_el: string; creado_el: string; proxima_llamada: string | null; capital_declarado: number | null;
  califica: boolean | null; n_llamadas: number; n_ventas_vigentes: number; nivel: Nivel | null; origen: Origen | null; utm_content: string | null;
}

function Contactos({ nuevo, setNuevo }: { nuevo: boolean; setNuevo: (x: boolean) => void }) {
  const [etapa, setEtapa] = useState<Etapa | 'todas'>('todas');
  const [buscar, setBuscar] = useState('');
  const [nivel, setNivel] = useState('');
  const [origen, setOrigen] = useState('');
  const datos = useDatos(() => leer<ContactoV>(sb.from('v_contactos')
    .select('id, nombre, instagram, telefono, email, interes, etapa, etapa_cambiada_el, creado_el, proxima_llamada, capital_declarado, califica, n_llamadas, n_ventas_vigentes, nivel, origen, utm_content')
    .order('etapa_cambiada_el', { ascending: false }).limit(2000)), []);
  const conteo = useMemo(() => {
    const c: Record<string, number> = {};
    for (const x of datos.datos ?? []) c[x.etapa] = (c[x.etapa] ?? 0) + 1;
    return c;
  }, [datos.datos]);
  const lista = useMemo(() => {
    const t = buscar.trim().toLowerCase().replace(/^@/, '');
    return (datos.datos ?? []).filter((c) => (etapa === 'todas' || c.etapa === etapa)
      && (!nivel || (nivel === 'sin' ? !c.nivel : c.nivel === nivel)) && (!origen || (origen === 'sin' ? !c.origen : c.origen === origen))
      && (!t || `${c.nombre} ${c.instagram ?? ''} ${c.telefono ?? ''} ${c.email ?? ''} ${c.interes ?? ''}`.toLowerCase().includes(t)));
  }, [datos.datos, etapa, buscar, nivel, origen]);
  return (
    <>
      <div className="embudo-etapas">
        <button type="button" className={etapa === 'todas' ? 'activa' : ''} onClick={() => setEtapa('todas')}><strong>{datos.datos?.length ?? '…'}</strong>Todos</button>
        {(Object.keys(ETAPAS) as Etapa[]).map((e) => (
          <button key={e} type="button" className={`${etapa === e ? 'activa' : ''} tono-${TONO_ETAPA[e]}`} onClick={() => setEtapa(e)}>
            <strong>{conteo[e] ?? 0}</strong>{ETAPAS[e]}
          </button>
        ))}
      </div>
      <div className="barra-filtros">
        <input className="buscar" type="search" placeholder="Buscar nombre, @, teléfono, correo o interés…" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar contacto" />
        <select value={nivel} onChange={(e) => setNivel(e.target.value)} aria-label="Filtrar por nivel">
          <option value="">Todos los niveles</option>
          {(Object.keys(NIVELES) as Nivel[]).map((n) => <option key={n} value={n}>{NIVELES[n].nombre}</option>)}
          <option value="sin">Sin nivel</option>
        </select>
        <select value={origen} onChange={(e) => setOrigen(e.target.value)} aria-label="Filtrar por origen">
          <option value="">Todos los orígenes</option>
          {(Object.keys(ORIGENES) as Origen[]).map((o) => <option key={o} value={o}>{ORIGENES[o]}</option>)}
          <option value="sin">Sin UTM</option>
        </select>
      </div>
      <Fallo error={datos.error} recargar={datos.recargar} />
      {datos.cargando && !datos.datos ? <Cargando /> : !lista.length ? <Vacio>No hay contactos con ese filtro.</Vacio> : (
        <div className="tabla-envoltura">
          <table className="tabla fichas" role="table">
            <thead><tr><th>Nombre</th><th>Etapa</th><th>Nivel</th><th>Desde</th><th>Próxima llamada</th><th>Capital</th><th>Origen</th><th>Interés</th></tr></thead>
            <tbody>
              {lista.slice(0, 500).map((c) => (
                <tr key={c.id} className="clicable" onClick={() => ir(`contacto/${c.id}`)}>
                  <Celda lugar="titulo"><a href={`#/contacto/${c.id}`}><strong>{c.nombre}</strong></a><br /><small className="tenue">{c.instagram ? `@${c.instagram}` : c.telefono ?? c.email ?? ''}</small></Celda>
                  <Celda lugar="lado"><Etiqueta tono={TONO_ETAPA[c.etapa]}>{ETAPAS[c.etapa]}</Etiqueta></Celda>
                  <Celda t="Nivel" vacia={!c.nivel}>{c.nivel ? <Etiqueta tono={NIVELES[c.nivel].tono}>{NIVELES[c.nivel].nombre}</Etiqueta> : <span className="tenue">—</span>}</Celda>
                  <Celda t="Desde" className="solo-ancho">{fecha(c.etapa_cambiada_el)}</Celda>
                  <Celda t="Próxima llamada" vacia={!c.proxima_llamada}>{c.proxima_llamada ? fechaHora(c.proxima_llamada) : '—'}</Celda>
                  <Celda t="Capital" vacia={c.capital_declarado === null && c.califica !== false}>{c.capital_declarado !== null ? dinero(c.capital_declarado, true) : '—'}{c.califica === false ? <> <Etiqueta tono="rojo">No califica</Etiqueta></> : null}</Celda>
                  <Celda t="Origen" className="solo-ancho">{c.origen ? <>{c.origen === 'pagado' ? 'Pagado' : 'Orgánico'}{c.utm_content ? <><br /><small className="tenue">{c.utm_content}</small></> : null}</> : <span className="tenue">—</span>}</Celda>
                  <Celda t="Interés" className="solo-ancho">{c.interes ?? '—'}</Celda>
                </tr>
              ))}
            </tbody>
          </table>
          {lista.length > 500 ? <p className="tenue">Se muestran 500 de {lista.length}. Usa el buscador.</p> : null}
        </div>
      )}
      <ModalContacto abierto={nuevo} onCerrar={() => setNuevo(false)} alCrear={(c) => { setNuevo(false); ir(`contacto/${c.id}`); }} />
    </>
  );
}

export default function Llamadas({ pestana }: { pestana: 'agenda' | 'contactos' }) {
  const opera = puedeOperar(usePerfil());
  const [crear, setCrear] = useState(false);
  const agenda = pestana === 'agenda';
  return (
    <>
      <Encabezado titulo="Llamadas" sub={`Hora de ${CLIENTE.hora_de}`}>
        {opera ? <Boton variante="primario" onClick={() => setCrear(true)}>{agenda ? '+ Agendar llamada' : '+ Contacto'}</Boton> : null}
      </Encabezado>
      <Pestanas principal valor={pestana} onCambio={(v) => { setCrear(false); ir(v === 'agenda' ? 'llamadas' : 'llamadas/contactos'); }} opciones={[['agenda', 'Agenda'], ['contactos', 'Contactos y embudo']]} />
      {agenda ? <Agenda agendar={crear} setAgendar={setCrear} /> : <Contactos nuevo={crear} setNuevo={setCrear} />}
    </>
  );
}
