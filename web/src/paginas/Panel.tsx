import { useState, type ReactNode } from 'react';
import {
  CLIENTE, conModulo, fecha, finMes, hoyLocal, inicioMes, nombreMes, num, pct, rpc, sb, dinero, whatsapp, hora, HORA_DE, vePlata, puedeCobrar,
} from '../lib';
import { Boton, Celda, Encabezado, Espera, Etiqueta, Fallo, ir, Kpi, Seccion, SelectorMes, useAccion, useAhora, useDatos, usePerfil, Vacio } from '../ui';
import { ModalPago, ModalReagendar, ModalResultado, type CobroV, type LlamadaV } from '../modales';
import { momento, partirDia, resumenDelDia } from '../dia';
import { comisionesVisibles } from '../formato';
import { metasDelMes, parteDe, PARTES, pasosDelEmbudo, type DatosEmbudo, type Meta, type Paso } from '../embudo';
import { esFase } from '../setting';
import type { Pregunta } from '../cierre';
import { PROPIO } from '../propio';
import { despuesDeResultado, FilaLlamada } from './Llamadas';
import { TarjetaComision, type Comision, type Plata } from './Caja';
import { EmbudoSetting } from './Setting';
import { ORIGENES, type Origen } from '../leads';

interface FilaAtribucion {
  origen: Origen | null; campana: string | null; anuncio: string | null; contactos: number; agendaron: number; asistieron: number;
  clientes: number; nivel_a: number; nivel_b: number; nivel_c_frio: number; cash_cobrado: number | null;
}

/** Contactos que llegaron en el mes, por origen, campaña y anuncio, y qué pasó con ellos después. */
function DeDondeVienen({ filas, ve }: { filas: FilaAtribucion[]; ve: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const sumar = (xs: FilaAtribucion[]) => xs.reduce((t, f) => ({
    ...t, contactos: t.contactos + f.contactos, agendaron: t.agendaron + f.agendaron, asistieron: t.asistieron + f.asistieron,
    clientes: t.clientes + f.clientes, nivel_a: t.nivel_a + f.nivel_a, nivel_b: t.nivel_b + f.nivel_b, nivel_c_frio: t.nivel_c_frio + f.nivel_c_frio,
    cash_cobrado: t.cash_cobrado === null || f.cash_cobrado === null ? null : Number(t.cash_cobrado) + Number(f.cash_cobrado),
  }), { origen: null, campana: null, anuncio: null, contactos: 0, agendaron: 0, asistieron: 0, clientes: 0, nivel_a: 0, nivel_b: 0, nivel_c_frio: 0, cash_cobrado: ve ? 0 : null } as FilaAtribucion);
  const porOrigen = (['pagado', 'organico', null] as (Origen | null)[])
    .map((o) => ({ ...sumar(filas.filter((f) => f.origen === o)), origen: o }))
    .filter((f) => f.contactos);
  const detalle = filas.filter((f) => f.campana || f.anuncio);
  const fila = (f: FilaAtribucion, titulo: ReactNode, k: string) => (
    <tr key={k}>
      <Celda lugar="titulo">{titulo}</Celda>
      <Celda num t="Llegaron">{num(f.contactos)}</Celda>
      <Celda num t="Nivel A / B / C-frío">{num(f.nivel_a)} / {num(f.nivel_b)} / {num(f.nivel_c_frio)}</Celda>
      <Celda num t="Agendaron">{num(f.agendaron)} <small className="tenue">{pct(f.contactos ? f.agendaron / f.contactos : null)}</small></Celda>
      <Celda num t="Asistieron">{num(f.asistieron)}</Celda>
      <Celda num t="Clientes">{num(f.clientes)} <small className="tenue">{pct(f.contactos ? f.clientes / f.contactos : null)}</small></Celda>
      {ve ? <Celda num t="Cash cobrado">{f.cash_cobrado === null ? 'SIN DATO' : dinero(f.cash_cobrado, true)}</Celda> : null}
    </tr>
  );
  if (!filas.length) return <Vacio>No llegaron contactos este mes.</Vacio>;
  return (
    <div className="tabla-envoltura">
      <table className="tabla fichas" role="table">
        <thead><tr><th>Origen</th><th className="num">Llegaron</th><th className="num">Nivel A / B / C-frío</th><th className="num">Agendaron</th><th className="num">Asistieron</th><th className="num">Clientes</th>{ve ? <th className="num">Cash cobrado</th> : null}</tr></thead>
        <tbody>
          {porOrigen.map((f) => fila(f, <strong>{f.origen ? ORIGENES[f.origen] : 'SIN DATO (sin UTM)'}</strong>, f.origen ?? 'sin'))}
          {abierto ? detalle.map((f, i) => fila(f, <span className="tenue">↳ {[f.campana, f.anuncio].filter(Boolean).join(', ')}</span>, `d${i}`)) : null}
        </tbody>
      </table>
      {detalle.length ? <Boton variante="fantasma" onClick={() => setAbierto(!abierto)}>{abierto ? 'Ocultar campañas y anuncios' : `Ver por campaña y anuncio (${detalle.length})`}</Boton> : null}
      <p className="ayuda">Cuenta a los contactos que <b>llegaron</b> este mes y lo que pasó con ellos después, aunque haya sido otro mes. El origen sale de los UTM del link de la agenda.</p>
    </div>
  );
}

interface Embudo extends DatosEmbudo { sin_resultado: number }
interface Hoy {
  hoy: string; cuotas_hoy: CobroV[] | null; cuotas_en_mora: CobroV[] | null; llamadas_hoy: LlamadaV[]; llamadas_sin_resultado: LlamadaV[];
  ventas_sin_registrar: LlamadaV[]; seguimientos: { id: string; contacto_id: string; contacto_nombre: string; telefono: string | null; para_el: string; nota: string }[];
}

/** Un paso del embudo: la barra dibuja el mismo porcentaje que dice el texto. */
export function PasoEmbudo({ p, nota }: { p: Paso; nota?: string }) {
  const detalle = [p.tasa !== null ? `${pct(p.tasa)} ${p.de}` : '', p.extra ?? '', nota ?? ''].filter(Boolean).join(', ');
  return (
    <div className="barra-embudo">
      <span className="barra-titulo">{p.titulo}</span>
      <strong className={p.valor === null ? 'sin-dato' : ''}>{p.valor === null ? 'SIN DATO' : num(p.valor)}</strong>
      {p.tasa !== null ? <div className="barra-pista"><div className="barra-relleno" style={{ width: `${Math.min(100, Math.round(p.tasa * 100))}%` }} /></div> : null}
      {detalle ? <small className={p.flojo ? 'ambar' : ''}>{detalle}</small> : null}
    </div>
  );
}

/** Un número del mes contra su objetivo: verde si lo alcanza, ámbar si no. */
function KpiMeta({ m }: { m: Meta }) {
  const texto = (n: number | null) => (n === null ? 'SIN DATO' : m.en === 'numero' ? num(n) : pct(n));
  const falta = m.valor === null || m.meta === null ? null : m.valor - m.meta;
  const puntos = falta === null || m.en === 'numero' ? '' : `, ${falta >= 0 ? '+' : ''}${(Math.round(falta * 1000) / 10).toLocaleString(CLIENTE.idioma)} pts`;
  return <Kpi titulo={m.titulo} valor={texto(m.valor)} tono={falta === null ? undefined : falta >= 0 ? 'verde' : 'ambar'} detalle={<>Objetivo: {texto(m.meta)}{puntos}<br />{m.detalle}</>} />;
}

/**
 * El día en orden de hora: lo que pasó, dónde estamos y la llamada que toca.
 * En el celular, si ya pasaron varias y queda otra por delante, las anteriores se pliegan: la que toca se ve sin bajar.
 */
function LineaDelDia({ llamadas, ahora, onResultado, onReagendar }: { llamadas: LlamadaV[]; ahora: number; onResultado: (l: LlamadaV) => void; onReagendar: (l: LlamadaV) => void }) {
  const { antes, siguiente, despues } = partirDia(llamadas, ahora);
  const [verAntes, setVerAntes] = useState(() => window.matchMedia('(min-width: 761px)').matches);
  const [celular] = useState(!verAntes);
  const pliega = celular && !!siguiente && antes.length > 1;
  const faltan = antes.filter((l) => l.estado === 'agendada' && momento(l, ahora) === 'pasada').length;
  const fila = (l: LlamadaV) => (
    <li key={l.id} className={l === siguiente ? 'toca' : l.estado === 'agendada' && momento(l, ahora) === 'pasada' ? 'falta' : ''}>
      <FilaLlamada l={l} compacta siguiente={l === siguiente} ahora={ahora} onResultado={() => onResultado(l)} onReagendar={() => onReagendar(l)} />
    </li>
  );
  return (
    <ol className="dia" aria-label="Llamadas de hoy">
      {pliega ? (
        <li className="anteriores"><button type="button" className="boton boton-fantasma" aria-expanded={verAntes} onClick={() => setVerAntes((x) => !x)}>
          {verAntes ? 'Ocultar anteriores' : `Ver ${antes.length} anteriores${faltan ? `, ${faltan === 1 ? 'falta 1 resultado' : `faltan ${faltan} resultados`}` : ''}`}
        </button></li>
      ) : null}
      {pliega && !verAntes ? null : antes.map(fila)}
      <li className="ahora"><strong>{hora(new Date(ahora).toISOString())}</strong><span>Ahora</span></li>
      {siguiente ? fila(siguiente) : null}
      {despues.map(fila)}
    </ol>
  );
}

export default function Panel() {
  const perfil = usePerfil();
  const ahora = useAhora();
  const [mes, setMes] = useState(inicioMes());
  const ve = vePlata(perfil);
  const cobra = puedeCobrar(perfil);
  const esMesActual = mes === inicioMes();
  const plata = useDatos(async () => (ve ? rpc<Plata>('fn_plata', { p_desde: mes, p_hasta: finMes(mes) }) : null), [mes, ve]);
  // La tira de arriba es siempre de este mes, aunque abajo se esté mirando otro
  const plataActual = useDatos(async () => (ve && !esMesActual ? rpc<Plata>('fn_plata', { p_desde: inicioMes(), p_hasta: finMes(inicioMes()) }) : null), [ve, esMesActual]);
  // Quien no ve la plata igual ve SU comisión, si tiene una
  const mia = useDatos(async () => (ve ? [] : rpc<Comision[]>('fn_comision', { p_desde: mes, p_hasta: finMes(mes) })), [mes, ve]);
  const embudo = useDatos(() => rpc<Embudo>('fn_embudo', { p_desde: mes, p_hasta: finMes(mes) }), [mes]);
  const preguntas = useDatos(() => rpc<Pregunta[]>('fn_preguntas_cierre'), []);
  // Con la pestaña abierta de un día para el otro, la fecha avanza sola: la lista tiene que ser la de ese día
  const dia = hoyLocal();
  const hoy = useDatos(() => rpc<Hoy>('fn_vence_hoy'), [dia]);
  const atribucion = useDatos(() => rpc<FilaAtribucion[]>('fn_atribucion', { p_desde: mes, p_hasta: finMes(mes) }), [mes]);
  const fups = useDatos(() => rpc<{ para_enviar: unknown[]; despedidas_sin_respuesta: unknown[]; para_iniciar: unknown[] }>('fn_fups_hoy'), [dia]);
  const [pago, setPago] = useState<CobroV | null>(null);
  const [resultado, setResultado] = useState<LlamadaV | null>(null);
  const [reagendar, setReagendar] = useState<LlamadaV | null>(null);
  const accion = useAccion();
  const recargar = () => { for (const x of [plata, plataActual, mia, embudo, preguntas, hoy, fups, atribucion]) x.recargar(); };
  const p = plata.datos;
  const pHoy = esMesActual ? p : plataActual.datos;
  const e = embudo.datos;
  const h = hoy.datos;
  const f = fups.datos;
  const comisiones = comisionesVisibles(p?.comisiones ?? mia.datos ?? []);
  const cuotas = [...(h?.cuotas_en_mora ?? []), ...(h?.cuotas_hoy ?? [])];
  // Las 8 fases de la OSS tienen su propio embudo, con el estándar al lado: aquí se repetirían
  const pasos = e ? pasosDelEmbudo(e, preguntas.datos?.filter((q) => !esFase(q.campo))) : [];
  const fupsHoy = f ? f.para_enviar.length + f.despedidas_sin_respuesta.length + f.para_iniciar.length : 0;
  const agendadas = h?.llamadas_hoy.filter((l) => l.estado === 'agendada') ?? [];
  const sinResultado = h ? agendadas.filter((l) => momento(l, ahora) === 'pasada').length + h.llamadas_sin_resultado.length : 0;
  const nombreDelMes = nombreMes(mes).split(' ')[0];
  const mesActual = nombreMes(inicioMes()).split(' ')[0].toLowerCase();
  return (
    <>
      <Encabezado titulo={`Hola, ${perfil.nombre.split(' ')[0]}`} sub={<>
        {h ? <span className="resumen-dia">{resumenDelDia({ quedan: agendadas.filter((l) => momento(l, ahora) !== 'pasada').length, sinResultado, ventasSinRegistrar: cobra ? h.ventas_sin_registrar.length : 0, cobros: cobra ? cuotas.length : 0 })}</span> : null}
        <span>{fecha(hoyLocal(), true)}, hora de {HORA_DE}</span>
      </>} />
      <Fallo error={hoy.error ?? plata.error ?? plataActual.error ?? mia.error ?? embudo.error ?? preguntas.error ?? fups.error} recargar={recargar} />

      <div className="dos-columnas hoy">
        <div>
          {ve ? (
            <div className="kpis tira">
              <Kpi titulo={`Cash de ${mesActual}`} tono="verde" valor={pHoy ? dinero(pHoy.cash_neto) : '…'}
                detalle={pHoy ? (Number(pHoy.reembolsado) ? `ya sin ${dinero(pHoy.reembolsado)} reembolsados` : pHoy.n_pagos === 1 ? '1 pago' : `${pHoy.n_pagos} pagos`) : null} />
              <Kpi titulo="Por cobrar" valor={pHoy ? dinero(pHoy.por_cobrar) : '…'}
                detalle={pHoy ? (Number(pHoy.en_mora) > 0 ? <span className="rojo">{dinero(pHoy.en_mora)} en mora</span> : 'nada en mora') : null} />
            </div>
          ) : null}
          <Seccion llana titulo="Tu día">
            {!h ? <Espera error={hoy.error} /> : !h.llamadas_hoy.length ? (
              <Vacio>No hay llamadas hoy. <a href="#/llamadas">Ver las próximas</a></Vacio>
            ) : <LineaDelDia llamadas={h.llamadas_hoy} ahora={ahora} onResultado={setResultado} onReagendar={setReagendar} />}
          </Seccion>
          {h?.llamadas_sin_resultado.length ? (
            <Seccion llana titulo="De días anteriores, falta el resultado">
              {h.llamadas_sin_resultado.map((l) => <FilaLlamada key={l.id} l={l} ahora={ahora} onResultado={() => setResultado(l)} onReagendar={() => setReagendar(l)} />)}
            </Seccion>
          ) : null}
          {h?.ventas_sin_registrar.length ? (
            <Seccion llana titulo="Ventas sin registrar">
              {h.ventas_sin_registrar.map((l) => (
                <div key={l.id} className="item">
                  <span><a href={`#/contacto/${l.contacto_id}`}><strong>{l.contacto_nombre}</strong></a><small>compró en la llamada del {fecha(l.inicio)}</small></span>
                  {cobra ? <Boton variante="primario" onClick={() => ir(`ventas/nueva?contacto=${l.contacto_id}&llamada=${l.id}${l.sena ? `&sena=${l.sena}` : ''}`)}>Registrar venta</Boton> : null}
                </div>
              ))}
            </Seccion>
          ) : null}
          {cuotas.length ? (
            <Seccion llana titulo="Cobros de hoy">
              {cuotas.map((c) => {
                const wa = whatsapp(c.telefono, `Hola ${c.contacto_nombre.split(' ')[0]}, te escribo por la cuota ${c.n_cuota} de ${c.servicio}.`);
                return (
                  <div key={c.id} className="item">
                    <span><a href={`#/ventas/${c.venta_id}`}><strong>{c.contacto_nombre}</strong></a>
                      <small>{dinero(c.monto)}, cuota {c.n_cuota} de {c.n_cuotas}{' '}{c.en_mora ? <Etiqueta tono="rojo">{c.dias_mora} d de mora</Etiqueta> : <Etiqueta tono="ambar">vence hoy</Etiqueta>}</small></span>
                    <span className="acciones">
                      {wa ? <a className="boton boton-fantasma" href={wa} target="_blank" rel="noreferrer">WhatsApp</a> : null}
                      {cobra ? <Boton onClick={() => setPago(c)}>Registrar pago</Boton> : null}
                    </span>
                  </div>
                );
              })}
            </Seccion>
          ) : null}
          {fupsHoy && f ? (
            <Seccion llana titulo="Seguimientos post-call">
              <div className="item">
                <span><strong>{f.para_enviar.length ? `${f.para_enviar.length} para escribir hoy` : 'Nada para escribir hoy'}</strong>
                  {f.para_iniciar.length || f.despedidas_sin_respuesta.length ? <small>{[
                    f.para_iniciar.length ? (f.para_iniciar.length === 1 ? '1 llamada sin seguimiento' : `${f.para_iniciar.length} llamadas sin seguimiento`) : '',
                    f.despedidas_sin_respuesta.length ? (f.despedidas_sin_respuesta.length === 1 ? '1 despedida sin respuesta' : `${f.despedidas_sin_respuesta.length} despedidas sin respuesta`) : '',
                  ].filter(Boolean).join(', ')}</small> : null}</span>
                <Boton onClick={() => ir('seguimientos')}>Ver la cola</Boton>
              </div>
            </Seccion>
          ) : null}
          {h?.seguimientos.length ? (
            <Seccion llana titulo="Recordatorios">
              {h.seguimientos.map((s) => (
                <div key={s.id} className="item">
                  <span><a href={`#/contacto/${s.contacto_id}`}><strong>{s.contacto_nombre}</strong></a>
                    <small>{s.nota}{s.para_el < (h.hoy ?? '') ? <> <Etiqueta tono="rojo">desde {fecha(s.para_el)}</Etiqueta></> : null}</small></span>
                  <Boton ocupado={accion.ocupado} onClick={() => accion.correr(async () => {
                    const { error } = await sb.from('seguimientos').update({ hecho: true, hecho_el: new Date().toISOString() }).eq('id', s.id);
                    if (error) throw error;
                    hoy.recargar();
                  }, 'Hecho')}>Hecho</Boton>
                </div>
              ))}
            </Seccion>
          ) : null}
        </div>
        <Seccion titulo="El mes" acciones={<SelectorMes mes={mes} onCambio={setMes} />}>
          {ve && !esMesActual ? <div className="item"><span>Cash de {nombreDelMes.toLowerCase()}</span><strong>{p ? dinero(p.cash_neto) : '…'}</strong></div> : null}
          {comisiones.length ? <div className="comisiones">{comisiones.map((c) => <TarjetaComision key={c.beneficiario_id + c.sobre} c={c} propia={c.beneficiario_id === perfil.id} />)}</div> : null}
          {e && CLIENTE.metas ? <div className="kpis kpis-chicos">{metasDelMes(e, CLIENTE.metas).map((m) => <KpiMeta key={m.titulo} m={m} />)}</div> : null}
          {!e || !preguntas.datos ? <Espera error={embudo.error ?? preguntas.error} /> : (
            <div className="embudo">
              {PARTES.map(([parte, titulo]) => (
                <div key={parte} className="parte" role="group" aria-label={titulo}>
                  <h3>{titulo}{parteDe(perfil.rol) === parte ? <Etiqueta tono="verde">Tu parte</Etiqueta> : null}</h3>
                  {pasos.filter((x) => x.parte === parte).map((x) => <PasoEmbudo key={x.titulo} p={x} nota={x.titulo === 'Cierres' && p?.ticket_medio ? `ticket ${dinero(p.ticket_medio, true)}` : undefined} />)}
                </div>
              ))}
              <p className="ayuda">
                {esMesActual && e.sin_resultado ? <><b>{e.sin_resultado === 1 ? 'Falta 1 resultado' : `Faltan ${e.sin_resultado} resultados`}</b> para que el show-up sea real. </> : null}
                Son los números de todo el equipo. Lo de conseguir la llamada sale del <a href="#/cierre">cierre del día</a>.
              </p>
            </div>
          )}
        </Seccion>
      </div>
      {conModulo('cierre_etapas') ? (
        <Seccion plegable titulo={`Embudo de setting (${nombreDelMes.toLowerCase()})`}>
          {!e || (ve && !p) ? <Espera error={embudo.error ?? plata.error} /> : <EmbudoSetting e={e} plata={p ?? null} />}
        </Seccion>
      ) : null}
      <Seccion plegable titulo={`De dónde vienen (${nombreDelMes.toLowerCase()})`}>
        {atribucion.error ? <Fallo error={atribucion.error} recargar={atribucion.recargar} /> : !atribucion.datos ? <Espera /> : <DeDondeVienen filas={atribucion.datos} ve={ve} />}
      </Seccion>
      {PROPIO.panel ? <PROPIO.panel /> : null}
      <ModalPago cobro={pago} onCerrar={() => setPago(null)} alTerminar={() => { setPago(null); recargar(); }} />
      <ModalResultado llamada={resultado} onCerrar={() => setResultado(null)} alTerminar={(l, r, s) => { setResultado(null); despuesDeResultado(l, r, s, recargar, cobra); }} />
      <ModalReagendar llamada={reagendar} onCerrar={() => setReagendar(null)} alTerminar={() => { setReagendar(null); recargar(); }} />
    </>
  );
}
