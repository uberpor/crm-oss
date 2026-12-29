import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { CLAVE_PUBLICA, CLIENTE, configurado, ENTORNO, esAdmin, MARCA, mensajeError, nombreRol, ROLES, sb, URL_SUPABASE, vePlata, type PerfilActual, type Permisos, type Rol } from './lib';
import { Boton, CtxPerfil, Entrada, ir, useDatos, usePerfil, useRuta, Cargando, Vacio } from './ui';
import Panel from './paginas/Panel';
import Llamadas from './paginas/Llamadas';
import Seguimientos from './paginas/Seguimientos';
import Auditor from './paginas/Auditor';
import Contacto from './paginas/Contacto';
import CierreDia from './paginas/CierreDia';
import Marketing from './paginas/Marketing';
import Ventas from './paginas/Ventas';
import Venta from './paginas/Venta';
import Caja from './paginas/Caja';
import Ajustes from './paginas/Ajustes';
import { PROPIO } from './propio';

const paginasPropias = PROPIO.paginas ?? [];
const MENU: [string, string, ReactNode][] = [
  ['panel', 'Hoy', <path key="p" d="M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm8 0h8v-9h-8v9Zm0-16v5h8V4h-8Z" />],
  ['llamadas', 'Llamadas', <path key="l" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2Z" />],
  ['seguimientos', 'Seguimientos', <path key="s" d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm1 5v5.4l4.2 2.5-.8 1.3L11 13V7h2Z" />],
  ['auditor', 'Auditor de llamadas', <path key="u" d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-1.5 13.5v-9l7 4.5-7 4.5Z" />],
  ['cierre', 'Cierre del día', <path key="c" d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 16H5V9h14v11Zm-9.5-2-3-3 1.4-1.4 1.6 1.6 4.6-4.6L15.5 12l-6 6Z" />],
  ['marketing', 'Marketing', <path key="m" d="M3 17.5 9 11.5l4 4 6.6-6.6V13H22V5h-8v2.4h4.1L13 12.6l-4-4-7.4 7.4L3 17.5ZM3 20h18v2H3v-2Z" />],
  ['ventas', 'Ventas', <path key="v" d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM1 2v2h2l3.6 7.6L5.2 14A2 2 0 0 0 7 17h12v-2H7.4l1.1-2h7.5c.7 0 1.4-.4 1.7-1l3.6-6.5A1 1 0 0 0 20.4 4H5.2l-.9-2H1Zm16 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />],
  ['caja', 'Caja', <path key="k" d="M21 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2h-9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h9Zm-9 2v6h10V9H12Zm4 4.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z" />],
  ['ajustes', 'Ajustes', <path key="a" d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.9c-.6.2-1.2.6-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.8 1.7 1L11 21h4l.4-2.9c.6-.2 1.2-.6 1.7-1l2.5 1 2-3.5-2.2-1.6ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z" />],
];

// Las páginas propias van antes de Ajustes
MENU.splice(-1, 0, ...paginasPropias.map((x): [string, string, ReactNode] => [x.ruta, x.nombre, x.icono]));
const vePropia = (ruta: string, p: PerfilActual) => paginasPropias.find((x) => x.ruta === ruta)?.ve?.(p) ?? true;

/** La barra de abajo del celular: lo de cada día a un toque. El resto está en «Más». */
const enBarra = (p: PerfilActual) => (vePlata(p) ? ['panel', 'llamadas', 'ventas', 'caja'] : ['panel', 'llamadas', 'seguimientos', veAuditor(p) ? 'auditor' : 'cierre']);
const CORTO: Record<string, string> = { cierre: 'Cierre', auditor: 'Auditor' };

/** Secciones que muestran plata: solo para quien la puede ver. */
const CON_PLATA = ['ventas', 'caja'];
/** Marketing es opcional por cliente (cliente.json → marketing.activo). */
const MARKETING: boolean = CLIENTE.marketing;
/** El auditor de llamadas lo ven quien administra y los closers (cada uno, solo lo suyo). */
const veAuditor = (p: PerfilActual) => esAdmin(p) || p.rol === 'closer';

function Pagina({ partes }: { partes: string[] }) {
  const perfil = usePerfil();
  const [a, b] = partes;
  if (CON_PLATA.includes(a) && !vePlata(perfil)) return <Vacio>Tu rol no ve esta sección.</Vacio>;
  if (a === 'auditor' && !veAuditor(perfil)) return <Vacio>Tu rol no ve esta sección.</Vacio>;
  const propia = paginasPropias.find((x) => x.ruta === a);
  if (propia) return vePropia(a, perfil) ? <propia.pagina /> : <Vacio>Tu rol no ve esta sección.</Vacio>;
  switch (a) {
    case 'llamadas': return <Llamadas pestana={b === 'contactos' ? 'contactos' : 'agenda'} />;
    case 'contacto': return b ? <Contacto id={b} /> : <Llamadas pestana="contactos" />;
    case 'seguimientos': return <Seguimientos />;
    case 'auditor': return <Auditor />;
    case 'cierre': return <CierreDia />;
    case 'marketing': return MARKETING ? <Marketing /> : <Panel />;
    case 'ventas': return b === 'nueva' ? <Ventas nueva /> : b ? <Venta id={b} /> : <Ventas />;
    case 'caja': return <Caja />;
    case 'ajustes': return <Ajustes pestana={b} />;
    default: return <Panel />;
  }
}

function Marco({ perfil, children }: { perfil: PerfilActual; children: ReactNode }) {
  const { partes } = useRuta();
  const [abierto, setAbierto] = useState(false);
  const menu = useRef<HTMLElement>(null);
  const botonMas = useRef<HTMLButtonElement>(null);
  const pagina = useRef<HTMLElement>(null);
  const marca = useDatos(async () => {
    const { data } = await sb.from('ajustes').select('nombre_marca').maybeSingle();
    return (data?.nombre_marca as string | undefined) ?? MARCA;
  }, []);
  const actual = partes[0] === 'contacto' ? 'llamadas' : partes[0] ?? 'panel';
  const secciones = MENU.filter(([ruta]) => (vePlata(perfil) || !CON_PLATA.includes(ruta)) && (ruta !== 'auditor' || veAuditor(perfil)) && (ruta !== 'marketing' || MARKETING) && vePropia(ruta, perfil));
  const barra = enBarra(perfil);
  useEffect(() => { setAbierto(false); window.scrollTo(0, 0); }, [partes.join('/')]);
  useEffect(() => {
    if (!abierto) return;
    menu.current?.querySelector<HTMLElement>('a')?.focus();
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAbierto(false); botonMas.current?.focus(); } };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [abierto]);
  const enlace = ([ruta, nombre, icono]: (typeof MENU)[number], corto?: boolean) => (
    <a key={ruta} href={`#/${ruta}`} className={actual === ruta && !(corto && abierto) ? 'activo' : ''} aria-current={actual === ruta ? 'page' : undefined} onClick={() => setAbierto(false)}>
      <svg viewBox="0 0 24 24" aria-hidden>{icono}</svg>{corto ? CORTO[ruta] ?? nombre : nombre}
    </a>
  );
  const entorno = ENTORNO !== 'produccion' ? (ENTORNO === 'demo' ? 'DEMO' : 'ENTORNO DE PRUEBAS') : null;
  return (
    <div className={`marco ${abierto ? 'menu-abierto' : ''}`}>
      <button type="button" className="saltar" onClick={() => pagina.current?.focus()}>Saltar al contenido</button>
      <aside className="lateral" ref={menu} id="menu">
        <div className="logo">
          <img src="/icono.svg" alt="" width={28} height={28} />
          <strong>{marca.datos ?? MARCA}</strong>
        </div>
        <nav aria-label="Secciones">{secciones.map((x) => enlace(x))}</nav>
        <div className="yo">
          <div><strong>{perfil.nombre}</strong><small>{nombreRol(perfil.rol)}</small></div>
          <Boton variante="fantasma" onClick={() => sb.auth.signOut()}>Salir</Boton>
        </div>
        {entorno ? <div className="entorno">{entorno}</div> : null}
      </aside>
      <div className="contenido">
        {entorno ? <div className="entorno entorno-celular">{entorno}</div> : null}
        <main ref={pagina} tabIndex={-1}>{children}</main>
      </div>
      <div className="velo-menu" onClick={() => setAbierto(false)} />
      <nav className="barra-abajo" aria-label="Accesos rápidos">
        {barra.map((ruta) => enlace(MENU.find(([x]) => x === ruta)!, true))}
        <button type="button" ref={botonMas} className={!barra.includes(actual) || abierto ? 'activo' : ''} aria-expanded={abierto} aria-controls="menu" onClick={() => setAbierto(!abierto)}>
          <svg viewBox="0 0 24 24" aria-hidden><path d="M4 6h16v2H4V6Zm0 5h16v2H4v-2Zm0 5h16v2H4v-2Z" /></svg>Más
        </button>
      </nav>
    </div>
  );
}

function Acceso({ children }: { children: ReactNode }) {
  return (
    <div className="acceso">
      <div className="acceso-caja">
        {CLIENTE.logo ? <div className="logo-entrada"><img src={`/${CLIENTE.logo}`} alt={MARCA} /><small>CRM de ventas</small></div>
          : <div className="logo"><img src="/icono.svg" alt="" width={36} height={36} /><div><strong>{MARCA}</strong><small>CRM de ventas</small></div></div>}
        {ENTORNO !== 'produccion' ? <div className="entorno">{ENTORNO === 'demo' ? 'DEMO' : 'ENTORNO DE PRUEBAS'}</div> : null}
        {children}
      </div>
    </div>
  );
}

function Entrar() {
  const [email, setEmail] = useState('');
  const [clave, setClave] = useState('');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setOcupado(true); setError('');
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: clave });
    setOcupado(false);
    if (error) setError(mensajeError(error));
  };
  return (
    <Acceso>
      <form onSubmit={enviar} className="rejilla">
        <h1>Entrar</h1>
        <Entrada etiqueta="Correo" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required ancho="completo" />
        <Entrada etiqueta="Contraseña" type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} required ancho="completo" />
        {error ? <p className="fallo" role="alert">{error}</p> : null}
        <Boton variante="primario" type="submit" ocupado={ocupado} className="ancho-completo">Entrar</Boton>
        <p className="ayuda">¿Olvidaste tu contraseña o es tu primera vez? Pídele a un administrador un <b>enlace de acceso</b> (está en Ajustes → Usuarios).</p>
      </form>
      {ENTORNO === 'demo' ? (
        <div className="entrar-demo">
          <span className="ayuda">Demo con datos de mentira. Entrar como:</span>
          <div className="botonera">
            {(Object.keys(ROLES) as Rol[]).map((r) => (
              <Boton key={r} onClick={() => sb.auth.signInWithPassword({ email: `${r}@demo.local`, password: 'demo-demo-demo' })}>{nombreRol(r)}</Boton>
            ))}
          </div>
        </div>
      ) : null}
    </Acceso>
  );
}

function CrearClave({ alTerminar, titulo, enlace }: { alTerminar: () => void; titulo: string; enlace: Session | null }) {
  const [clave, setClave] = useState('');
  const [otra, setOtra] = useState('');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (clave.length < 10) return setError('Usa al menos 10 caracteres.');
    if (clave !== otra) return setError('Las dos contraseñas no coinciden.');
    setOcupado(true); setError('');
    try {
      // 1) Fijar la contraseña con el permiso que trajo el enlace (sirve aunque el navegador no guarde la sesión).
      const token = enlace?.access_token ?? (await sb.auth.getSession()).data.session?.access_token;
      if (!token) throw new Error('Auth session missing');
      const r = await fetch(`${URL_SUPABASE}/auth/v1/user`, {
        method: 'PUT',
        headers: { apikey: CLAVE_PUBLICA, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        // La marca queda en el mismo pedido: así Ajustes sabe que de verdad creó su contraseña (abrir el enlace no basta).
        body: JSON.stringify({ password: clave, data: { clave_creada_el: new Date().toISOString() } }),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.msg ?? d.error_description ?? d.message ?? `Error ${r.status}`);
      }
      // 2) Entrar normalmente con la contraseña nueva.
      const email = enlace?.user.email ?? (await sb.auth.getSession()).data.session?.user.email;
      if (email) {
        const { error: e2 } = await sb.auth.signInWithPassword({ email, password: clave });
        if (e2) throw e2;
      }
      alTerminar();
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setOcupado(false);
    }
  };
  return (
    <Acceso>
      <form onSubmit={enviar} className="rejilla">
        <h1>{titulo}</h1>
        <p className="ayuda ancho-completo">Elige una contraseña de al menos 10 caracteres. Solo tú la sabrás.</p>
        <Entrada etiqueta="Contraseña nueva" type="password" autoComplete="new-password" value={clave} onChange={(e) => setClave(e.target.value)} required ancho="completo" />
        <Entrada etiqueta="Repítela" type="password" autoComplete="new-password" value={otra} onChange={(e) => setOtra(e.target.value)} required ancho="completo" />
        {error ? <p className="fallo" role="alert">{error}</p> : null}
        <Boton variante="primario" type="submit" ocupado={ocupado} className="ancho-completo">Guardar y entrar</Boton>
      </form>
    </Acceso>
  );
}

let enlaceUsado = false; // el enlace es de un solo uso: se verifica una vez aunque React monte dos veces

export default function App() {
  const { partes, params } = useRuta();
  const [sesion, setSesion] = useState<Session | null | undefined>(undefined);
  const [perfil, setPerfil] = useState<PerfilActual | null | undefined>(undefined);
  const [pideClave, setPideClave] = useState<'' | 'invite' | 'recovery'>('');
  const [sesionEnlace, setSesionEnlace] = useState<Session | null>(null);
  const [errorEnlace, setErrorEnlace] = useState('');

  // Enlace de invitación o de acceso: #/acceso?token_hash=…&tipo=invite|recovery
  useEffect(() => {
    if (partes[0] !== 'acceso' || enlaceUsado) return;
    enlaceUsado = true;
    const token = params.get('token_hash');
    const tipo = params.get('tipo') === 'invite' ? 'invite' : 'recovery';
    if (!token) { ir('panel'); return; }
    sb.auth.verifyOtp({ token_hash: token, type: tipo }).then(({ data, error }) => {
      if (data?.session) setSesionEnlace(data.session);
      history.replaceState(null, '', '#/panel');
      if (error) setErrorEnlace(mensajeError(error));
      else setPideClave(tipo);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSesion(data.session));
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSesion(s));
    return () => data.subscription.unsubscribe();
  }, []);

  // El perfil se carga cuando cambia la PERSONA, no cada vez que se renueva la sesión
  // (al volver a la pestaña o cada hora la sesión se renueva sola; eso no debe tapar la pantalla).
  const uid = sesion?.user.id;
  const sesionLista = sesion !== undefined;
  const [errorPerfil, setErrorPerfil] = useState('');
  const [vueltaPerfil, setVueltaPerfil] = useState(0);
  useEffect(() => {
    if (!sesionLista) return;
    if (!uid) { setPerfil(null); return; }
    let vivo = true;
    setPerfil((p) => (p && p.id === uid ? p : undefined));
    setErrorPerfil('');
    Promise.all([sb.from('perfiles').select('*').eq('id', uid).maybeSingle(), sb.rpc('mis_permisos')]).then(([p, m]) => {
      if (!vivo) return;
      if (p.error || m.error) setErrorPerfil(mensajeError(p.error ?? m.error));
      else setPerfil(p.data && m.data ? { ...p.data, permisos: m.data as Permisos } : null);
    });
    return () => { vivo = false; };
  }, [uid, sesionLista, vueltaPerfil]);

  if (!configurado) return <Acceso><p className="fallo">Falta configurar la conexión con Supabase (VITE_SUPABASE_URL y VITE_SUPABASE_KEY).</p></Acceso>;
  if (partes[0] === 'acceso' && !errorEnlace && !pideClave) return <Acceso><Cargando /></Acceso>;
  if (errorEnlace && !sesion) return <Acceso><p className="fallo" role="alert">{errorEnlace}</p><Boton onClick={() => { setErrorEnlace(''); ir('panel'); }}>Ir a entrar</Boton></Acceso>;
  if (pideClave && (sesionEnlace || sesion)) {
    return <CrearClave titulo={pideClave === 'invite' ? 'Bienvenido al CRM' : 'Nueva contraseña'} enlace={sesionEnlace}
      alTerminar={() => { setPideClave(''); setSesionEnlace(null); ir('panel'); }} />;
  }
  if (sesion === undefined) return <Acceso><Cargando /></Acceso>;
  if (!sesion) return <Entrar />;
  if (perfil === undefined) {
    return errorPerfil
      ? <Acceso><p className="fallo" role="alert">{errorPerfil}</p><Boton onClick={() => setVueltaPerfil((v) => v + 1)}>Reintentar</Boton></Acceso>
      : <Acceso><Cargando /></Acceso>;
  }
  if (!perfil || !perfil.activo) {
    return (
      <Acceso>
        <p className="fallo">Tu usuario ({sesion.user.email}) no tiene acceso a este CRM o está desactivado. Pídele a un administrador que te active.</p>
        <Boton onClick={() => sb.auth.signOut()}>Salir</Boton>
      </Acceso>
    );
  }
  return (
    <CtxPerfil.Provider value={perfil}>
      <Marco perfil={perfil}><Pagina partes={partes} /></Marco>
    </CtxPerfil.Provider>
  );
}
