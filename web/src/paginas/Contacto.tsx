import { useEffect, useState } from 'react';
import {
  AGENDA, chatInstagram, esAdmin, ETAPAS, ESTADOS_VENTA, fecha, fechaHora, hoyLocal, instagram, leer, puedeOperar, rpc, sb, dinero, whatsapp, type Etapa, CLIENTE, SIMBOLO, PASO_MONTO, vePlata, puedeCobrar,
} from '../lib';
import {
  Area, Boton, Cargando, Copiar, Encabezado, Entrada, Etiqueta, Fallo, Kpi, PedirMotivo, Seccion, Selector, useAccion, usePerfil, useDatos, Vacio,
} from '../ui';
import { ModalAgendar, ModalReagendar, ModalResultado, type ContactoMin, type LlamadaV } from '../modales';
import { despuesDeResultado, FilaLlamada, TONO_ETAPA } from './Llamadas';
import { bloquesDelRol, capa, leerRespuestas, mensajeSeguimiento, mensajeTriage, NIVELES, ORIGENES, type Aplicacion, type Nivel, type Origen } from '../leads';

interface ContactoV {
  id: string; nombre: string; instagram: string | null; telefono: string | null; email: string | null; pais: string | null;
  interes: string | null; fuente: string; etapa: Etapa; etapa_cambiada_el: string; notas: string | null; creado_el: string;
  conversacion_el: string | null; agendado_el: string | null; llamada_el: string | null; cliente_el: string | null;
  perdido_el: string | null; no_califica_el: string | null; capital_declarado: number | null; califica: boolean | null;
  motivo_no_califica: string | null; puntaje: number | null; nivel: Nivel | null;
  origen: Origen | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; utm_content: string | null; utm_term: string | null;
}
const UTM = [['utm_source', 'Fuente (utm_source)'], ['utm_medium', 'Medio (utm_medium)'], ['utm_campaign', 'Campaña (utm_campaign)'],
  ['utm_content', 'Anuncio (utm_content)'], ['utm_term', 'Ubicación (utm_term)']] as const;
interface Evento { id: number; tipo: string; detalle: Record<string, unknown>; ocurrido_el: string; via: string; autor_id: string | null }
interface Seguimiento { id: string; para_el: string | null; nota: string; hecho: boolean; autor_id: string; creado_el: string }
interface VentaV { id: string; servicio: string; precio_pactado: number; estado: keyof typeof ESTADOS_VENTA; fecha_cierre: string; pagado: number; pendiente: number; en_mora: number }

const TIPOS: Record<string, string> = {
  creado: 'Contacto creado', etapa: 'Cambio de etapa', calificacion: 'Calificación', llamada_agendada: 'Llamada agendada',
  llamada_reagendada: 'Llamada reagendada', llamada_resultado: 'Resultado de llamada', llamada_descalificada: 'Descalificado',
  venta: 'Venta', pago: 'Pago recibido', pago_anulado: 'Pago anulado', cuota_reprogramada: 'Cuota reprogramada',
  comprobante: 'Comprobante subido', venta_cancelada: 'Venta cancelada', reembolso: 'Reembolso', aplicacion: 'Aplicación',
};

function describir(e: Evento): string {
  const d = e.detalle ?? {};
  if (e.tipo === 'etapa') return `${ETAPAS[d.de as Etapa] ?? '—'} → ${ETAPAS[d.a as Etapa] ?? '—'}${d.motivo ? ` · ${d.motivo}` : d.nota ? ` · ${d.nota}` : ''}`;
  if (e.tipo === 'pago' || e.tipo === 'reembolso' || e.tipo === 'pago_anulado') return `${dinero(d.monto as number)}${d.motivo ? ` · ${d.motivo}` : ''}`;
  if (e.tipo === 'venta') return `${d.servicio} · ${dinero(d.precio_pactado as number)} · ${d.n_cuotas} cuota(s)`;
  if (e.tipo === 'llamada_agendada' || e.tipo === 'llamada_reagendada') return `Para el ${fechaHora(d.inicio as string)}${d.fuente === 'calendly' ? ` · ${AGENDA}` : ''}`;
  if (e.tipo === 'llamada_resultado') return `${d.estado}${d.resultado ? ` · ${d.resultado}` : ''}${d.objecion ? ` · ${d.objecion}` : ''}`;
  if (e.tipo === 'calificacion') return `${d.califica === false ? 'No califica' : d.califica ? 'Califica' : 'Sin definir'}${d.capital_declarado != null ? ` · capital ${dinero(d.capital_declarado as number)}` : ''}`;
  if (e.tipo === 'aplicacion') return `${d.nivel ? NIVELES[d.nivel as Nivel]?.nombre ?? d.nivel : 'Nivel SIN DATO'}${d.promedio != null ? ` · ${capa(d.promedio as number)}` : ''}${d.via === 'calendly' ? ' · con la reserva' : ''}`;
  if (d.motivo) return String(d.motivo);
  return '';
}

export default function Contacto({ id }: { id: string }) {
  const perfil = usePerfil();
  const opera = puedeOperar(perfil);
  const datos = useDatos(async () => {
    const [c] = await leer<ContactoV>(sb.from('v_contactos').select('*').eq('id', id));
    if (!c) throw new Error('Ese contacto no existe o no tienes acceso.');
    const [llamadas, ventas, eventos, seguimientos, aplicaciones] = await Promise.all([
      leer<LlamadaV>(sb.from('v_llamadas').select('*').eq('contacto_id', id).order('inicio', { ascending: false })),
      leer<VentaV>(sb.from('v_ventas').select('id, servicio, precio_pactado, estado, fecha_cierre, pagado, pendiente, en_mora').eq('contacto_id', id).order('fecha_cierre', { ascending: false })),
      leer<Evento>(sb.from('eventos_contacto').select('*').eq('contacto_id', id).order('ocurrido_el', { ascending: false }).limit(200)),
      leer<Seguimiento>(sb.from('seguimientos').select('*').eq('contacto_id', id).order('creado_el', { ascending: false })),
      leer<Aplicacion>(sb.from('aplicaciones').select('*').eq('contacto_id', id)),
    ]);
    return { c, llamadas, ventas, eventos, seguimientos, aplicacion: aplicaciones[0] ?? null };
  }, [id]);
  const [f, setF] = useState<Partial<ContactoV>>({});
  const [cal, setCal] = useState({ capital: '', califica: '', motivo: '', puntaje: '', notas: '' });
  const [nota, setNota] = useState({ texto: '', para: '' });
  const [atr, setAtr] = useState<Record<string, string>>({});
  const [pegar, setPegar] = useState<string | null>(null);
  const guardarAtr = useAccion();
  const [agendar, setAgendar] = useState(false);
  const [resultado, setResultado] = useState<LlamadaV | null>(null);
  const [reagendar, setReagendar] = useState<LlamadaV | null>(null);
  const [marcar, setMarcar] = useState<Etapa | null>(null);
  const guardarDatos = useAccion();
  const guardarCal = useAccion();
  const accion = useAccion();
  const c = datos.datos?.c;
  useEffect(() => {
    if (!c) return;
    setF({ nombre: c.nombre, instagram: c.instagram, telefono: c.telefono, email: c.email, interes: c.interes, notas: c.notas });
    setCal({ capital: c.capital_declarado != null ? String(c.capital_declarado) : '', califica: c.califica == null ? '' : c.califica ? 'si' : 'no',
      motivo: c.motivo_no_califica ?? '', puntaje: c.puntaje != null ? String(c.puntaje) : '', notas: '' });
    setAtr(Object.fromEntries([['origen', c.origen ?? ''], ...UTM.map(([k]) => [k, c[k] ?? ''])]));
  }, [c]);
  if (datos.cargando && !datos.datos) return <Cargando />;
  if (!c) return <Fallo error={datos.error ?? 'No encontrado'} recargar={datos.recargar} />;
  const { llamadas, ventas, eventos, seguimientos, aplicacion } = datos.datos!;
  const res = aplicacion?.resultado ?? {};
  const triage = aplicacion ? mensajeTriage(c.nombre, aplicacion.respuestas, res.detalle) : '';
  const bloques = bloquesDelRol(perfil?.rol ?? '', esAdmin(perfil));
  // El triage y el seguimiento de las alertas los manda el setter por Instagram (en ManyChat o en la app); sin
  // Instagram, por WhatsApp. Instagram no deja el texto escrito: se copia y se pega.
  const enviar = (texto: string) => {
    const ig = chatInstagram(c.instagram);
    if (ig) return <><a className="boton boton-secundario" href={ig} target="_blank" rel="noreferrer">Abrir chat de Instagram</a><small className="tenue">Cópialo y pégalo en el chat.</small></>;
    const w = whatsapp(c.telefono, texto);
    return w ? <><a className="boton boton-secundario" href={w} target="_blank" rel="noreferrer">Abrir en WhatsApp</a><small className="tenue">Sin Instagram cargado: va por WhatsApp.</small></>
      : <small className="tenue">Sin Instagram ni WhatsApp cargados.</small>;
  };
  const wa = whatsapp(c.telefono, `Hola ${c.nombre.split(' ')[0]}, `);
  const min: ContactoMin = { id: c.id, nombre: c.nombre, instagram: c.instagram, telefono: c.telefono, etapa: c.etapa };
  const tieneAgendada = llamadas.some((l) => l.estado === 'agendada');
  const hitos: [string, string | null][] = [
    ['Llegó', c.creado_el], ['Conversación', c.conversacion_el], ['Agendó', c.agendado_el], ['Tuvo llamada', c.llamada_el], ['Cliente', c.cliente_el],
  ];
  const cambiar = (k: keyof ContactoV) => (e: { target: { value: string } }) => { const v = e.target.value; setF((x) => ({ ...x, [k]: v })); };
  return (
    <>
      <Encabezado titulo={c.nombre} sub={<>
        <Etiqueta tono={TONO_ETAPA[c.etapa]}>{ETAPAS[c.etapa]}</Etiqueta><span>desde {fecha(c.etapa_cambiada_el)}</span>
        {c.nivel ? <Etiqueta tono={NIVELES[c.nivel].tono}>{NIVELES[c.nivel].nombre}</Etiqueta> : null}
        {c.origen ? <span>{ORIGENES[c.origen]}{c.utm_content ? `, ${c.utm_content}` : ''}</span> : null}
        {c.instagram ? <a href={instagram(c.instagram)!} target="_blank" rel="noreferrer">@{c.instagram}</a> : null}
        {wa ? <a href={wa} target="_blank" rel="noreferrer">Escribir por WhatsApp</a> : null}
      </>}>
        <Boton variante="fantasma" onClick={() => history.back()}>← Volver</Boton>
        {opera && !tieneAgendada ? <Boton variante="primario" onClick={() => setAgendar(true)}>Agendar llamada</Boton> : null}
        {puedeCobrar(perfil) ? <Boton onClick={() => (window.location.hash = `#/ventas/nueva?contacto=${c.id}`)}>Registrar venta</Boton> : null}
      </Encabezado>

      <div className="hitos" aria-label="Fechas del embudo">
        {hitos.map(([t, d]) => <div key={t} className={d ? 'hecho' : ''}><span>{t}</span><strong>{d ? fecha(d) : '—'}</strong></div>)}
        {c.perdido_el && c.etapa === 'perdido' ? <div className="hecho rojo"><span>Perdido</span><strong>{fecha(c.perdido_el)}</strong></div> : null}
        {c.no_califica_el && c.etapa === 'no_califica' ? <div className="hecho rojo"><span>No califica</span><strong>{fecha(c.no_califica_el)}</strong></div> : null}
      </div>

      <div className="dos-columnas">
        <div>
          <Seccion titulo={<>Aplicación {aplicacion?.nivel ? <Etiqueta tono={NIVELES[aplicacion.nivel].tono}>{NIVELES[aplicacion.nivel].nombre}</Etiqueta> : null}</>}
            acciones={opera ? <Boton variante="fantasma" onClick={() => setPegar(pegar === null ? '' : null)}>{aplicacion ? 'Reemplazar respuestas' : 'Pegar respuestas'}</Boton> : null}>
            {pegar !== null ? (
              <div className="rejilla">
                <Area etiqueta="Respuestas (una por línea: «Pregunta: respuesta»)" value={pegar} onChange={(e) => { const v = e.target.value; setPegar(v); }}
                  placeholder={'¿A qué te dedicas?: Tengo una tienda online\n¿Cuánto puedes invertir?: 1.500 dólares'} />
                <Boton variante="primario" ocupado={accion.ocupado} disabled={!leerRespuestas(pegar).length} onClick={() => accion.correr(async () => {
                  await rpc('fn_guardar_aplicacion', { p_contacto_id: c.id, p_respuestas: leerRespuestas(pegar) });
                  setPegar(null); datos.recargar();
                }, 'Aplicación guardada')}>Guardar y calcular el nivel</Boton>
              </div>
            ) : null}
            {!aplicacion ? (pegar === null ? <Vacio>Sin aplicación. Llega sola con las preguntas de la agenda{opera ? ', o pégala a mano' : ''}.</Vacio> : null) : (
              <>
                <div className="kpis kpis-chicos">
                  <Kpi titulo="Calificación" valor={capa(aplicacion.calificacion)} detalle="quién es" />
                  <Kpi titulo="Intención" valor={capa(aplicacion.intencion)} detalle="qué tan listo está" />
                  <Kpi titulo="Promedio" valor={capa(aplicacion.promedio)} detalle={aplicacion.nivel ? NIVELES[aplicacion.nivel].nombre : 'Nivel SIN DATO'} />
                </div>
                {res.error ? <p className="rojo">{res.error}</p> : null}
                {res.puertas?.length ? <p className="ayuda">{res.puertas.map((x) => <span key={x.motivo}>🚪 {x.motivo}: máximo {NIVELES[x.maximo]?.nombre ?? x.maximo}{x.efecto ? ' (bajó el nivel)' : ' (sin efecto)'}<br /></span>)}</p> : null}
                {res.banderas?.length ? <p>{res.banderas.map((b) => <Etiqueta key={b} tono="rojo">🚩 {b}</Etiqueta>)}</p> : null}
                <table className="tabla tabla-respuestas"><tbody>
                  {aplicacion.respuestas.map((r, i) => {
                    const d = res.detalle?.find((x) => x.respuesta === r.respuesta.slice(0, 500));
                    return (
                      <tr key={i}>
                        <td><small className="tenue">{r.pregunta}</small><div>{r.respuesta}</div></td>
                        <td className="num">{d ? <Etiqueta tono={d.puntos > 0 ? 'verde' : d.puntos < 0 ? 'rojo' : 'gris'} titulo={`${d.nombre} · ${d.capa === 'intencion' ? 'intención' : 'calificación'} · de ${d.minimo} a ${d.maximo}`}>{d.puntos > 0 ? '+' : ''}{d.puntos} pts</Etiqueta> : <small className="tenue">sin puntaje</small>}</td>
                      </tr>
                    );
                  })}
                </tbody></table>
                <p className="ayuda">Llegó {fechaHora(aplicacion.recibida_el)}{aplicacion.via === 'calendly' ? ' con la reserva' : aplicacion.via === 'conector' ? ' por Claude Code' : ' a mano'}. Las reglas del puntaje están en <a href="#/ajustes/scoring">Ajustes → Scoring</a>.</p>
                {bloques.triage ? <>
                  <h3>Mensaje de triage</h3>
                  <pre className="mensaje-triage">{triage}</pre>
                  <div className="botonera">
                    <Copiar texto={triage} etiqueta="Copiar mensaje" />
                    {enviar(triage)}
                  </div>
                  {res.seguimientos?.length ? <>
                    <h3>Cuando confirme: seguimiento por sus alertas</h3>
                    {res.seguimientos.map((x) => {
                      const m = mensajeSeguimiento(c.nombre, x.mensaje);
                      return (
                        <div key={x.mensaje}>
                          <p><Etiqueta tono="rojo">🚩 {x.motivo}</Etiqueta></p>
                          <pre className="mensaje-triage">{m}</pre>
                          <div className="botonera">
                            <Copiar texto={m} etiqueta="Copiar seguimiento" />
                            {enviar(m)}
                          </div>
                        </div>
                      );
                    })}
                  </> : null}
                </> : <p className="ayuda">El triage por Instagram lo hace el setter.</p>}
              </>
            )}
          </Seccion>
          <Seccion titulo="Llamadas">
            {!llamadas.length ? <Vacio>Sin llamadas todavía.</Vacio> : llamadas.map((l) => (
              <FilaLlamada key={l.id} l={l} onResultado={() => setResultado(l)} onReagendar={() => setReagendar(l)} />
            ))}
          </Seccion>
          {vePlata(perfil) ? (
            <Seccion titulo="Ventas">
              {!ventas.length ? <Vacio>Sin ventas.</Vacio> : (
                <table className="tabla"><tbody>
                  {ventas.map((v) => (
                    <tr key={v.id} className="clicable" onClick={() => (window.location.hash = `#/ventas/${v.id}`)}>
                      <td><a href={`#/ventas/${v.id}`}>{v.servicio}</a><br /><small className="tenue">{fecha(v.fecha_cierre)}</small></td>
                      <td className="num">{dinero(v.precio_pactado)}</td>
                      <td className="num">Pagado {dinero(v.pagado)}</td>
                      <td><Etiqueta tono={v.en_mora > 0 ? 'rojo' : v.estado === 'pagada' ? 'verde' : 'gris'}>{v.en_mora > 0 ? 'En mora' : ESTADOS_VENTA[v.estado]}</Etiqueta></td>
                    </tr>
                  ))}
                </tbody></table>
              )}
            </Seccion>
          ) : null}
          <Seccion titulo="Seguimientos y notas">
            <div className="rejilla">
              <Area etiqueta="Nueva nota" value={nota.texto} onChange={(e) => { const v = e.target.value; setNota((x) => ({ ...x, texto: v })); }} ancho="completo" placeholder="Le mandé los requisitos, vuelve a escribir el viernes…" />
              <Entrada etiqueta="Recordar el (opcional)" type="date" value={nota.para} onChange={(e) => { const v = e.target.value; setNota((x) => ({ ...x, para: v })); }} ancho="medio" />
              <div className="campo campo-medio alinear-abajo">
                <Boton variante="primario" ocupado={accion.ocupado} disabled={!nota.texto.trim()} onClick={() => accion.correr(async () => {
                  const { error } = await sb.from('seguimientos').insert({ contacto_id: c.id, nota: nota.texto.trim(), para_el: nota.para || null });
                  if (error) throw error;
                  setNota({ texto: '', para: '' }); datos.recargar();
                }, 'Nota guardada')}>Guardar nota</Boton>
              </div>
            </div>
            {seguimientos.map((s) => (
              <div key={s.id} className={`nota-seguimiento ${s.hecho ? 'hecha' : ''}`}>
                <label><input type="checkbox" checked={s.hecho} onChange={async () => {
                  await accion.correr(async () => {
                    const { error } = await sb.from('seguimientos').update({ hecho: !s.hecho, hecho_el: s.hecho ? null : new Date().toISOString() }).eq('id', s.id);
                    if (error) throw error;
                    datos.recargar();
                  });
                }} /> {s.nota}</label>
                <small className="tenue">{s.para_el ? `Para el ${fecha(s.para_el)}${!s.hecho && s.para_el < hoyLocal() ? ' (atrasado)' : ''} · ` : ''}{fecha(s.creado_el)}</small>
              </div>
            ))}
          </Seccion>
        </div>
        <div>
          <Seccion plegable titulo="Datos">
            <div className="rejilla">
              <Entrada etiqueta="Nombre" value={f.nombre ?? ''} onChange={cambiar('nombre')} ancho="completo" />
              <Entrada etiqueta="Instagram" value={f.instagram ?? ''} onChange={cambiar('instagram')} ancho="medio" />
              <Entrada etiqueta="WhatsApp" value={f.telefono ?? ''} onChange={cambiar('telefono')} ancho="medio" inputMode="tel" />
              <Entrada etiqueta="Correo" value={f.email ?? ''} onChange={cambiar('email')} ancho="medio" />
              <Entrada etiqueta={CLIENTE.interes.etiqueta} value={f.interes ?? ''} onChange={cambiar('interes')} ancho="medio" />
              <Area etiqueta="Notas" value={f.notas ?? ''} onChange={cambiar('notas')} />
              <Boton variante="primario" ocupado={guardarDatos.ocupado} onClick={() => guardarDatos.correr(async () => {
                const { error } = await sb.from('contactos').update({
                  nombre: f.nombre, instagram: f.instagram || null, telefono: f.telefono || null, email: f.email || null,
                  interes: f.interes || null, notas: f.notas || null,
                }).eq('id', c.id);
                if (error) throw error;
                datos.recargar();
              }, 'Datos guardados')}>Guardar datos</Boton>
            </div>
          </Seccion>
          <Seccion plegable titulo="Atribución">
            <p className="ayuda">De dónde vino (primer toque). La agenda la llena con los UTM del link; si llegó sin UTM queda SIN DATO.</p>
            <div className="rejilla">
              <Selector etiqueta="Origen" value={atr.origen ?? ''} onChange={(e) => { const v = e.target.value; setAtr((x) => ({ ...x, origen: v })); }}
                vacio="SIN DATO" opciones={Object.entries(ORIGENES)} ancho="medio" />
              {UTM.map(([k, etiqueta]) => (
                <Entrada key={k} etiqueta={etiqueta} value={atr[k] ?? ''} maxLength={300} onChange={(e) => { const v = e.target.value; setAtr((x) => ({ ...x, [k]: v })); }} ancho="medio" />
              ))}
              <Boton variante="primario" ocupado={guardarAtr.ocupado} onClick={() => guardarAtr.correr(async () => {
                const { error } = await sb.from('contactos').update(Object.fromEntries(Object.entries(atr).map(([k, v]) => [k, v.trim() || null]))).eq('id', c.id);
                if (error) throw error;
                datos.recargar();
              }, 'Atribución guardada')}>Guardar atribución</Boton>
            </div>
          </Seccion>
          <Seccion plegable titulo="Calificación">
            <div className="rejilla">
              <Entrada etiqueta={`Capital declarado (${SIMBOLO})`} type="number" min="0" step={PASO_MONTO} value={cal.capital} onChange={(e) => { const v = e.target.value; setCal((x) => ({ ...x, capital: v })); }} ancho="medio" disabled={!opera} />
              <Selector etiqueta="¿Califica?" value={cal.califica} onChange={(e) => { const v = e.target.value; setCal((x) => ({ ...x, califica: v })); }} vacio="Sin definir" opciones={[['si', 'Sí'], ['no', 'No']]} ancho="medio" disabled={!opera} />
              {cal.califica === 'no' ? <Entrada etiqueta="Motivo de no califica" value={cal.motivo} onChange={(e) => { const v = e.target.value; setCal((x) => ({ ...x, motivo: v })); }} ancho="completo" disabled={!opera} /> : null}
              <Entrada etiqueta="Puntaje (0 a 10)" type="number" min="0" max="10" value={cal.puntaje} onChange={(e) => { const v = e.target.value; setCal((x) => ({ ...x, puntaje: v })); }} ancho="medio" disabled={!opera} />
              <Entrada etiqueta="Notas de calificación" value={cal.notas} onChange={(e) => { const v = e.target.value; setCal((x) => ({ ...x, notas: v })); }} ancho="medio" disabled={!opera} />
              {opera ? <Boton variante="primario" ocupado={guardarCal.ocupado} onClick={() => guardarCal.correr(async () => {
                await rpc('fn_calificar_contacto', {
                  p_contacto_id: c.id, p_capital_declarado: cal.capital === '' ? null : Number(cal.capital),
                  p_califica: cal.califica === '' ? null : cal.califica === 'si', p_motivo_no_califica: cal.motivo || null,
                  p_puntaje: cal.puntaje === '' ? null : Number(cal.puntaje), p_notas: cal.notas || null,
                });
                datos.recargar();
              }, 'Calificación guardada')}>Guardar calificación</Boton> : null}
            </div>
          </Seccion>
          {opera ? (
            <Seccion plegable titulo="Mover de etapa">
              <p className="ayuda">«Agendado», «Tuvo llamada» y «Cliente» se marcan solos. Aquí puedes mover a mano:</p>
              <div className="botonera">
                {(['nuevo', 'conversacion', 'perdido', 'no_califica'] as Etapa[]).filter((e) => e !== c.etapa).map((e) => (
                  <Boton key={e} variante={e === 'perdido' || e === 'no_califica' ? 'peligro' : 'secundario'}
                    onClick={() => (e === 'perdido' || e === 'no_califica' ? setMarcar(e) : accion.correr(async () => { await rpc('fn_marcar_contacto', { p_contacto_id: c.id, p_etapa: e }); datos.recargar(); }, 'Etapa cambiada'))}>
                    {ETAPAS[e]}
                  </Boton>
                ))}
              </div>
            </Seccion>
          ) : null}
          <Seccion plegable titulo="Historial">
            <ol className="linea-tiempo">
              {eventos.map((e) => (
                <li key={e.id}>
                  <strong>{TIPOS[e.tipo] ?? e.tipo}</strong> <span className="tenue">{fechaHora(e.ocurrido_el)}{e.via !== 'web' ? ` · ${e.via}` : ''}</span>
                  {describir(e) ? <div>{describir(e)}</div> : null}
                </li>
              ))}
            </ol>
          </Seccion>
        </div>
      </div>
      <ModalAgendar abierto={agendar} contacto={min} onCerrar={() => setAgendar(false)} alTerminar={() => { setAgendar(false); datos.recargar(); }} />
      <ModalResultado llamada={resultado} onCerrar={() => setResultado(null)} alTerminar={(l, r, s) => { setResultado(null); despuesDeResultado(l, r, s, datos.recargar, puedeCobrar(perfil)); }} />
      <ModalReagendar llamada={reagendar} onCerrar={() => setReagendar(null)} alTerminar={() => { setReagendar(null); datos.recargar(); }} />
      <PedirMotivo titulo={marcar ? `Marcar como «${ETAPAS[marcar]}»` : ''} abierto={!!marcar} onCerrar={() => setMarcar(null)} boton="Marcar" peligro
        alConfirmar={(motivo) => accion.correr(async () => { await rpc('fn_marcar_contacto', { p_contacto_id: c.id, p_etapa: marcar, p_nota: motivo }); datos.recargar(); }, 'Etapa cambiada')} />
    </>
  );
}
