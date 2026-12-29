import { noCalificaron } from '../embudo';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CLIENTE, diaLocal, esAdmin, fecha, hoyLocal, leer, num, OBJECIONES, pct, rpc, sb, sumarDias, dinero, deInputLocal, vePlata, cargaCierre,
} from '../lib';
import { Area, Boton, Cargando, Celda, Encabezado, Espera, Entrada, Fallo, Kpi, Seccion, Selector, useAccion, useDatos, useEquipo, usePerfil, Vacio } from '../ui';
import { formulario, totalDe, valorDe, type Pregunta, type Reporte } from '../cierre';

/** Aviso del EOD en Discord (función reporte-dia). Si no está configurado o falla, el cierre igual quedó guardado. */
async function avisarDiscord(id: string) {
  try { await sb.functions.invoke('reporte-dia', { body: { reporte_id: id } }); } catch { /* opcional */ }
}

export default function CierreDia() {
  const perfil = usePerfil();
  const equipo = useEquipo();
  const hoy = hoyLocal();
  const [dia, setDia] = useState(hoy);
  const [setter, setSetter] = useState(perfil.id);
  const [f, setF] = useState<Record<string, string>>({});
  // Qué pregunta el cierre lo dice la base: cambia de un CRM a otro
  const preguntas = useDatos(() => rpc<Pregunta[]>('fn_preguntas_cierre'), []);
  const lista = preguntas.datos ?? [];
  const { ocupado, correr } = useAccion();
  const desde = sumarDias(hoy, -30);
  const historial = useDatos(() => leer<Reporte>(sb.from('v_reportes_dia').select('*').gte('fecha', desde).order('fecha', { ascending: false })), []);
  const agendas = useDatos(() => leer<{ agendada_el: string; reagendada_de: string | null }>(
    sb.from('llamadas').select('agendada_el, reagendada_de').gte('agendada_el', deInputLocal(`${desde}T00:00`)!)), []);
  const ve = vePlata(perfil);
  const carga = cargaCierre(perfil.rol);
  const delDia = useDatos(async () => {
    const [embudo, plata] = await Promise.all([
      rpc<{ agendas: number; agendas_no_califican?: number; asistencias: number; no_show: number; cierres: number; llamadas_programadas: number }>('fn_embudo', { p_desde: dia, p_hasta: dia }),
      ve ? rpc<{ cash_cobrado: number }>('fn_plata', { p_desde: dia, p_hasta: dia }) : null,
    ]);
    return { embudo, plata };
  }, [dia]);

  const existente = historial.datos?.find((r) => r.fecha === dia && r.setter_id === setter);
  // Se rellena el formulario solo al elegir otro día o setter (no cuando se recargan los datos tras guardar).
  const cargado = useRef('');
  useEffect(() => {
    if (!historial.datos || !preguntas.datos) return;
    const clave = `${dia}|${setter}`;
    if (cargado.current === clave) return;
    cargado.current = clave;
    setF(formulario(preguntas.datos, existente));
  }, [historial.datos, preguntas.datos, dia, setter]); // eslint-disable-line react-hooks/exhaustive-deps

  const agendasPorDia = useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of agendas.datos ?? []) if (!a.reagendada_de) { const d = diaLocal(a.agendada_el); m[d] = (m[d] ?? 0) + 1; }
    return m;
  }, [agendas.datos]);
  const totalAgendas = Object.entries(agendasPorDia).filter(([d]) => d >= desde).reduce((a, [, n]) => a + n, 0);
  const setters = (equipo.datos ?? []).filter((p) => p.activo && (cargaCierre(p.rol) || p.id === setter));
  const guardar = () => correr(async () => {
    const id = await rpc<string>('fn_guardar_cierre', {
      p_fecha: dia, p_setter_id: setter,
      p_datos: Object.fromEntries(lista.map((q) => { const v = f[q.campo] ?? ''; return [q.campo, q.tipo === 'texto' ? v : v === '' ? null : Number(v)]; })),
    });
    historial.recargar();
    void avisarDiscord(id);
  }, 'EOD guardado');
  const d = delDia.datos;
  const numeros = lista.filter((q) => q.tipo === 'numero');
  const textos = lista.filter((q) => q.tipo === 'texto');
  const listo = Boolean(historial.datos && preguntas.datos);
  /** Lo que ayuda a contestar: lo de la pregunta, y lo que el CRM ya sabe de ese día. */
  const ayudaDe = (q: Pregunta) => {
    if (q.puede_faltar && existente && valorDe(existente, q.campo) === null) return 'Este cierre es de antes de esta pregunta: si no lo sabes, déjalo vacío.';
    const crm = q.campo === 'agendas_logradas' && agendasPorDia[dia] !== undefined ? ` El CRM registró ${agendasPorDia[dia]} ese día en total.` : '';
    return `${q.ayuda ?? ''}${crm}`.trim() || undefined;
  };
  const cambiar = (campo: string) => (e: { target: { value: string } }) => { const v = e.target.value; setF((x) => ({ ...x, [campo]: v })); };
  return (
    <>
      <Encabezado titulo="Cierre del día" sub={carga ? <>
        <span>{lista.length ? `${lista.length} datos y listo. ` : ''}Al guardarlo, sale en el canal de reportes de Discord.</span>
        {CLIENTE.tutorial_cierre ? <a href={CLIENTE.tutorial_cierre} target="_blank" rel="noreferrer">Ver cómo se llena</a> : null}
      </> : 'Lo que cargó quien agenda, y lo que registró el CRM.'} />
      <Fallo error={preguntas.error} recargar={preguntas.recargar} />
      <div className={carga ? 'dos-columnas' : ''}>
        {carga ? (
          <Seccion titulo={dia === hoy ? 'Hoy' : fecha(dia, true)}>
            <div className="rejilla">
              <Entrada etiqueta="Día" type="date" max={hoy} min={sumarDias(hoy, -60)} value={dia} onChange={(e) => setDia(e.target.value)} ancho="medio" />
              {esAdmin(perfil) && setters.length > 1 ? (
                <Selector etiqueta="Setter" value={setter} onChange={(e) => setSetter(e.target.value)} opciones={setters.map((p) => [p.id, p.nombre])} ancho="medio" />
              ) : <div className="campo campo-medio" />}
              {lista.map((q) => {
                const comun = { etiqueta: q.etiqueta, disabled: !listo, value: f[q.campo] ?? '', onChange: cambiar(q.campo), ayuda: ayudaDe(q) };
                if (q.tipo === 'numero') return <Entrada key={q.campo} {...comun} type="number" min="0" inputMode="numeric" ancho={q.campo === 'conversaciones_nuevas' ? undefined : 'medio'} />;
                return q.maximo > 300
                  ? <Area key={q.campo} {...comun} maxLength={q.maximo} placeholder="Lo que viste hoy: un mensaje que funcionó, algo que frena a los leads, una idea para mañana…" />
                  : <Entrada key={q.campo} {...comun} maxLength={q.maximo} list={q.campo === 'objecion_mas_escuchada' ? 'objeciones-eod' : undefined} />;
              })}
              <datalist id="objeciones-eod">{OBJECIONES.map((o) => <option key={o} value={o} />)}</datalist>
              <Boton variante="primario" ocupado={ocupado} disabled={!listo} onClick={guardar} className="ancho-completo">{existente ? 'Actualizar EOD' : 'Guardar EOD'}</Boton>
              {existente ? <p className="ayuda">Guardado el {fecha(existente.guardado_el)}. Si lo corriges, se reemplaza.</p> : null}
            </div>
          </Seccion>
        ) : null}
        <Seccion titulo={carga ? 'Lo que dice el CRM de ese día' : dia === hoy ? 'Hoy' : fecha(dia, true)}>
          {carga ? null : <div className="rejilla"><Entrada etiqueta="Día" type="date" max={hoy} min={sumarDias(hoy, -60)} value={dia} onChange={(e) => setDia(e.target.value)} ancho="medio" /></div>}
          <Fallo error={delDia.error} recargar={delDia.recargar} />
          {!d ? <Espera error={delDia.error} /> : (
            <div className="kpis kpis-chicos">
              <Kpi titulo="Agendas nuevas" valor={num(d.embudo.agendas)} detalle={noCalificaron(d.embudo.agendas_no_califican)} />
              <Kpi titulo="Llamadas del día" valor={num(d.embudo.llamadas_programadas)} detalle={`${d.embudo.asistencias} asistieron, ${d.embudo.no_show} no-show`} />
              <Kpi titulo="Ventas" valor={num(d.embudo.cierres)} />
              {d.plata ? <Kpi titulo="Cash del día" valor={dinero(d.plata.cash_cobrado)} tono="verde" /> : null}
              {Number(f.calendarios_enviados) > 0 && f.agendas_logradas ? <Kpi titulo="Agendas / calendarios" valor={pct(Number(f.agendas_logradas) / Number(f.calendarios_enviados))} detalle="las tuyas" /> : null}
            </div>
          )}
        </Seccion>
      </div>
      <Seccion plegable={carga} titulo="Últimos 30 días">
        <Fallo error={historial.error} recargar={historial.recargar} />
        {(historial.cargando && !historial.datos) || (preguntas.cargando && !preguntas.datos) ? <Cargando /> : !historial.datos?.length ? <Vacio>Todavía no hay cierres del día.</Vacio> : (
          <div className="tabla-envoltura">
            <table className="tabla fichas" role="table">
              <thead><tr><th>Día</th><th>Setter</th>{numeros.map((q) => <th key={q.campo} className="num" title={q.etiqueta}>{q.corta}</th>)}<th className="num">Agendas (CRM)</th>{textos.map((q) => <th key={q.campo}>{q.corta}</th>)}</tr></thead>
              <tbody>
                {historial.datos.map((r) => (
                  <tr key={r.id} className="clicable" onClick={() => { setDia(r.fecha); setSetter(r.setter_id); window.scrollTo(0, 0); }}>
                    <Celda lugar="titulo">{fecha(r.fecha, true)}</Celda><Celda lugar="lado">{r.setter_nombre}</Celda>
                    {numeros.map((q) => <Celda key={q.campo} num t={q.etiqueta}>{valorDe(r, q.campo) ?? '—'}</Celda>)}
                    <Celda num t="Agendas (CRM)">{agendasPorDia[r.fecha] ?? 0}</Celda>
                    {textos.map((q) => <Celda key={q.campo} t={q.corta} className="nota-corta" vacia={!valorDe(r, q.campo)}>{valorDe(r, q.campo) ?? ''}</Celda>)}
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={2} className="ficha-titulo"><strong>Total</strong></td>
                {numeros.map((q) => <Celda key={q.campo} num t={q.etiqueta} vacia={!q.se_suma}>{q.se_suma ? totalDe(q, historial.datos!) ?? '—' : ''}</Celda>)}
                <Celda num t="Agendas (CRM)">{totalAgendas}</Celda>{textos.length ? <td colSpan={textos.length} className="ficha-vacia" /> : null}</tr></tfoot>
            </table>
          </div>
        )}
      </Seccion>
    </>
  );
}
