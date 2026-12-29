import { useEffect, useState } from 'react';
import {
  AGENDA, CLIENTE, conModulo, esAdmin, fecha, fechaHora, HORA_DE, hoyLocal, inicioMes, leer, mensajeError, nombreRol, permisosDeRol, ROLES, rpc, sb, URL_SUPABASE, vePlata,
  type BaseComision, type Perfil, type Permisos, type Rol,
} from '../lib';
import { SOBRE } from './Caja';
import { alcanzaRol, NIVELES, type Nivel } from '../leads';

const LISTA_ROLES = Object.keys(ROLES) as Rol[];
/** Rol con menos permisos: el que se ofrece primero al invitar. */
const ROL_INICIAL = LISTA_ROLES[LISTA_ROLES.length - 1];
interface EstadoUsuario { id: string; ultimo_ingreso: string | null; clave_creada_el: string | null }
import {
  Boton, Cargando, Celda, Copiar, Encabezado, Entrada, Etiqueta, Fallo, ir, Modal, Pestanas, Seccion, Selector, useAccion, useAvisar,
  useDatos, useEquipo, usePerfil, Vacio,
} from '../ui';

async function adminUsuarios<T>(cuerpo: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.functions.invoke('admin-usuarios', { body: { ...cuerpo, sitio: window.location.origin } });
  if (error) {
    let msg = error.message;
    try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* sin cuerpo */ }
    throw new Error(mensajeError(msg));
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

function Enlace({ titulo, enlace, persona, onCerrar }: { titulo: string; enlace: string | null; persona: { nombre: string; telefono?: string }; onCerrar: () => void }) {
  const texto = `Hola ${persona.nombre.split(' ')[0]}, este es tu enlace para entrar al CRM y crear tu contraseña (sirve una sola vez y vence en 24 horas): ${enlace}`;
  return (
    <Modal titulo={titulo} abierto={!!enlace} onCerrar={onCerrar} pie={<Boton variante="primario" onClick={onCerrar}>Listo</Boton>}>
      <p className="texto-modal">Envíale este enlace a <b>{persona.nombre}</b> por WhatsApp. Sirve <b>una sola vez</b> y vence en unas horas; al abrirlo, crea su contraseña. No lo publiques en grupos.</p>
      <div className="clave-grande">{enlace}</div>
      <div className="botonera"><Copiar texto={enlace ?? ''} etiqueta="Copiar enlace" /><Copiar texto={texto} etiqueta="Copiar mensaje" />
        <a className="boton boton-secundario" href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer">Abrir WhatsApp</a></div>
    </Modal>
  );
}

function Usuarios() {
  const perfil = usePerfil();
  const admin = esAdmin(perfil);
  const equipo = useEquipo();
  const estado = useDatos(() => (admin ? adminUsuarios<{ usuarios: EstadoUsuario[] }>({ accion: 'estado' }) : Promise.resolve({ usuarios: [] })), []);
  const [invitar, setInvitar] = useState(false);
  const [nuevo, setNuevo] = useState({ nombre: '', email: '', rol: ROL_INICIAL });
  const [enlace, setEnlace] = useState<{ url: string; nombre: string } | null>(null);
  const accion = useAccion();
  /** Abrir el enlace ya cuenta como ingreso para Supabase: lo que vale es haber creado la contraseña. */
  const avance = (id: string) => {
    if (!estado.datos) return '…';
    const u = estado.datos.usuarios.find((x) => x.id === id);
    if (u?.clave_creada_el) return <span>Entró {u.ultimo_ingreso ? <small className="tenue">{fechaHora(u.ultimo_ingreso)}</small> : null}</span>;
    if (u?.ultimo_ingreso) return <Etiqueta tono="ambar">Abrió el enlace, falta su contraseña</Etiqueta>;
    return <Etiqueta tono="ambar">Todavía no abre el enlace</Etiqueta>;
  };
  return (
    <>
      <Seccion titulo="Usuarios y roles" acciones={admin ? <Boton variante="primario" onClick={() => { setNuevo({ nombre: '', email: '', rol: ROL_INICIAL }); setInvitar(true); }}>+ Invitar persona</Boton> : undefined}>
        <Fallo error={equipo.error ?? estado.error} recargar={() => { equipo.recargar(); estado.recargar(); }} />
        {!equipo.datos ? <Cargando /> : (
          <div className="tabla-envoltura">
            <table className="tabla fichas" role="table">
              <thead><tr><th>Persona</th><th>Rol</th><th>¿Ya entró?</th><th>Estado</th><th /></tr></thead>
              <tbody>
                {equipo.datos.map((u: Perfil) => (
                  <tr key={u.id}>
                    <Celda lugar="titulo"><strong>{u.nombre}</strong> {u.id === perfil.id ? <Etiqueta tono="azul">tú</Etiqueta> : null}<br /><small className="tenue">{u.email}</small></Celda>
                    <Celda t="Rol">{admin && u.id !== perfil.id && (u.rol !== 'dueno' || perfil.rol === 'dueno') ? (
                      <select value={u.rol} aria-label={`Rol de ${u.nombre}`} onChange={(e) => accion.correr(async () => { await rpc('fn_cambiar_rol', { p_perfil_id: u.id, p_rol: e.target.value }); equipo.recargar(); }, 'Rol cambiado')}>
                        {LISTA_ROLES.filter((r) => r === u.rol || alcanzaRol(perfil.rol, r)).map((r) => <option key={r} value={r}>{nombreRol(r)}</option>)}
                      </select>
                    ) : nombreRol(u.rol)}</Celda>
                    <Celda t="¿Ya entró?" vacia={!admin}>{admin ? avance(u.id) : '—'}</Celda>
                    <Celda lugar="lado">{u.activo ? <Etiqueta tono="verde">Activo</Etiqueta> : <Etiqueta tono="gris">Desactivado</Etiqueta>}</Celda>
                    <td className="acciones-fila">
                      {admin && u.activo && alcanzaRol(perfil.rol, u.rol) ? <Boton variante="fantasma" onClick={() => accion.correr(async () => {
                        const r = await adminUsuarios<{ enlace: string }>({ accion: 'enlace_acceso', perfil_id: u.id });
                        setEnlace({ url: r.enlace, nombre: u.nombre });
                      })}>Enlace de acceso</Boton> : null}
                      {admin && u.id !== perfil.id ? <Boton variante={u.activo ? 'peligro' : 'secundario'} onClick={() => accion.correr(async () => {
                        await rpc('fn_activar_usuario', { p_perfil_id: u.id, p_activo: !u.activo }); equipo.recargar();
                      }, u.activo ? 'Usuario desactivado' : 'Usuario reactivado')}>{u.activo ? 'Desactivar' : 'Reactivar'}</Boton> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="ayuda">«Enlace de acceso» sirve para la primera vez o si alguien olvidó su contraseña: genera un enlace de un solo uso para mandarlo por WhatsApp. El CRM no manda correos. Nadie puede dar un rol ni crear el enlace de alguien con más permisos que los suyos: eso se le pide a un dueño.</p>
      </Seccion>
      <Seccion titulo="Qué puede hacer cada rol">
        <div className="tabla-envoltura"><table className="tabla matriz">
          <thead><tr><th />{LISTA_ROLES.map((r) => <th key={r}>{nombreRol(r)}</th>)}</tr></thead>
          <tbody>
            {([
              ['Ver contactos y llamadas, anotar seguimientos y editar datos de contacto', null],
              ['Crear contactos, agendar, cargar resultados y cierre del día', 'opera'],
              ['Ver la plata: ventas, caja, comprobantes, comisiones de todos e historial', 've_plata'],
              ['Registrar ventas, pagos, comprobantes, reembolsos y cancelaciones', 'cobra'],
              ['Ajustes: usuarios, roles, comisión y cierre de mes', 'administra'],
              ['Su propia comisión y el conector de Claude Code (con sus mismos permisos)', null],
            ] as [string, keyof Permisos | null][]).map(([t, k]) => (
              <tr key={t}><td>{t}</td>{LISTA_ROLES.map((r) => <td key={r} className="centro">{k === null || permisosDeRol(r)[k] ? '✓' : '—'}</td>)}</tr>
            ))}
          </tbody>
        </table></div>
      </Seccion>
      <Modal titulo="Invitar persona" abierto={invitar} onCerrar={() => setInvitar(false)}
        pie={<><Boton onClick={() => setInvitar(false)}>Cancelar</Boton><Boton variante="primario" ocupado={accion.ocupado} disabled={!nuevo.nombre.trim() || !nuevo.email.trim()}
          onClick={() => accion.correr(async () => {
            const r = await adminUsuarios<{ enlace: string }>({ accion: 'invitar', ...nuevo });
            setInvitar(false); setEnlace({ url: r.enlace, nombre: nuevo.nombre }); equipo.recargar(); estado.recargar();
          }, 'Invitación creada')}>Crear invitación</Boton></>}>
        <div className="rejilla">
          <Entrada etiqueta="Nombre" value={nuevo.nombre} onChange={(e) => { const v = e.target.value; setNuevo((x) => ({ ...x, nombre: v })); }} ancho="completo" />
          <Entrada etiqueta="Correo (con el que va a entrar)" type="email" value={nuevo.email} onChange={(e) => { const v = e.target.value; setNuevo((x) => ({ ...x, email: v })); }} ancho="completo" />
          <Selector etiqueta="Rol" value={nuevo.rol} onChange={(e) => { const v = e.target.value as Rol; setNuevo((x) => ({ ...x, rol: v })); }} opciones={(Object.entries(ROLES) as [Rol, string][]).filter(([r]) => alcanzaRol(perfil.rol, r))} ancho="completo" />
        </div>
      </Modal>
      <Enlace titulo="Enlace para entrar" enlace={enlace?.url ?? null} persona={{ nombre: enlace?.nombre ?? '' }} onCerrar={() => setEnlace(null)} />
    </>
  );
}

interface Regla { id: string; beneficiario_id: string; sobre: BaseComision; pct: number; descuenta_reembolsos: boolean; vigente_desde: string; nota: string | null; creado_por: string | null; creado_el: string }

function Comision() {
  const perfil = usePerfil();
  const equipo = useEquipo();
  const reglas = useDatos(() => leer<Regla>(sb.from('reglas_comision').select('*').order('vigente_desde', { ascending: false })), []);
  const [f, setF] = useState({ beneficiario: '', pct: '10', sobre: 'todo' as BaseComision, descuenta: 'si', desde: inicioMes(), nota: '' });
  const accion = useAccion();
  const nombre = (id: string | null) => equipo.datos?.find((p) => p.id === id)?.nombre ?? '—';
  useEffect(() => {
    const primero = equipo.datos?.find((p) => p.rol === 'director') ?? equipo.datos?.[0];
    if (primero && !f.beneficiario) setF((x) => ({ ...x, beneficiario: primero.id }));
  }, [equipo.datos]); // eslint-disable-line react-hooks/exhaustive-deps
  const hoy = hoyLocal();
  const vigentes = new Map<string, Regla>();
  for (const r of [...(reglas.datos ?? [])].reverse()) if (r.vigente_desde <= hoy) vigentes.set(r.beneficiario_id + r.sobre, r);
  return (
    <>
      <Seccion titulo="Comisión vigente">
        {!reglas.datos ? <Cargando /> : !vigentes.size ? <Vacio>No hay comisiones configuradas.</Vacio> : (
          <div className="comisiones">
            {[...vigentes.values()].map((r) => (
              <div key={r.id} className="comision">
                <div className="comision-cabeza"><span>{nombre(r.beneficiario_id)}</span><strong>{r.pct} %</strong></div>
                <div className="comision-cuenta">{SOBRE[r.sobre]} cada mes{r.descuenta_reembolsos ? ', menos el mismo % de lo reembolsado en el mes' : '; los reembolsos no descuentan'}. Desde {fecha(r.vigente_desde)}.</div>
              </div>
            ))}
          </div>
        )}
      </Seccion>
      {esAdmin(perfil) ? (
        <Seccion titulo="Cambiar la comisión">
          <p className="ayuda">Un cambio rige desde la fecha que elijas y no toca meses anteriores ni cerrados. Para quitar una comisión, pon 0 %. Cada cambio queda en el historial con quién lo hizo.</p>
          <div className="rejilla">
            <Selector etiqueta="Persona" value={f.beneficiario} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, beneficiario: v })); }} opciones={(equipo.datos ?? []).map((p) => [p.id, p.nombre])} ancho="medio" />
            <Selector etiqueta="Sobre qué" value={f.sobre} onChange={(e) => { const v = e.target.value as BaseComision; setF((x) => ({ ...x, sobre: v })); }} ancho="medio"
              opciones={[['todo', 'Todo lo cobrado'], ['closer', 'Solo sus ventas como closer'], ['setter', 'Solo sus ventas como setter']]} />
            <Entrada etiqueta="Porcentaje (%)" type="number" min="0" max="100" step="0.01" value={f.pct} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, pct: v })); }} ancho="medio" />
            <Selector etiqueta="¿Los reembolsos descuentan la comisión?" value={f.descuenta} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, descuenta: v })); }} opciones={[['si', 'Sí, se descuenta el mismo %'], ['no', 'No se descuentan']]} ancho="medio" />
            <Entrada etiqueta="Rige desde" type="date" value={f.desde} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, desde: v })); }} ancho="medio" />
            <Entrada etiqueta="Nota" value={f.nota} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, nota: v })); }} ancho="completo" placeholder="Ej.: acuerdo del 24/11" />
            <Boton variante="primario" ocupado={accion.ocupado} disabled={!f.beneficiario} onClick={() => accion.correr(async () => {
              await rpc('fn_guardar_regla_comision', { p_beneficiario_id: f.beneficiario, p_pct: Number(f.pct), p_descuenta_reembolsos: f.descuenta === 'si', p_vigente_desde: f.desde, p_nota: f.nota || null, p_sobre: f.sobre });
              reglas.recargar();
            }, 'Comisión guardada')}>Guardar regla</Boton>
          </div>
        </Seccion>
      ) : null}
      <Seccion titulo="Historial de reglas">
        {!reglas.datos?.length ? <Vacio>Sin reglas.</Vacio> : (
          <table className="tabla fichas" role="table">
            <thead><tr><th>Persona</th><th className="num">%</th><th>Sobre</th><th>Reembolsos</th><th>Desde</th><th>Nota</th><th>Guardó</th></tr></thead>
            <tbody>{reglas.datos.map((r) => (
              <tr key={r.id}><Celda lugar="titulo">{nombre(r.beneficiario_id)}</Celda><Celda lugar="lado" num>{r.pct}<span className="solo-celular"> %</span></Celda><Celda t="Sobre">{SOBRE[r.sobre]}</Celda><Celda t="Reembolsos">{r.descuenta_reembolsos ? 'Descuentan' : 'No descuentan'}</Celda>
                <Celda t="Desde">{fecha(r.vigente_desde)}</Celda><Celda t="Nota" vacia={!r.nota}>{r.nota ?? '—'}</Celda><Celda t="Guardó">{nombre(r.creado_por)}, {fecha(r.creado_el)}</Celda></tr>
            ))}</tbody>
          </table>
        )}
      </Seccion>
    </>
  );
}

interface Clave { id: string; perfil_id: string; nombre: string; prefijo: string; creada_el: string; vence_el: string; revocada_el: string | null; ultimo_uso_el: string | null }

function ClaudeCode() {
  const perfil = usePerfil();
  const equipo = useEquipo();
  const claves = useDatos(() => leer<Clave>(sb.from('claves_conector').select('*').order('creada_el', { ascending: false })), []);
  const [nombre, setNombre] = useState('Mi computadora');
  const [dias, setDias] = useState('90');
  const [nueva, setNueva] = useState<string | null>(null);
  const accion = useAccion();
  const url = `${URL_SUPABASE}/functions/v1/mcp`;
  const estado = (k: Clave) => k.revocada_el ? <Etiqueta tono="gris">Revocada</Etiqueta> : new Date(k.vence_el) < new Date() ? <Etiqueta tono="rojo">Vencida</Etiqueta> : <Etiqueta tono="verde">Activa</Etiqueta>;
  const nombrePersona = (id: string) => equipo.datos?.find((p) => p.id === id)?.nombre ?? '—';
  return (
    <>
      <Seccion titulo="Conectar Claude Code al CRM">
        <p>Con una clave personal, Claude Code puede leer el CRM y hacer cambios <b>con tus mismos permisos</b> (si tu rol no puede algo en la web, tampoco por Claude). Cada cambio queda en el historial marcado como «conector».</p>
        <ol className="pasos">
          <li>Crea una clave aquí abajo y cópiala (se muestra <b>una sola vez</b>).</li>
          <li>En la carpeta del CRM, abre <b>CONECTAR-CRM-MAC.command</b> (en Windows, <b>CONECTAR-CRM-WINDOWS.bat</b>) y pega la clave. No la pegues en el chat.</li>
          <li>Abre Claude Code en esa carpeta y acepta el conector <b>{CLIENTE.servidor}</b>. Prueba: «¿quién soy en el CRM?».</li>
        </ol>
        <p className="ayuda">Dirección del conector: <code>{url}</code></p>
        <div className="rejilla">
          <Entrada etiqueta="Nombre de la clave" value={nombre} onChange={(e) => setNombre(e.target.value)} ancho="medio" placeholder="Ej.: Mac de Nico" />
          <Selector etiqueta="Dura" value={dias} onChange={(e) => setDias(e.target.value)} opciones={[['30', '30 días'], ['90', '90 días'], ['180', '6 meses'], ['365', '1 año']]} ancho="medio" />
          <Boton variante="primario" ocupado={accion.ocupado} onClick={() => accion.correr(async () => {
            const r = await rpc<{ clave: string }>('fn_crear_clave', { p_nombre: nombre, p_dias: Number(dias) });
            setNueva(r.clave); claves.recargar();
          })}>Crear clave</Boton>
        </div>
      </Seccion>
      <Seccion titulo={esAdmin(perfil) ? 'Claves (todas)' : 'Mis claves'}>
        <Fallo error={claves.error} recargar={claves.recargar} />
        {!claves.datos?.length ? <Vacio>Todavía no hay claves.</Vacio> : (
          <div className="tabla-envoltura">
            <table className="tabla fichas" role="table">
              <thead><tr><th>Clave</th><th>De</th><th>Creada</th><th>Vence</th><th>Último uso</th><th>Estado</th><th /></tr></thead>
              <tbody>{claves.datos.map((k) => (
                <tr key={k.id}>
                  <Celda lugar="titulo"><strong>{k.nombre}</strong><br /><code className="tenue">{k.prefijo}…</code></Celda>
                  <Celda t="De">{nombrePersona(k.perfil_id)}</Celda><Celda t="Creada">{fecha(k.creada_el)}</Celda><Celda t="Vence">{fecha(k.vence_el)}</Celda>
                  <Celda t="Último uso">{k.ultimo_uso_el ? fechaHora(k.ultimo_uso_el) : 'Nunca'}</Celda><Celda lugar="lado">{estado(k)}</Celda>
                  <td className="acciones-fila">{!k.revocada_el && (k.perfil_id === perfil.id || esAdmin(perfil)) ? (
                    <Boton variante="peligro" onClick={() => accion.correr(async () => { await rpc('fn_revocar_clave', { p_clave_id: k.id }); claves.recargar(); }, 'Clave revocada')}>Revocar</Boton>
                  ) : null}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Seccion>
      <Modal titulo="Tu clave nueva" abierto={!!nueva} onCerrar={() => setNueva(null)} pie={<Boton variante="primario" onClick={() => setNueva(null)}>Ya la guardé</Boton>}>
        <p className="texto-modal">Cópiala ahora: <b>no se vuelve a mostrar</b>. Pégala en CONECTAR-CRM (no en el chat ni en WhatsApp). Si la pierdes, revócala y crea otra.</p>
        <div className="clave-grande">{nueva}</div>
        <Copiar texto={nueva ?? ''} etiqueta="Copiar clave" />
      </Modal>
    </>
  );
}

function Marca() {
  const perfil = usePerfil();
  const datos = useDatos(async () => (await leer<{ nombre_marca: string }>(sb.from('ajustes').select('nombre_marca')))[0], []);
  const [nombre, setNombre] = useState('');
  const accion = useAccion();
  useEffect(() => { if (datos.datos) setNombre(datos.datos.nombre_marca); }, [datos.datos]);
  return (
    <Seccion titulo="Marca">
      <div className="rejilla">
        <Entrada etiqueta="Nombre que se ve en el CRM" value={nombre} onChange={(e) => setNombre(e.target.value)} ancho="medio" disabled={!esAdmin(perfil)} />
        {esAdmin(perfil) ? <Boton variante="primario" ocupado={accion.ocupado} onClick={() => accion.correr(async () => { await rpc('fn_guardar_ajustes', { p_nombre_marca: nombre }); window.location.reload(); }, 'Guardado')}>Guardar</Boton> : null}
      </div>
      <p className="ayuda">Hora de {HORA_DE} ({CLIENTE.zona_horaria}). Moneda: {CLIENTE.moneda}. Son fijas.</p>
    </Seccion>
  );
}

interface AvisoCalendly { id: number; evento: string; invitado_uri: string | null; resultado: string | null; error: string | null; recibido_el: string; payload: { name?: string; email?: string } }

function Calendly() {
  const avisos = useDatos(() => leer<AvisoCalendly>(sb.from('calendly_eventos').select('id, evento, invitado_uri, resultado, error, recibido_el, payload').order('id', { ascending: false }).limit(30)), []);
  const url = `${URL_SUPABASE}/functions/v1/${conModulo('calcom') ? 'calcom' : 'calendly'}`;
  return (
    <>
      {conModulo('calcom') ? (
        <Seccion titulo="Cal.com">
          <p>Cada reserva, reprogramación o cancelación entra sola cuando Cal.com está conectado. Mientras tanto, las llamadas se cargan a mano en <a href="#/llamadas">Llamadas → Agendar</a>.</p>
          <ol className="pasos">
            <li>En Cal.com: Settings → Developer → Webhooks → New. Pega esta dirección y deja solo <b>Booking Created</b>, <b>Booking Rescheduled</b> y <b>Booking Cancelled</b>:<br /><code>{url}</code> <Copiar texto={url} /></li>
            <li>En «Secret» escribe una clave larga inventada. Quien mantiene el CRM guarda la misma como secreto <code>CALCOM_WEBHOOK_SECRET</code>.</li>
            <li>Haz una reserva de prueba y mira que aparezca abajo.</li>
          </ol>
          <p className="ayuda">Tip: agrega en tu evento de Cal.com las preguntas «¿Cuál es tu Instagram?» y «¿Tu WhatsApp?»: el CRM las lee y completa el contacto.</p>
        </Seccion>
      ) : <Seccion titulo="Calendly">
        <p>Cada reserva, reprogramación o cancelación entra sola. Mientras no esté conectado, las llamadas se cargan a mano en <a href="#/llamadas">Llamadas → Agendar</a>.</p>
        <ol className="pasos">
          <li>En Calendly: Integraciones → API y webhooks → crea un token personal. Es como una contraseña: no lo pegues en ningún chat.</li>
          <li>Quien mantiene el CRM corre <code>node scripts/conectar-calendly.mjs produccion</code> y pega ahí el token, que no se ve ni se guarda. Los avisos llegan a <code>{url}</code>.</li>
          <li>Haz una reserva de prueba y mira que aparezca abajo.</li>
        </ol>
        <p className="ayuda">Tip: agrega en tu evento de Calendly las preguntas «¿Cuál es tu Instagram?» y «¿Tu WhatsApp?»: el CRM las lee y completa el contacto.</p>
      </Seccion>}
      <Seccion titulo="Últimos avisos recibidos">
        <Fallo error={avisos.error} recargar={avisos.recargar} />
        {!avisos.datos?.length ? <Vacio>Todavía no llegó ningún aviso de {AGENDA}.</Vacio> : (
          <table className="tabla fichas" role="table"><thead><tr><th>Recibido</th><th>Evento</th><th>Persona</th><th>Resultado</th></tr></thead>
            <tbody>{avisos.datos.map((a) => (
              <tr key={a.id}><Celda t="Recibido">{fechaHora(a.recibido_el)}</Celda><Celda t="Evento">{a.evento}</Celda><Celda lugar="titulo">{a.payload?.name ?? '—'}<br /><small className="tenue">{a.payload?.email}</small></Celda>
                <Celda t="Resultado">{a.error ? <Etiqueta tono="rojo">{a.error}</Etiqueta> : <small>{a.resultado}</small>}</Celda></tr>
            ))}</tbody></table>
        )}
      </Seccion>
    </>
  );
}

interface Cambio { id: number; tabla: string; registro_id: string | null; accion: string; antes: Record<string, unknown> | null; despues: Record<string, unknown> | null; autor_id: string | null; via: string; ocurrido_el: string }

function Historial() {
  const equipo = useEquipo();
  const [tabla, setTabla] = useState('');
  const datos = useDatos(() => {
    let c = sb.from('auditoria').select('*').order('id', { ascending: false }).limit(200);
    if (tabla) c = c.eq('tabla', tabla);
    return leer<Cambio>(c);
  }, [tabla]);
  const nombre = (id: string | null) => (id ? equipo.datos?.find((p) => p.id === id)?.nombre ?? 'otro' : 'sistema');
  const cambios = (c: Cambio) => {
    if (c.accion !== 'update' || !c.antes || !c.despues) return c.accion === 'insert' ? 'creado' : c.accion === 'delete' ? 'borrado' : c.accion;
    return Object.keys(c.despues).filter((k) => JSON.stringify(c.antes![k]) !== JSON.stringify(c.despues![k]) && !/_el$|^actualizado/.test(k))
      .map((k) => `${k}: ${JSON.stringify(c.antes![k])} → ${JSON.stringify(c.despues![k])}`).join(' · ') || 'actualizado';
  };
  return (
    <Seccion titulo="Historial de cambios" acciones={
      <select value={tabla} onChange={(e) => setTabla(e.target.value)} aria-label="Filtrar tabla">
        <option value="">Todo</option>
        {['ventas', 'cobros', 'reembolsos', 'llamadas', 'contactos', 'reglas_comision', 'perfiles', 'meses_cerrados', 'claves_conector'].map((t) => <option key={t} value={t}>{t}</option>)}
      </select>}>
      <Fallo error={datos.error} recargar={datos.recargar} />
      {!datos.datos ? <Cargando /> : !datos.datos.length ? <Vacio>Sin cambios.</Vacio> : (
        <div className="tabla-envoltura">
          <table className="tabla fichas" role="table">
            <thead><tr><th>Cuándo</th><th>Quién</th><th>Vía</th><th>Qué</th><th>Cambio</th></tr></thead>
            <tbody>{datos.datos.map((c) => (
              <tr key={c.id}><Celda t="Cuándo">{fechaHora(c.ocurrido_el)}</Celda><Celda t="Quién">{nombre(c.autor_id)}</Celda><Celda t="Vía">{c.via}</Celda><Celda lugar="titulo">{c.tabla}</Celda><Celda t="Cambio" className="cambio">{cambios(c)}</Celda></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Seccion>
  );
}

interface ReglaPuntos { si?: string; desde?: number; puntos: number }
interface ScoringCfg {
  niveles?: { A: number; B: number; C: number };
  preguntas?: { nombre: string; pregunta: string; capa: 'calificacion' | 'intencion'; reglas?: ReglaPuntos[]; montos?: ReglaPuntos[]; largo?: ReglaPuntos[] }[];
  puertas?: { pregunta: string; si?: string; largo_menor?: number; maximo: Nivel; motivo: string; mensaje?: string }[];
  banderas?: { pregunta: string; si?: string; largo_menor?: number; texto: string; mensaje?: string }[];
}

/** Las reglas vigentes del scoring, explicadas. Se cambian con Claude Code (fn_guardar_reglas_leads), no desde aquí. */
function Scoring() {
  const datos = useDatos(async () => (await leer<{ scoring: ScoringCfg; patron_pagado: string; actualizado_el: string }>(sb.from('reglas_leads').select('scoring, patron_pagado, actualizado_el')))[0] ?? null, []);
  if (datos.cargando && !datos.datos) return <Cargando />;
  if (datos.error) return <Fallo error={datos.error} recargar={datos.recargar} />;
  const r = datos.datos;
  const s = r?.scoring ?? {};
  const pts = (n: number) => `${n > 0 ? '+' : ''}${n}`;
  // Los patrones, en palabras: «^(nada|no me afecta)[ .!]*$» → «nada / no me afecta» (el patrón real queda al pasar el mouse)
  const dice = (p?: string) => (p === '.' ? 'cualquier otra cosa'
    : (p ?? '').replace(/\[[^\]]*\][*+?]?|\\[a-z]|[\^$()?*+]/gi, '').split('|').map((x) => x.trim()).filter(Boolean).join(' / '));
  const capaNombre = (c: string) => (c === 'intencion' ? 'Intención' : 'Calificación');
  return (
    <>
      <Seccion titulo="Cómo se puntúa la aplicación">
        {!s.preguntas?.length ? <Vacio>El scoring está apagado: las aplicaciones se guardan, pero sin nivel.</Vacio> : (
          <>
            <p className="ayuda">
              Dos capas que <b>no se suman</b>: <b>calificación</b> (quién es) e <b>intención</b> (qué tan listo está). Cada una va de 0 a 10
              según lo mínimo y lo máximo que podía sacar con las preguntas que respondió. El nivel sale del promedio de las dos:{' '}
              <Etiqueta tono={NIVELES.A.tono}>{NIVELES.A.nombre}: {s.niveles?.A}+</Etiqueta>{' '}
              <Etiqueta tono={NIVELES.B.tono}>{NIVELES.B.nombre}: {s.niveles?.B}+</Etiqueta>{' '}
              <Etiqueta tono={NIVELES.C.tono}>{NIVELES.C.nombre}: {s.niveles?.C}+</Etiqueta>{' '}
              <Etiqueta tono={NIVELES.frio.tono}>{NIVELES.frio.nombre}: menos de {s.niveles?.C}</Etiqueta>
            </p>
            <p className="ayuda">En cada pregunta gana la <b>primera regla que calza</b>; si ninguna calza, cuentan los montos escritos y después el largo de la respuesta. Si nada calza, suma 0.</p>
            <div className="tabla-envoltura">
              <table className="tabla fichas" role="table">
                <thead><tr><th>Pregunta</th><th>Capa</th><th>Puntos</th></tr></thead>
                <tbody>
                  {s.preguntas.map((q) => (
                    <tr key={q.nombre}>
                      <td className="ficha-titulo"><strong>{q.nombre}</strong><br /><small className="tenue" title={q.pregunta}>preguntas que contienen: {dice(q.pregunta)}</small></td>
                      <Celda lugar="lado">{capaNombre(q.capa)}</Celda>
                      <td>
                        {(q.reglas ?? []).map((x, i) => <div key={`r${i}`} title={x.si}>{pts(x.puntos)} si dice «{dice(x.si)}»</div>)}
                        {(q.montos ?? []).map((x, i) => <div key={`m${i}`}>{pts(x.puntos)} si escribe un monto desde {x.desde?.toLocaleString('es')}</div>)}
                        {(q.largo ?? []).map((x, i) => <div key={`l${i}`}>{pts(x.puntos)} si responde con {x.desde} caracteres o más</div>)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {s.puertas?.length ? <>
              <h3>Puertas (bajan el nivel aunque el puntaje dé más)</h3>
              <ul>{s.puertas.map((x) => <li key={x.motivo}><b>{x.motivo}</b>: máximo {NIVELES[x.maximo]?.nombre ?? x.maximo} <small className="tenue">({x.si ? `si dice «${dice(x.si)}»` : `si responde con menos de ${x.largo_menor} caracteres`})</small>{x.mensaje ? <><br /><small>✉️ {x.mensaje}</small></> : null}</li>)}</ul>
            </> : null}
            {s.banderas?.length ? <>
              <h3>Banderas (avisan, no cambian el nivel)</h3>
              <ul>{s.banderas.map((x) => <li key={x.texto}>🚩 <b>{x.texto}</b> <small className="tenue">({x.si ? `si dice «${dice(x.si)}»` : `si responde con menos de ${x.largo_menor} caracteres`})</small>{x.mensaje ? <><br /><small>✉️ {x.mensaje}</small></> : null}</li>)}</ul>
            </> : null}
          </>
        )}
      </Seccion>
      <Seccion titulo="Atribución">
        <p className="ayuda">Un contacto cuenta como <b>pagado</b> si sus UTM calzan con <code>{r?.patron_pagado}</code>; con otros UTM es <b>orgánico</b>, y sin UTM queda <b>SIN DATO</b>. En los anuncios, pon <code>utm_medium=paid</code> en el link de la agenda para que no haya dudas.</p>
      </Seccion>
      <p className="ayuda">Para cambiar estas reglas, pídeselo a Claude Code con tu clave del conector (función <code>fn_guardar_reglas_leads</code>): las revisa y vuelve a calcular todas las aplicaciones.{r ? <> Última actualización: {fechaHora(r.actualizado_el)}.</> : null}</p>
    </>
  );
}

type P = 'usuarios' | 'comision' | 'claude' | 'marca' | 'calendly' | 'scoring' | 'historial';

export default function Ajustes({ pestana }: { pestana?: string }) {
  const avisar = useAvisar();
  const perfil = usePerfil();
  const visibles = ([['usuarios', 'Usuarios y roles'], ['comision', 'Comisión'], ['claude', 'Claude Code'], ['marca', 'Marca'],
    ['calendly', AGENDA], ['scoring', 'Scoring'], ['historial', 'Historial']] as [P, string][])
    .filter(([v]) => (v === 'calendly' ? esAdmin(perfil) : v === 'historial' ? vePlata(perfil) : true));
  const p = visibles.some(([v]) => v === pestana) ? (pestana as P) : 'usuarios';
  useEffect(() => { if (!URL_SUPABASE) avisar('Falta configurar Supabase', 'error'); }, [avisar]);
  return (
    <>
      <Encabezado titulo="Ajustes" />
      <Pestanas principal valor={p} onCambio={(v) => ir(`ajustes/${v}`)} opciones={visibles} />
      {p === 'usuarios' ? <Usuarios /> : p === 'comision' ? <Comision /> : p === 'claude' ? <ClaudeCode /> : p === 'marca' ? <Marca /> : p === 'calendly' ? <Calendly /> : p === 'scoring' ? <Scoring /> : <Historial />}
    </>
  );
}
