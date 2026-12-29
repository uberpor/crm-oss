// Piezas de interfaz compartidas, ruteo por # y avisos.
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore,
  type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { MARCA, leer, mensajeError, nombreMes, sb, sumarMeses, inicioMes, type Perfil, type PerfilActual } from './lib';

// ---------------------------------------------------------------- ruteo
function leerHash() { return window.location.hash.replace(/^#\/?/, ''); }
function suscribir(cb: () => void) { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); }
export function useRuta() {
  const h = useSyncExternalStore(suscribir, leerHash);
  const [camino, consulta = ''] = h.split('?');
  return { partes: camino.split('/').filter(Boolean), params: new URLSearchParams(consulta) };
}
export function ir(ruta: string) { window.location.hash = ruta.startsWith('#') ? ruta : `#/${ruta.replace(/^\//, '')}`; }

// ---------------------------------------------------------------- avisos
type Aviso = { id: number; texto: string; tipo: 'ok' | 'error' };
const CtxAvisos = createContext<(texto: string, tipo?: 'ok' | 'error') => void>(() => {});
export function useAvisar() { return useContext(CtxAvisos); }
export function ProveedorAvisos({ children }: { children: ReactNode }) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const avisar = useCallback((texto: string, tipo: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setAvisos((a) => [...a, { id, texto, tipo }]);
    setTimeout(() => setAvisos((a) => a.filter((x) => x.id !== id)), tipo === 'error' ? 9000 : 4000);
  }, []);
  return (
    <CtxAvisos.Provider value={avisar}>
      {children}
      <div className="avisos" role="status" aria-live="polite">
        {avisos.map((a) => (
          <div key={a.id} className={`aviso aviso-${a.tipo}`} onClick={() => setAvisos((x) => x.filter((y) => y.id !== a.id))}>{a.texto}</div>
        ))}
      </div>
    </CtxAvisos.Provider>
  );
}

// ---------------------------------------------------------------- perfil actual y equipo
export const CtxPerfil = createContext<PerfilActual | null>(null);
export function usePerfil() { return useContext(CtxPerfil)!; }
export function useEquipo() {
  return useDatos(() => leer<Perfil>(sb.from('perfiles').select('*').order('nombre')), []);
}

/** La hora actual, que se actualiza sola: para «En 40 min» y para saber qué llamada toca. */
export function useAhora(cadaSegundos = 30) {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), cadaSegundos * 1000);
    return () => clearInterval(t);
  }, [cadaSegundos]);
  return ahora;
}

// ---------------------------------------------------------------- datos
export function useDatos<T>(cargar: () => Promise<T>, deps: unknown[]) {
  const [estado, setEstado] = useState<{ datos?: T; error?: string; cargando: boolean }>({ cargando: true });
  const [vuelta, setVuelta] = useState(0);
  useEffect(() => {
    let vivo = true;
    setEstado((e) => ({ ...e, cargando: true }));
    cargar().then(
      (datos) => vivo && setEstado({ datos, cargando: false }),
      (e) => vivo && setEstado({ error: mensajeError(e), cargando: false }),
    );
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, vuelta]);
  return { ...estado, recargar: () => setVuelta((v) => v + 1) };
}

/** Ejecuta una acción con estado "ocupado" y avisa del resultado. */
export function useAccion() {
  const avisar = useAvisar();
  const [ocupado, setOcupado] = useState(false);
  const correr = useCallback(async (fn: () => Promise<unknown>, ok?: string) => {
    setOcupado(true);
    try {
      await fn();
      if (ok) avisar(ok);
      return true;
    } catch (e) {
      avisar(mensajeError(e), 'error');
      return false;
    } finally {
      setOcupado(false);
    }
  }, [avisar]);
  return { ocupado, correr };
}

// ---------------------------------------------------------------- componentes
/** «aviso» es para lo atrasado (por ejemplo, un resultado sin cargar). */
type Variante = 'primario' | 'secundario' | 'peligro' | 'fantasma' | 'aviso';
export function Boton({ variante = 'secundario', ocupado, children, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante; ocupado?: boolean }) {
  return (
    <button type="button" {...p} className={`boton boton-${variante} ${className}`} disabled={p.disabled || ocupado} aria-busy={ocupado || undefined}>
      {ocupado ? <span className="girando" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function Campo({ etiqueta, ayuda, children, ancho }: { etiqueta: string; ayuda?: ReactNode; children: (id: string) => ReactNode; ancho?: 'completo' | 'medio' | 'tercio' }) {
  const id = useId();
  return (
    <div className={`campo ${ancho ? `campo-${ancho}` : ''}`}>
      <label htmlFor={id}>{etiqueta}</label>
      {children(id)}
      {ayuda ? <small className="ayuda">{ayuda}</small> : null}
    </div>
  );
}
export function Entrada({ etiqueta, ayuda, ancho, ...p }: InputHTMLAttributes<HTMLInputElement> & { etiqueta: string; ayuda?: ReactNode; ancho?: 'completo' | 'medio' | 'tercio' }) {
  return <Campo etiqueta={etiqueta} ayuda={ayuda} ancho={ancho}>{(id) => <input id={id} {...p} />}</Campo>;
}
export function Area({ etiqueta, ayuda, ancho = 'completo', ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { etiqueta: string; ayuda?: ReactNode; ancho?: 'completo' | 'medio' }) {
  return <Campo etiqueta={etiqueta} ayuda={ayuda} ancho={ancho}>{(id) => <textarea id={id} rows={3} {...p} />}</Campo>;
}
export function Selector({ etiqueta, ayuda, ancho, opciones, vacio, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { etiqueta: string; ayuda?: ReactNode; ancho?: 'completo' | 'medio' | 'tercio'; opciones: [string, string][]; vacio?: string }) {
  return (
    <Campo etiqueta={etiqueta} ayuda={ayuda} ancho={ancho}>
      {(id) => (
        <select id={id} {...p}>
          {vacio !== undefined ? <option value="">{vacio}</option> : null}
          {opciones.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      )}
    </Campo>
  );
}

/** Las ventanas abiertas, de abajo hacia arriba: Escape cierra solo la última. */
const abiertas: symbol[] = [];

/** Se dibuja al final de la página, no donde se la llama: así tapa todo, también la barra de abajo del celular. */
export function Modal({ titulo, abierto, onCerrar, children, pie, ancho }: { titulo: string; abierto: boolean; onCerrar: () => void; children: ReactNode; pie?: ReactNode; ancho?: 'grande' }) {
  const ref = useRef<HTMLDivElement>(null);
  const cerrar = useRef(onCerrar);
  cerrar.current = onCerrar;
  useEffect(() => {
    if (!abierto) return;
    const yo = Symbol(titulo);
    abiertas.push(yo);
    const previo = document.activeElement as HTMLElement | null;
    const tecla = (e: KeyboardEvent) => {
      if (abiertas.at(-1) !== yo) return;
      if (e.key === 'Escape') { e.stopImmediatePropagation(); cerrar.current(); return; }
      // Tab da la vuelta dentro de la ventana, en vez de irse a lo que quedó detrás
      if (e.key !== 'Tab' || !ref.current) return;
      const focos = [...ref.current.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea')].filter((x) => !x.matches(':disabled') && x.getClientRects().length);
      const borde = e.shiftKey ? focos[0] : focos.at(-1);
      if (document.activeElement === borde || !ref.current.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? focos.at(-1) : focos[0])?.focus(); }
    };
    window.addEventListener('keydown', tecla);
    const t = setTimeout(() => {
      if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLElement>('.modal-cuerpo :is(input, select, textarea, button, a), footer button')?.focus();
    }, 30);
    return () => { clearTimeout(t); window.removeEventListener('keydown', tecla); abiertas.splice(abiertas.indexOf(yo), 1); previo?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);
  if (!abierto) return null;
  return createPortal(
    <div className="velo" onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className={`modal ${ancho === 'grande' ? 'modal-grande' : ''}`} role="dialog" aria-modal="true" aria-label={titulo} ref={ref}>
        <header>
          <h2>{titulo}</h2>
          <button type="button" className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button>
        </header>
        <div className="modal-cuerpo">{children}</div>
        {pie ? <footer>{pie}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

/** Ventana que pide un motivo (y opcionalmente confirma) antes de una acción. */
type PropsMotivo = {
  titulo: string; abierto: boolean; onCerrar: () => void; texto?: ReactNode; etiqueta?: string; boton: string; peligro?: boolean;
  alConfirmar: (motivo: string) => Promise<boolean>;
};
export function PedirMotivo(props: PropsMotivo) { return props.abierto ? <FormMotivo {...props} /> : null; }

function FormMotivo({ titulo, abierto, onCerrar, texto, etiqueta = 'Motivo', boton, peligro, alConfirmar }: PropsMotivo) {
  const [motivo, setMotivo] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const enviar = async () => {
    setOcupado(true);
    const ok = await alConfirmar(motivo.trim());
    setOcupado(false);
    if (ok) onCerrar();
  };
  return (
    <Modal titulo={titulo} abierto={abierto} onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Volver</Boton><Boton variante={peligro ? 'peligro' : 'primario'} ocupado={ocupado} disabled={!motivo.trim()} onClick={enviar}>{boton}</Boton></>}>
      {texto ? <div className="texto-modal">{texto}</div> : null}
      <div className="rejilla"><Area etiqueta={etiqueta} value={motivo} onChange={(e) => setMotivo(e.target.value)} /></div>
    </Modal>
  );
}

export function Kpi({ titulo, valor, detalle, tono, grande }: { titulo: string; valor: ReactNode; detalle?: ReactNode; tono?: 'verde' | 'rojo' | 'ambar' | 'azul'; grande?: boolean }) {
  // El número se achica según su largo para que nunca salga cortado (en algunas monedas son muy largos)
  const largo = { '--largo': Math.max(typeof valor === 'string' ? valor.length : 0, 6) } as CSSProperties;
  return (
    <div className={`kpi ${tono ? `kpi-${tono}` : ''} ${grande ? 'kpi-grande' : ''}`}>
      <span className="kpi-titulo">{titulo}</span>
      <strong className="kpi-valor" style={largo}>{valor}</strong>
      {detalle ? <span className="kpi-detalle">{detalle}</span> : null}
    </div>
  );
}

export function Etiqueta({ tono = 'gris', children, titulo }: { tono?: 'gris' | 'verde' | 'rojo' | 'ambar' | 'azul' | 'violeta'; children: ReactNode; titulo?: string }) {
  return <span className={`etiqueta etiqueta-${tono}`} title={titulo}>{children}</span>;
}

export function Vacio({ children }: { children: ReactNode }) { return <div className="vacio">{children}</div>; }
export function Cargando() { return <div className="cargando" role="status"><span className="girando" aria-hidden /> Cargando…</div>; }
/** Mientras cargan los datos de un bloque; si falló, lo dice y no se queda girando. */
export function Espera({ error }: { error?: string }) { return error ? <p className="tenue">No se pudo cargar.</p> : <Cargando />; }
export function Fallo({ error, recargar }: { error?: string; recargar?: () => void }) {
  if (!error) return null;
  return <div className="fallo" role="alert">{error} {recargar ? <Boton variante="fantasma" onClick={recargar}>Reintentar</Boton> : null}</div>;
}

/** `plegable`: en el celular arranca cerrada para acortar la página; en la computadora, abierta. `llana`: sin fondo. */
export function Seccion({ titulo, acciones, children, id, plegable, llana }: { titulo?: ReactNode; acciones?: ReactNode; children: ReactNode; id?: string; plegable?: boolean; llana?: boolean }) {
  const [abierta, setAbierta] = useState(() => !plegable || window.matchMedia('(min-width: 761px)').matches);
  const cuerpo = useId();
  return (
    <section className={`seccion ${llana ? 'seccion-llana' : ''} ${abierta ? '' : 'cerrada'}`} id={id}>
      {titulo || acciones ? <div className="seccion-cabeza">
        {titulo ? <h2>{plegable
          ? <button type="button" className="plegar" aria-expanded={abierta} aria-controls={cuerpo} onClick={() => setAbierta(!abierta)}>{titulo}</button>
          : titulo}</h2> : <span />}
        {acciones ? <div className="acciones">{acciones}</div> : null}
      </div> : null}
      {plegable ? <div id={cuerpo} hidden={!abierta}>{children}</div> : children}
    </section>
  );
}

/** Celda de una tabla que en el celular se lee como ficha: `t` es el nombre del dato y `lugar`, dónde va. Lo vacío no se muestra ahí. */
export function Celda({ t, lugar, vacia, num, children, className = '' }: { t?: string; lugar?: 'titulo' | 'lado'; vacia?: boolean; num?: boolean; children?: ReactNode; className?: string }) {
  return <td data-t={t} className={[num ? 'num' : '', lugar ? `ficha-${lugar}` : '', vacia ? 'ficha-vacia' : '', className].filter(Boolean).join(' ') || undefined}>{children}</td>;
}

export function Encabezado({ titulo, sub, children }: { titulo: string; sub?: ReactNode; children?: ReactNode }) {
  useEffect(() => { document.title = `${titulo} · ${MARCA}`; }, [titulo]);
  return (
    <header className="encabezado">
      <div><h1>{titulo}</h1>{sub ? <p className="sub">{sub}</p> : null}</div>
      {children ? <div className="acciones">{children}</div> : null}
    </header>
  );
}

/** `principal`: las secciones de una página (subrayadas). Sin eso, son filtros de una lista. */
export function Pestanas<T extends string>({ valor, opciones, onCambio, principal }: { valor: T; opciones: [T, ReactNode][]; onCambio: (v: T) => void; principal?: boolean }) {
  return (
    <div className={`pestanas ${principal ? 'pestanas-principales' : ''}`} role="tablist">
      {opciones.map(([v, t]) => (
        <button key={v} type="button" role="tab" aria-selected={valor === v} className={valor === v ? 'activa' : ''} onClick={() => onCambio(v)}>{t}</button>
      ))}
    </div>
  );
}

export function SelectorMes({ mes, onCambio }: { mes: string; onCambio: (m: string) => void }) {
  const actual = inicioMes();
  return (
    <div className="selector-mes" aria-label="Mes">
      <button type="button" onClick={() => onCambio(sumarMeses(mes, -1))} aria-label="Mes anterior">‹</button>
      <span>{mes.slice(0, 4) === actual.slice(0, 4) ? nombreMes(mes).split(' ')[0] : nombreMes(mes)}</span>
      <button type="button" onClick={() => onCambio(sumarMeses(mes, 1))} disabled={mes >= actual} aria-label="Mes siguiente">›</button>
    </div>
  );
}

export function Copiar({ texto, etiqueta = 'Copiar' }: { texto: string; etiqueta?: string }) {
  const [hecho, setHecho] = useState(false);
  return (
    <Boton variante="secundario" onClick={async () => {
      try { await navigator.clipboard.writeText(texto); } catch {
        const t = document.createElement('textarea'); t.value = texto; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
      }
      setHecho(true); setTimeout(() => setHecho(false), 2000);
    }}>{hecho ? 'Copiado ✓' : etiqueta}</Boton>
  );
}
