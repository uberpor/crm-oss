import { noCalificaron } from '../embudo';
import { useState, type ReactNode } from 'react';
import {
  CLAVE_PUBLICA, csv, deInputLocal, diaLocal, dinero, esAdmin, fecha, fechaHora, finMes, hoyLocal, inicioMes, nombreMes, num, pct, puedeOperar, rpc, sb, sumarDias, sumarMeses,
  URL_SUPABASE, vePlata,
} from '../lib';
import { Boton, Campo, Cargando, Celda, Encabezado, Entrada, Etiqueta, Fallo, Kpi, Modal, Pestanas, Seccion, useAccion, useDatos, usePerfil, Vacio } from '../ui';
import { PasoEmbudo } from './Panel';
import {
  avisosMetricas, diasDesde, FUENTES, leerCsv, PLANTILLA_CSV, resumir, semanaDe, TIPOS, type Comparacion, type AvisoMetricas, type Contenido, type EstadoMetricas, type LecturaCsv, type Marketing as Datos, type Trajo,
} from '../marketing';

type Modo = 'semana' | 'mes' | 'fechas';
const veces = (n: number) => `${num(n)}×`;
const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;
const nombre = (c: Contenido) => c.titulo ?? `${TIPOS[c.tipo]} ${c.codigo}`;

function Multiplo({ c }: { c: Contenido }) {
  if (c.multiplo === null) {
    return <small className="tenue">{c.vistas === null ? 'sin métricas' : `sin comparar (${num(c.comparadas ?? 0)} de 5)`}</small>;
  }
  const contra = `Mediana de ${c.comparadas} piezas del mismo tipo${c.base === 'misma_edad' ? ` a los ${c.edad} días` : ', con sus vistas totales'}: ${num(c.mediana)}`;
  return <Etiqueta tono={c.multiplo >= 1.5 ? 'verde' : c.multiplo < 0.7 ? 'rojo' : 'gris'} titulo={contra}>{veces(c.multiplo)} la mediana</Etiqueta>;
}

function Lista({ titulo, vacio, filas, detalle }: { titulo: string; vacio: string; filas: Contenido[]; detalle: (c: Contenido) => ReactNode }) {
  return (
    <div className="bloque">
      <h3>{titulo}</h3>
      {filas.slice(0, 4).map((c) => (
        <div className="item" key={c.id}>
          <span><a href={c.permalink} target="_blank" rel="noreferrer"><strong>{nombre(c)}</strong></a><small>{TIPOS[c.tipo]}, {fecha(c.publicado)}</small></span>
          <div>{detalle(c)}</div>
        </div>
      ))}
      {!filas.length ? <p className="ayuda">{vacio}</p> : filas.length > 4 ? <p className="ayuda">Y {num(filas.length - 4)} más en la tabla de abajo.</p> : null}
    </div>
  );
}

function Resumen({ m }: { m: Datos }) {
  const r = resumir(m);
  const nuevas = m.contenidos.filter((c) => c.en_rango).length;
  return (
    <Seccion titulo="Para decidir los próximos reels">
      <div className="decidir">
        <Lista titulo="Lo que más rindió en vistas" filas={r.rindieron} detalle={(c) => <Multiplo c={c} />}
          vacio={nuevas ? 'Ninguna publicación del período pasó 1,5 veces la mediana de la cuenta.' : 'No hay publicaciones cargadas de este período.'} />
        <Lista titulo="Lo que trajo agendas y ventas" filas={r.trajeron}
          detalle={(c) => <>{plural(c.periodo!.agendaron, 'agenda', 'agendas')}, {plural(c.periodo!.ventas, 'venta', 'ventas')}{c.en_rango ? '' : <> <Etiqueta tono="azul">de antes</Etiqueta></>}</>}
          vacio={m.fuentes.manychat_desde ? 'Ninguna agenda del período tiene el rastro de un reel.' : 'SIN DATO: todavía no llegan avisos de ManyChat.'} />
        <Lista titulo="Más vistas que la mediana, ninguna agenda" filas={r.sinAgendas}
          detalle={(c) => <>{c.total!.conversaron === null ? <Multiplo c={c} /> : plural(c.total!.conversaron, 'conversó', 'conversaron')}</>}
          vacio="Nada en esta situación." />
        <div className="bloque">
          <h3>Lo que no se puede saber</h3>
          <ul className="pasos">
            {r.sinRastro.length ? <li>{plural(r.sinRastro.length, 'publicación no tiene', 'publicaciones no tienen')} rastro en ManyChat ni en los links: no se sabe si trajeron a alguien.</li> : null}
            {r.sinComparar.length ? <li>{plural(r.sinComparar.length, 'publicación no se pudo', 'publicaciones no se pudieron')} comparar: hacen falta 5 parecidas con métricas a la misma edad.</li> : null}
            {m.fuentes.reels_sin_cargar ? <li>ManyChat nombró {plural(m.fuentes.reels_sin_cargar, 'reel que no está cargado', 'reels que no están cargados')}: faltan sus métricas.</li> : null}
            {r.temprano.length ? <li>{plural(r.temprano.length, 'publicación tiene', 'publicaciones tienen')} menos de 3 días: es temprano para juzgar si trae agendas.</li> : null}
            {!r.temprano.length && !r.sinRastro.length && !r.sinComparar.length && !m.fuentes.reels_sin_cargar ? <li>Todo lo del período tiene rastro y comparación.</li> : null}
          </ul>
        </div>
      </div>
    </Seccion>
  );
}

function Recorrido({ m }: { m: Datos }) {
  const e = m.embudo;
  // De dónde sale cada número. Sin porcentajes entre pasos: son fuentes distintas y no siempre las mismas personas.
  const grupos: [string, [string, number | null, string?][]][] = [
    ['ManyChat', [['Comentaron', e.comentaron, 'personas distintas'], ['Recibieron el recurso', e.recibieron, 'personas distintas'], ['Conversaron', e.conversaron, 'escribieron o respondieron']]],
    ['Cierre del setter', [
      ['Conversaciones nuevas', e.eod.conversaciones, `${num(e.eod.dias_conversaciones)} de ${plural(e.eod.dias, 'día cargado', 'días cargados')}`],
      ['Calendarios enviados', e.eod.calendarios, plural(e.eod.dias, 'día cargado', 'días cargados')],
    ]],
    ['CRM', [
      ['Agendas', e.agendas, [`${num(e.agendas_con_reel)} con el rastro de un reel`, noCalificaron(e.agendas_no_califican)].filter(Boolean).join(', ')],
      ['Asistieron', e.asistencias, e.sin_resultado ? `${plural(e.sin_resultado, 'llamada pasada', 'llamadas pasadas')} sin resultado` : undefined],
      ['Ventas', e.ventas, `${num(e.ventas_con_reel)} con el rastro de un reel`],
    ]],
  ];
  const fila = (t: string, c: Comparacion, otra: string) => {
    const dif = c.eod === null || c.otra === null ? null : Number(c.eod) - Number(c.otra);
    return (
      <tr>
        <Celda lugar="titulo">{t}</Celda>
        <td className="num" data-t="Automático"><span>{c.dias ? num(c.otra) : '—'} <small className="tenue">{otra}</small></span></td>
        <td className="num" data-t="Setter"><span>{c.dias ? num(c.eod) : '—'} <small className="tenue">EOD</small></span></td>
        <td className="num" data-t="Diferencia">{!c.dias || dif === null ? '—' : dif === 0 ? 'Coinciden' : <Etiqueta tono="ambar">{dif > 0 ? `EOD ${num(dif)} más` : `EOD ${num(-dif)} menos`}</Etiqueta>}</td>
        <td className="num" data-t="Días comparados">{num(c.dias)}</td>
      </tr>
    );
  };
  return (
    <Seccion titulo="El recorrido completo">
      <div className="recorrido">
        {grupos.map(([fuente, pasos]) => (
          <div className="parte" role="group" aria-label={fuente} key={fuente}>
            <h3>{fuente}</h3>
            {pasos.map(([titulo, valor, extra]) => <PasoEmbudo key={titulo} p={{ parte: 'agendar', titulo, valor, tasa: null, de: '', extra }} />)}
          </div>
        ))}
      </div>
      <p className="ayuda">Cada número es lo que <b>pasó</b> en el período: quien agendó esta semana pudo comentar la anterior.</p>
      <h3>El mismo dato según dos fuentes</h3>
      <div className="tabla-envoltura">
        <table className="tabla fichas" role="table">
          <thead><tr><th>Dato</th><th className="num">Automático</th><th className="num">Setter</th><th className="num">Diferencia</th><th className="num">Días comparados</th></tr></thead>
          <tbody>
            {fila('Conversaciones nuevas', e.comparacion.conversaciones, 'ManyChat')}
            {fila('Agendas', e.comparacion.agendas, 'CRM')}
          </tbody>
        </table>
      </div>
      <p className="ayuda">Solo se comparan los días que tienen las dos fuentes, y nunca se suman.{e.comparacion.conversaciones.dias ? '' : ' En conversaciones no hay ningún día con el dato de ManyChat y el del setter.'}</p>
    </Seccion>
  );
}

const dato = (t: Trajo | null, k: keyof Trajo) => (t ? num(t[k]) : <small className="tenue">SIN DATO</small>);

function Reels({ filas, ve, opera, alEditar, periodo }: { filas: Contenido[]; ve: boolean; opera: boolean; alEditar: (c: Contenido) => void; periodo?: boolean }) {
  return (
    <div className="tabla-envoltura">
      <table className="tabla fichas pares" role="table">
        <thead><tr>
          <th>Publicación</th><th className="num">Vistas</th><th className="num">{periodo ? 'Personas' : 'Comentaron'}</th><th className="num">Conversaron</th><th className="num">Agendaron</th>
          <th className="num">Asistieron</th><th className="num">Ventas</th>{ve ? <th className="num">Cobrado</th> : null}<th className="num">Retención</th><th className="num">Guard. / comp.</th>
        </tr></thead>
        <tbody>
          {filas.map((c) => {
            const t = periodo ? c.periodo : c.total;
            return (
              <tr key={c.id}>
                <td className="celda-reel ficha-titulo">
                  <a href={c.permalink} target="_blank" rel="noreferrer"><strong>{nombre(c)}</strong></a><br />
                  <small className="tenue">{TIPOS[c.tipo]}, {fecha(c.publicado)}</small>{' '}
                  {c.palabra_clave ? <Etiqueta tono="violeta">{c.palabra_clave}</Etiqueta> : null}{' '}
                  {opera ? <button type="button" className="enlace" onClick={() => alEditar(c)} aria-label={`Palabra clave de ${nombre(c)}`}>{c.palabra_clave ? '✎' : '+ palabra'}</button> : null}
                </td>
                <td className="num entera" data-t="Vistas" title={c.medido_el ? `${FUENTES[c.fuente!]}, ${fechaHora(c.medido_el)}` : undefined}>
                  <div><strong>{num(c.vistas)}</strong><br /><Multiplo c={c} />
                    {periodo ? <><br /><small className="tenue">{c.vistas_periodo === null ? 'período: SIN DATO' : `+${num(c.vistas_periodo)} en el período`}</small></> : null}</div>
                </td>
                <td className="num" data-t={periodo ? 'Personas' : 'Comentaron'}>{periodo ? num(c.periodo?.personas) : dato(t, 'comentaron')}</td>
                <td className="num" data-t="Conversaron">{dato(t, 'conversaron')}</td>
                <td className="num" data-t="Agendaron">{dato(t, 'agendaron')}</td>
                <td className="num" data-t="Asistieron">{dato(t, 'asistieron')}</td>
                <td className="num" data-t="Ventas">{dato(t, 'ventas')}</td>
                {ve ? <td className="num" data-t="Cobrado">{t ? dinero(t.cobrado, true) : <small className="tenue">SIN DATO</small>}</td> : null}
                <td className="num" data-t="Retención"><div>{c.segundos_promedio === null ? 'SIN DATO' : `${num(c.segundos_promedio)} s`}{c.tasa_salto === null ? null : <><br /><small className="tenue" title="Se fue en los primeros 3 segundos">{pct(c.tasa_salto)} saltó</small></>}</div></td>
                <td className="num entera" data-t="Guardados / compartidos">{[c.guardados, c.compartidos].map((n) => (n === null ? '—' : num(n))).join(' / ')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EditarPalabra({ c, onCerrar, alGuardar }: { c: Contenido; onCerrar: () => void; alGuardar: () => void }) {
  const [palabra, setPalabra] = useState(c.palabra_clave ?? '');
  const { ocupado, correr } = useAccion();
  const guardar = async () => {
    if (await correr(() => rpc('fn_palabra_contenido', { p_contenido_id: c.id, p_palabra: palabra }), 'Palabra guardada.')) { onCerrar(); alGuardar(); }
  };
  return (
    <Modal titulo="Palabra clave" abierto onCerrar={onCerrar} pie={<><Boton onClick={onCerrar}>Volver</Boton><Boton variante="primario" ocupado={ocupado} onClick={guardar}>Guardar</Boton></>}>
      <p className="texto-modal">{nombre(c)}</p>
      <div className="rejilla"><Entrada etiqueta="Qué palabra pide comentar" value={palabra} maxLength={60} onChange={(e) => setPalabra(e.target.value)}
        ayuda="Es para reconocerlo. No cambia de dónde salen las agendas ni las ventas: eso depende del reel que avisa ManyChat." /></div>
    </Modal>
  );
}

function ImportarCsv({ onCerrar, alImportar }: { onCerrar: () => void; alImportar: () => void }) {
  const [lectura, setLectura] = useState<LecturaCsv | null>(null);
  const [error, setError] = useState('');
  const [dia, setDia] = useState(hoyLocal());
  const { ocupado, correr } = useAccion();
  const abrir = async (f?: File) => {
    setLectura(null); setError('');
    if (!f) return;
    try {
      if (f.size > 2_000_000) throw new Error('El archivo pesa más de 2 MB.');
      setLectura(leerCsv(await f.text()));
    } catch (e) { setError((e as Error).message); }
  };
  const importar = async () => {
    const datos = { medido_el: dia === hoyLocal() ? null : deInputLocal(`${dia}T12:00`), [lectura!.clase]: lectura!.filas };
    if (await correr(() => rpc('fn_importar_contenido', { p_datos: datos }), 'Métricas importadas.')) { onCerrar(); alImportar(); }
  };
  const l = lectura;
  return (
    <Modal titulo="Cargar métricas (CSV)" abierto onCerrar={onCerrar} ancho="grande"
      pie={<><Boton onClick={onCerrar}>Volver</Boton><Boton variante="primario" ocupado={ocupado} disabled={!l || !!l.errores.length || !dia} onClick={importar}>{l ? `Importar ${num(l.filas.length)} filas` : 'Importar'}</Boton></>}>
      <p className="texto-modal">Una fila por publicación, con su link. Deja vacío lo que no tengas: queda como SIN DATO. Cargar el mismo archivo dos veces no duplica nada.</p>
      <div className="rejilla">
        <Campo etiqueta="Archivo CSV" ancho="medio">{(id) => <input id={id} type="file" accept=".csv,text/csv" onChange={(e) => abrir(e.target.files?.[0])} />}</Campo>
        <Entrada etiqueta="Métricas tomadas el" type="date" ancho="medio" value={dia} max={hoyLocal()} onChange={(e) => setDia(e.target.value)} />
        <Boton variante="fantasma" onClick={() => csv('metricas-plantilla.csv', [Object.fromEntries(PLANTILLA_CSV.map((c) => [c, '']))])}>Descargar plantilla vacía</Boton>
      </div>
      {error ? <p className="fallo" role="alert">{error}</p> : null}
      {l?.errores.length ? <div className="fallo" role="alert"><div>{l.errores.slice(0, 6).map((e) => <div key={e}>{e}</div>)}{l.errores.length > 6 ? `Y ${l.errores.length - 6} más.` : null}</div></div> : null}
      {l?.aviso ? <p className="aviso-fijo">{l.aviso}</p> : null}
      {l?.ignoradas.length ? <p className="ayuda">Columnas que no se usan: {l.ignoradas.join(', ')}.</p> : null}
      {l && !l.errores.length ? (
        <div className="tabla-envoltura">
          <table className="tabla">
            <thead><tr><th>{l.clase === 'piezas' ? 'Publicación' : 'Día'}</th><th>{l.clase === 'piezas' ? 'Publicado' : 'Seguidores'}</th><th className="num">Vistas</th><th className="num">Alcance</th></tr></thead>
            <tbody>{l.filas.slice(0, 5).map((f, i) => (
              <tr key={i}>
                <td className="celda-reel">{l.clase === 'piezas' ? f.titulo ?? f.permalink : fecha(f.fecha as string, true)}</td>
                <td>{l.clase === 'piezas' ? fecha(f.publicado_el as string, true) : num(f.seguidores)}</td>
                <td className="num">{num(f.vistas)}</td><td className="num">{num(f.alcance)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      ) : null}
    </Modal>
  );
}

function textoAviso(a: AvisoMetricas): string {
  if (a.tipo === 'sin_respuesta') return `La actualización automática no respondió (${fechaHora(a.desde)}). Prueba con «Actualizar Instagram».`;
  if (a.tipo === 'diaria_atrasada') return `La actualización automática no está corriendo${a.desde ? ` desde el ${fechaHora(a.desde)}` : ''}. Mientras tanto, usa «Actualizar Instagram».`;
  const porque = a.detalle ? ` Motivo: ${a.detalle}` : '';
  if (a.tipo === 'permiso_vencido') return `El permiso de Instagram ${a.seguro ? 'venció' : 'pudo vencer'} el ${fecha(diaLocal(a.limite))}. Hay que crear otro en Meta y conectarlo de nuevo.${porque}`;
  return `El permiso de Instagram no se pudo renovar y vence ${a.seguro ? 'el' : 'a más tardar el'} ${fecha(diaLocal(a.limite))}. Si no se renueva antes, hay que crear otro en Meta.${porque}`;
}

function Fuentes({ m, estado }: { m: Datos; estado?: EstadoMetricas }) {
  const f = m.fuentes;
  const medido = f.contenido?.medido_el ?? null;
  const viejo = medido !== null && diasDesde(medido) >= 3;
  return (
    <>
      {estado?.fallo ? <p className="fallo" role="alert">La última actualización de {FUENTES[estado.fallo.fuente]} falló ({fechaHora(estado.fallo.hecha_el)}): {estado.fallo.detalle} Ves los datos anteriores.</p> : null}
      {estado ? avisosMetricas(estado).map((a) => <p key={a.tipo} className={a.grave ? 'fallo' : 'aviso-fijo'} role={a.grave ? 'alert' : undefined}>{textoAviso(a)}</p>) : null}
      {viejo ? <p className="aviso-fijo">Las métricas de Instagram son de hace {num(diasDesde(medido!))} días. Actualízalas antes de decidir.</p> : null}
      <p className="ayuda fuentes">
        <span><b>Instagram:</b> {f.contenido ? `${FUENTES[f.contenido.fuente]}, medido ${fechaHora(medido)}` : 'SIN DATO'}{estado?.diaria ? '. Se actualiza solo cada día' : ''}</span>
        <span><b>ManyChat:</b> {f.manychat_ultimo ? `último aviso ${fechaHora(f.manychat_ultimo)}` : 'SIN DATO'}</span>
        <span><b>EOD del setter:</b> {f.eod_ultimo ? `último ${fecha(f.eod_ultimo)}` : 'SIN DATO'}</span>
        <span><b>Agendas, ventas y cobros:</b> del CRM, al momento</span>
      </p>
    </>
  );
}

export default function Marketing() {
  const perfil = usePerfil();
  const ve = vePlata(perfil);
  const hoy = hoyLocal();
  const [modo, setModo] = useState<Modo>('semana');
  const [ancla, setAncla] = useState(hoy);
  const [libre, setLibre] = useState<[string, string]>([sumarDias(hoy, -29), hoy]);
  const [desde, hasta] = modo === 'semana' ? semanaDe(ancla) : modo === 'mes' ? [inicioMes(ancla), finMes(ancla)] : libre;
  const valido = !!desde && !!hasta && desde <= hasta;
  const datos = useDatos(async () => (valido ? rpc<Datos>('fn_marketing', { p_desde: desde, p_hasta: hasta }) : undefined), [desde, hasta]);
  const estado = useDatos(() => rpc<EstadoMetricas>('fn_metricas_estado'), []);
  const [importando, setImportando] = useState(false);
  const [editando, setEditando] = useState<Contenido | null>(null);
  const { ocupado, correr } = useAccion();
  const mover = (n: number) => setAncla(modo === 'semana' ? sumarDias(desde, 7 * n) : sumarMeses(desde, n));
  const actualizar = async () => {
    await correr(async () => {
      const token = (await sb.auth.getSession()).data.session?.access_token;
      const r = await fetch(`${URL_SUPABASE}/functions/v1/metricas`, { method: 'POST', headers: { apikey: CLAVE_PUBLICA, authorization: `Bearer ${token}` } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? 'No se pudieron actualizar las métricas.');
    }, 'Métricas actualizadas.');
    datos.recargar();
    estado.recargar();
  };
  // Al cambiar de fechas, los números del período anterior no se muestran con el título del nuevo
  const m = valido && datos.datos?.desde === desde && datos.datos.hasta === hasta ? datos.datos : undefined;
  const e = m?.embudo;
  const nuevas = m?.contenidos.filter((c) => c.en_rango) ?? [];
  const antes = m?.contenidos.filter((c) => !c.en_rango) ?? [];
  const tabla = { ve, opera: puedeOperar(perfil), alEditar: setEditando };
  return (
    <>
      <Encabezado titulo="Marketing" sub="Del contenido al cobro">
        {esAdmin(perfil) ? <><Boton onClick={() => setImportando(true)}>Cargar CSV</Boton><Boton variante="primario" ocupado={ocupado} onClick={actualizar}>Actualizar Instagram</Boton></> : null}
      </Encabezado>
      <div className="barra-filtros">
        <Pestanas<Modo> valor={modo} opciones={[['semana', 'Semana'], ['mes', 'Mes'], ['fechas', 'Fechas']]} onCambio={(v) => { setModo(v); setAncla(hoy); }} />
        {modo === 'fechas' ? (
          <div className="rango-fechas">
            <input type="date" aria-label="Desde" value={libre[0]} max={hoy} onChange={(x) => setLibre([x.target.value, libre[1]])} />
            <input type="date" aria-label="Hasta" value={libre[1]} max={hoy} onChange={(x) => setLibre([libre[0], x.target.value])} />
          </div>
        ) : (
          <div className="selector-mes" aria-label={modo === 'semana' ? 'Semana' : 'Mes'}>
            <button type="button" onClick={() => mover(-1)} aria-label="Anterior">‹</button>
            <span>{modo === 'semana' ? `${fecha(desde).slice(0, 5)} al ${fecha(hasta)}` : nombreMes(desde)}</span>
            <button type="button" onClick={() => mover(1)} disabled={hasta >= hoy} aria-label="Siguiente">›</button>
          </div>
        )}
      </div>
      {!valido ? <Vacio>Elige una fecha inicial anterior a la final.</Vacio> : null}
      <Fallo error={datos.error} recargar={datos.recargar} />
      {!m && datos.cargando ? <Cargando /> : null}
      {m && e ? (
        <>
          <Fuentes m={m} estado={estado.datos} />
          <Fallo error={estado.error} recargar={estado.recargar} />
          <div className="kpis">
            <Kpi titulo="Vistas de la cuenta" valor={num(e.cuenta.vistas)} detalle={e.cuenta.vistas === null ? 'Instagram' : `${num(e.cuenta.dias_vistas)} de ${num(e.cuenta.dias)} días medidos`} />
            <Kpi titulo="Seguidores nuevos" valor={num(e.cuenta.seguidores_nuevos)} detalle={`Total: ${num(e.cuenta.seguidores)}`} />
            {e.conversaron === null && e.eod.conversaciones !== null
              ? <Kpi titulo="Conversaciones nuevas" valor={num(e.eod.conversaciones)} detalle="EOD del setter" />
              : <Kpi titulo="Conversaron" valor={num(e.conversaron)} detalle="ManyChat" />}
            <Kpi titulo="Agendas" valor={num(e.agendas)} detalle={[`${num(e.agendas_con_reel)} con reel conocido`, noCalificaron(e.agendas_no_califican)].filter(Boolean).join(', ')} />
            <Kpi titulo="Ventas" valor={num(e.ventas)} detalle={`${num(e.ventas_con_reel)} con reel conocido`} />
            {ve ? <Kpi titulo="Cobrado neto" valor={dinero(e.cobrado, true)} detalle="Cobros menos reembolsos" tono="verde" /> : null}
          </div>
          <Resumen m={m} />
          <Recorrido m={m} />
          <Seccion titulo="Publicaciones del período">
            {nuevas.length ? <Reels filas={nuevas} {...tabla} /> : <Vacio>No hay publicaciones cargadas de estas fechas.</Vacio>}
            <p className="ayuda">Lo que trajo cada una desde que se publicó hasta hoy. Una persona cuenta para el primer reel que la trajo, y solo si fue antes de agendar.</p>
          </Seccion>
          {antes.length ? (
            <Seccion titulo="Publicaciones anteriores que siguieron trayendo gente">
              <Reels filas={antes} {...tabla} periodo />
              <p className="ayuda">Personas que llegaron por ellas en estas fechas, y lo que hicieron después.</p>
            </Seccion>
          ) : null}
          <Seccion titulo="Por palabra clave">
            {m.palabras.length ? (
              <div className="tabla-envoltura">
                <table className="tabla fichas pares" role="table">
                  <thead><tr><th>Palabra</th><th className="num">La usaron</th><th className="num">Sin reel conocido</th><th className="num">Primera vez</th><th className="num">Conversaron</th><th className="num">Agendaron</th><th className="num">Asistieron</th><th className="num">Ventas</th>{ve ? <th className="num">Cobrado</th> : null}</tr></thead>
                  <tbody>{m.palabras.map((p) => (
                    <tr key={p.palabra}>
                      <td className="ficha-titulo"><Etiqueta tono="violeta">{p.palabra}</Etiqueta> <small className="tenue">{p.reels ? `en ${plural(p.reels, 'publicación', 'publicaciones')}` : ''}</small></td>
                      <td className="num" data-t="La usaron">{num(p.usaron)}</td><td className="num" data-t="Sin reel conocido">{num(p.sin_reel)}</td><td className="num" data-t="Primera vez">{num(p.primeras)}</td><td className="num" data-t="Conversaron">{num(p.conversaron)}</td>
                      <td className="num" data-t="Agendaron">{num(p.agendaron)}</td><td className="num" data-t="Asistieron">{num(p.asistieron)}</td><td className="num" data-t="Ventas">{num(p.ventas)}</td>
                      {ve ? <td className="num" data-t="Cobrado">{dinero(p.cobrado, true)}</td> : null}
                    </tr>))}</tbody>
                </table>
              </div>
            ) : <Vacio>{m.fuentes.manychat_desde ? 'Nadie usó una palabra clave en estas fechas.' : 'SIN DATO: todavía no llegan avisos de ManyChat.'}</Vacio>}
            <p className="ayuda">«Primera vez» son las personas que llegaron con esa palabra antes que con otra; lo que sigue es de ellas. Se lee aparte de la tabla de publicaciones: es la misma gente vista de otra forma, no se suma.</p>
          </Seccion>
        </>
      ) : null}
      {importando ? <ImportarCsv onCerrar={() => setImportando(false)} alImportar={datos.recargar} /> : null}
      {editando ? <EditarPalabra c={editando} onCerrar={() => setEditando(null)} alGuardar={datos.recargar} /> : null}
    </>
  );
}
