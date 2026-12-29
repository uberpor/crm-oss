import { useMemo, useState } from 'react';
import { esAdmin, fecha, leer, RESULTADOS, rpc, sb, type Resultado } from '../lib';
import { Boton, Cargando, Copiar, Encabezado, Etiqueta, Fallo, Kpi, Seccion, Selector, useAccion, useDatos, usePerfil, Vacio } from '../ui';

interface Hallazgo { minuto: string; segundos: number; etiqueta?: string; que_paso: string; costo?: string; que_decir?: string; regla?: string }
interface Auditoria {
  id: string; llamada_id: string; closer_id: string | null; closer_nombre: string | null; puntaje: number | null;
  resumen: string | null; feedback: string | null; hallazgos: Hallazgo[]; n_hallazgos: number; analizado_el: string;
  visto_el: string | null; inicio: string; resultado: Resultado | null; grabacion_url: string; contacto_id: string; contacto_nombre: string;
}

/** El link de Fathom abierto justo en ese segundo. */
export function enMinuto(url: string, segundos: number) {
  try {
    const u = new URL(url);
    u.searchParams.set('timestamp', String(segundos));
    return u.toString();
  } catch {
    return url;
  }
}
/** Las etiquetas del agente vienen como «precio-antes-de-valor»: en pantalla se leen como palabras. */
const legible = (e: string) => e.replace(/-/g, ' ');
const tonoPuntaje = (p: number) => (p >= 80 ? 'verde' : p >= 60 ? 'ambar' : 'rojo');

export default function Auditor() {
  const perfil = usePerfil();
  const admin = esAdmin(perfil);
  const [closer, setCloser] = useState('');
  const datos = useDatos(() => leer<Auditoria>(sb.from('v_auditorias').select('*').order('inicio', { ascending: false }).limit(200)), []);
  const pendientes = useDatos(() => (admin ? rpc<number | null>('fn_auditorias_pendientes') : Promise.resolve(null)), [admin]);
  const accion = useAccion();
  const todas = datos.datos ?? [];
  const closers = useMemo(() => [...new Map(todas.filter((a) => a.closer_id).map((a) => [a.closer_id!, a.closer_nombre ?? 'Sin nombre'])).entries()], [todas]);
  const lista = closer ? todas.filter((a) => a.closer_id === closer) : todas;
  const conPuntaje = lista.filter((a) => a.puntaje !== null);
  const promedio = conPuntaje.length ? conPuntaje.reduce((t, a) => t + Number(a.puntaje), 0) / conPuntaje.length : null;
  const sinVer = lista.filter((a) => !a.visto_el).length;
  const repetidos = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of lista) for (const h of new Set(a.hallazgos.map((x) => x.etiqueta).filter(Boolean) as string[])) m.set(h, (m.get(h) ?? 0) + 1);
    return [...m.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [lista]);

  return (
    <>
      <Encabezado titulo="Auditor de llamadas"
        sub="Qué mejorar en cada llamada grabada. Toca el minuto y la grabación se abre justo ahí." />
      <Fallo error={datos.error} recargar={datos.recargar} />
      {!datos.datos ? <Cargando /> : (
        <>
          <div className="kpis kpis-chicos">
            <Kpi titulo="Llamadas auditadas" valor={lista.length} detalle={sinVer ? `${sinVer} sin ver` : 'todas vistas'} tono={sinVer ? 'ambar' : undefined} />
            <Kpi titulo="Puntaje del guion" valor={promedio === null ? 'SIN DATO' : `${Math.round(promedio)} / 100`}
              detalle={promedio === null ? 'falta el guion en el agente' : 'promedio'} tono={promedio === null ? undefined : tonoPuntaje(promedio)} />
            {admin && pendientes.datos !== null && pendientes.datos !== undefined ? (
              <Kpi titulo="Esperando al agente" valor={pendientes.datos} detalle="llamadas con grabación sin auditar" tono={pendientes.datos ? 'azul' : undefined} />
            ) : null}
          </div>
          {admin && closers.length > 1 ? (
            <div className="rejilla">
              <Selector etiqueta="Closer" value={closer} onChange={(e) => setCloser(e.target.value)} vacio="Todos" opciones={closers} ancho="medio" />
            </div>
          ) : null}
          {repetidos.length ? (
            <Seccion titulo="Lo que más se repite">
              <div className="acciones">{repetidos.map(([e, n]) => <Etiqueta key={e} tono="ambar">{legible(e)}, {n} llamadas</Etiqueta>)}</div>
            </Seccion>
          ) : null}
          <Seccion titulo="Llamadas">
            {!lista.length ? (
              <Vacio>
                {admin ? 'Todavía no hay llamadas auditadas. El link de Fathom entra solo si está conectado, o el closer lo pega al cargar el resultado; después las revisa el agente auditor.'
                  : 'Todavía no hay feedback de tus llamadas. Pega el link de Fathom al cargar el resultado de cada una.'}
              </Vacio>
            ) : (
              <div className="lista-hoy">
                {lista.map((a) => (
                  <div key={a.id} className="bloque auditoria">
                    <h3>
                      <a href={`#/contacto/${a.contacto_id}`}>{a.contacto_nombre}</a>{' '}
                      {a.puntaje !== null ? <Etiqueta tono={tonoPuntaje(Number(a.puntaje))}>{Math.round(Number(a.puntaje))} / 100</Etiqueta> : null}{' '}
                      {a.resultado ? <Etiqueta>{RESULTADOS[a.resultado] ?? a.resultado}</Etiqueta> : null}{' '}
                      {!a.visto_el ? <Etiqueta tono="azul">Nuevo</Etiqueta> : null}
                    </h3>
                    <p className="ayuda">
                      Llamada del {fecha(a.inicio)}{a.closer_nombre ? <> con {a.closer_nombre}</> : null}, revisada el {fecha(a.analizado_el, true)}.{' '}
                      <a href={a.grabacion_url} target="_blank" rel="noreferrer" className="enlace-fathom">▶ Grabación completa</a>
                    </p>
                    {a.resumen ? <p>{a.resumen}</p> : null}
                    {a.hallazgos.length ? (
                      <ol className="hallazgos">
                        {a.hallazgos.map((h, i) => (
                          <li key={i}>
                            <a className="minuto" href={enMinuto(a.grabacion_url, h.segundos)} target="_blank" rel="noreferrer" title="Abrir la grabación en este minuto">▶ {h.minuto}</a>
                            <div>
                              <strong>{h.que_paso}</strong>
                              {h.costo ? <span className="ayuda">. {h.costo}</span> : null}
                              {h.que_decir ? <blockquote className="mensaje-base">Próxima vez: {h.que_decir}</blockquote> : null}
                              {h.etiqueta || h.regla ? <p className="ayuda">{[h.etiqueta && legible(h.etiqueta), h.regla && `regla ${h.regla}`].filter(Boolean).join(', ')}</p> : null}
                            </div>
                          </li>
                        ))}
                      </ol>
                    ) : <p className="ayuda">Sin puntos para corregir en esta llamada. ✓</p>}
                    <div className="botonera">
                      {a.feedback ? <Copiar texto={a.feedback} etiqueta="Copiar feedback para el closer" /> : null}
                      {!a.visto_el && (admin || a.closer_id === perfil.id) ? (
                        <Boton ocupado={accion.ocupado} onClick={() => accion.correr(async () => {
                          await rpc('fn_auditoria_vista', { p_id: a.id });
                          datos.recargar();
                        }, 'Marcada como vista')}>Ya lo vi</Boton>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Seccion>
        </>
      )}
    </>
  );
}
