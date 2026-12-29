// Ventanas de trabajo que se usan desde varias páginas.
import { useEffect, useState } from 'react';
import {
  aInputLocal, deInputLocal, ETAPAS, fecha, fechaHora, hoyLocal, leer, MEDIOS, OBJECIONES, rpc, sb, subirComprobante, dinero, type EstadoLlamada, type Medio, type Perfil, type Resultado, CLIENTE, HORA_DE, SIMBOLO, PASO_MONTO, MEDIO_INICIAL, permisosDeRol, puedeCobrar,
} from './lib';
import { guardarResultado, noCalificaVieja, notaGuardada, preguntas, respuestaGuardada, RESPUESTAS, type Respuesta } from './resultado';
import { Area, Boton, Campo, Entrada, Etiqueta, Modal, Selector, useAccion, useEquipo, usePerfil } from './ui';

export interface ContactoMin { id: string; nombre: string; instagram: string | null; telefono: string | null; etapa: keyof typeof ETAPAS }
export interface LlamadaV {
  id: string; contacto_id: string; contacto_nombre: string; instagram: string | null; telefono: string | null; email: string | null;
  contacto_etapa: keyof typeof ETAPAS; inicio: string; duracion_min: number; estado: EstadoLlamada; resultado: Resultado | null;
  agendada_el: string; closer_id: string | null; closer_nombre: string | null; setter_id: string | null; setter_nombre: string | null; fuente: 'manual' | 'calendly';
  nota_agenda: string | null; calificado: boolean | null; objecion_principal: string | null; grabacion_url: string | null;
  sena: number | null; nota_resultado: string | null; reagendada_a: string | null; reagendada_de: string | null;
  dia_local: string; tiene_venta: boolean; zona_lead: string | null;
}
export interface CobroV {
  id: string; venta_id: string; n_cuota: number; monto: number; vence_el: string; estado: 'pendiente' | 'pagado' | 'anulado';
  pagado_el: string | null; medio: Medio | null; referencia: string | null; nota: string | null; contacto_id: string;
  contacto_nombre: string; telefono: string | null; servicio: string; venta_estado: string; n_cuotas: number;
  en_mora: boolean; dias_mora: number | null; n_comprobantes: number;
}

const limpiar = (t: string) => t.replace(/[,()%*\\]/g, ' ').trim();

// ---------------------------------------------------------------- buscar o crear contacto
export function BuscarContacto({ elegido, onElegir }: { elegido: ContactoMin | null; onElegir: (c: ContactoMin | null) => void }) {
  const [texto, setTexto] = useState('');
  const [lista, setLista] = useState<ContactoMin[]>([]);
  const [creando, setCreando] = useState(false);
  useEffect(() => {
    const t = limpiar(texto);
    if (t.length < 2) { setLista([]); return; }
    const espera = setTimeout(async () => {
      const filas = await leer<ContactoMin>(sb.from('contactos').select('id, nombre, instagram, telefono, etapa')
        .or(`nombre.ilike.%${t}%,instagram.ilike.%${t.replace(/^@/, '')}%,telefono.ilike.%${t.replace(/\D/g, '') || t}%,email.ilike.%${t}%`).limit(8));
      setLista(filas);
    }, 200);
    return () => clearTimeout(espera);
  }, [texto]);
  if (elegido) {
    return (
      <div className="elegido">
        <div><strong>{elegido.nombre}</strong> {elegido.instagram ? <span className="tenue">@{elegido.instagram}</span> : null} <Etiqueta>{ETAPAS[elegido.etapa]}</Etiqueta></div>
        <Boton variante="fantasma" onClick={() => onElegir(null)}>Cambiar</Boton>
      </div>
    );
  }
  return (
    <div className="buscador">
      <Campo etiqueta="Contacto" ancho="completo" ayuda="Busca por nombre, Instagram, WhatsApp o correo.">
        {(id) => <input id={id} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ej.: Ana, @ana.viaja o 987…" autoComplete="off" />}
      </Campo>
      {lista.length ? (
        <ul className="sugerencias" role="listbox">
          {lista.map((c) => (
            <li key={c.id}><button type="button" onClick={() => onElegir(c)}>
              <strong>{c.nombre}</strong> {c.instagram ? <span className="tenue">@{c.instagram}</span> : null} <span className="tenue">{ETAPAS[c.etapa]}</span>
            </button></li>
          ))}
        </ul>
      ) : null}
      {texto.trim().length >= 2 ? <Boton variante="fantasma" onClick={() => setCreando(true)}>+ Crear contacto «{texto.trim()}»</Boton> : null}
      <ModalContacto abierto={creando} nombreInicial={texto.trim()} onCerrar={() => setCreando(false)} alCrear={(c) => { setCreando(false); onElegir(c); }} />
    </div>
  );
}

export function ModalContacto(props: { abierto: boolean; onCerrar: () => void; alCrear: (c: ContactoMin) => void; nombreInicial?: string }) {
  // Se monta al abrir: el formulario arranca ya con el nombre buscado (sin efectos que lo pisen).
  return props.abierto ? <FormContacto {...props} /> : null;
}

function FormContacto({ onCerrar, alCrear, nombreInicial = '' }: { onCerrar: () => void; alCrear: (c: ContactoMin) => void; nombreInicial?: string }) {
  const arroba = nombreInicial.startsWith('@');
  const vacio = { nombre: arroba ? '' : nombreInicial, instagram: arroba ? nombreInicial : '', telefono: '', email: '', interes: '', etapa: 'conversacion', notas: '' };
  const [f, setF] = useState(vacio);
  const { ocupado, correr } = useAccion();
  const cambiar = (k: keyof typeof vacio) => (e: { target: { value: string } }) => { const v = e.target.value; setF((x) => ({ ...x, [k]: v })); };
  const guardar = () => correr(async () => {
    const id = await rpc<string>('fn_crear_contacto', {
      p_nombre: f.nombre, p_instagram: f.instagram || null, p_telefono: f.telefono || null, p_email: f.email || null,
      p_interes: f.interes || null, p_etapa: f.etapa, p_notas: f.notas || null,
    });
    const [c] = await leer<ContactoMin>(sb.from('contactos').select('id, nombre, instagram, telefono, etapa').eq('id', id));
    alCrear(c);
  }, 'Contacto creado');
  return (
    <Modal titulo="Nuevo contacto" abierto onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton variante="primario" ocupado={ocupado} disabled={!f.nombre.trim()} onClick={guardar}>Crear contacto</Boton></>}>
      <div className="rejilla">
        <Entrada etiqueta="Nombre" value={f.nombre} onChange={cambiar('nombre')} ancho="completo" required />
        <Entrada etiqueta="Instagram" value={f.instagram} onChange={cambiar('instagram')} placeholder="@usuario o link" ancho="medio" />
        <Entrada etiqueta="WhatsApp" value={f.telefono} onChange={cambiar('telefono')} placeholder={CLIENTE.telefono_ejemplo} inputMode="tel" ancho="medio" />
        <Entrada etiqueta="Correo" type="email" value={f.email} onChange={cambiar('email')} ancho="medio" />
        <Entrada etiqueta={CLIENTE.interes.etiqueta} value={f.interes} onChange={cambiar('interes')} list="intereses" ancho="medio" />
        <datalist id="intereses">{CLIENTE.interes.opciones.map((x) => <option key={x} value={x} />)}</datalist>
        <Selector etiqueta="Etapa" value={f.etapa} onChange={cambiar('etapa')} opciones={[['nuevo', ETAPAS.nuevo], ['conversacion', ETAPAS.conversacion]]} ancho="medio" />
        <Area etiqueta="Notas" value={f.notas} onChange={cambiar('notas')} />
      </div>
    </Modal>
  );
}

const enUnaHora = () => {
  const d = new Date(Date.now() + 3600e3);
  d.setMinutes(0, 0, 0);
  return aInputLocal(d.toISOString());
};

// ---------------------------------------------------------------- agendar
// Las ventanas se montan al abrirse: el formulario arranca limpio y nada lo pisa mientras se escribe.
type PropsAgendar = { abierto: boolean; onCerrar: () => void; alTerminar: () => void; contacto?: ContactoMin | null };
export function ModalAgendar(props: PropsAgendar) { return props.abierto ? <FormAgendar {...props} /> : null; }

function FormAgendar({ onCerrar, alTerminar, contacto: inicial }: PropsAgendar) {
  const equipo = useEquipo();
  const [contacto, setContacto] = useState<ContactoMin | null>(inicial ?? null);
  const [inicio, setInicio] = useState(enUnaHora);
  const [duracion, setDuracion] = useState('45');
  const [nota, setNota] = useState('');
  const [closer, setCloser] = useState('');
  const [reservo, setReservo] = useState('');
  const { ocupado, correr } = useAccion();
  const dueno = equipo.datos?.find((p) => p.rol === 'dueno' && p.activo)?.id ?? '';
  const guardar = () => correr(async () => {
    const ts = deInputLocal(inicio);
    if (!ts) throw new Error('Elige la fecha y hora de la llamada.');
    await rpc('fn_agendar_llamada', {
      p_contacto_id: contacto!.id, p_inicio: ts, p_nota_agenda: nota || null, p_duracion_min: Number(duracion) || 45,
      p_closer_id: closer || dueno || null, p_agendada_el: reservo ? deInputLocal(reservo) : null,
    });
    alTerminar();
  }, 'Llamada agendada');
  return (
    <Modal titulo="Agendar llamada" abierto onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton variante="primario" ocupado={ocupado} disabled={!contacto || !inicio} onClick={guardar}>Agendar</Boton></>}>
      <div className="rejilla">
        <BuscarContacto elegido={contacto} onElegir={setContacto} />
        <Entrada etiqueta={`Fecha y hora (hora de ${HORA_DE})`} type="datetime-local" value={inicio} onChange={(e) => setInicio(e.target.value)} ancho="medio" required />
        <Selector etiqueta="Duración" value={duracion} onChange={(e) => setDuracion(e.target.value)} ancho="medio"
          opciones={[['15', '15 min'], ['30', '30 min'], ['45', '45 min'], ['60', '1 hora'], ['90', '1 h 30']]} />
        <Selector etiqueta="Closer" value={closer || dueno} onChange={(e) => setCloser(e.target.value)} ancho="medio"
          opciones={(equipo.datos ?? []).filter((p: Perfil) => p.activo && permisosDeRol(p.rol).opera).map((p) => [p.id, p.nombre])} />
        <Entrada etiqueta="Cuándo reservó (opcional)" type="datetime-local" value={reservo} onChange={(e) => setReservo(e.target.value)} ancho="medio"
          ayuda="Si cargas una reserva vieja. Vacío = ahora." />
        <Area etiqueta="Nota para la llamada" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Qué busca, dudas, cómo llegó…" />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- resultado
type PropsResultado = { llamada: LlamadaV | null; onCerrar: () => void; alTerminar: (ll: LlamadaV, resultado: Resultado | null, sena: number | null) => void };
export function ModalResultado(props: PropsResultado) {
  return props.llamada ? <FormResultado key={props.llamada.id} {...props} llamada={props.llamada} /> : null;
}

function FormResultado({ llamada, onCerrar, alTerminar }: PropsResultado & { llamada: LlamadaV }) {
  const registraVentas = puedeCobrar(usePerfil());
  // Una sola pregunta y nada marcado de antemano: guardar sin mirar no puede anotar algo que no pasó.
  const [respuesta, setRespuesta] = useState<Respuesta | null>(() => respuestaGuardada(llamada));
  const [califica, setCalifica] = useState(llamada.calificado !== false || respuestaGuardada(llamada) === 'no_califica');
  const [objecion, setObjecion] = useState(llamada.objecion_principal ?? '');
  const [otra, setOtra] = useState(!!llamada.objecion_principal && !OBJECIONES.includes(llamada.objecion_principal));
  const [grabacion, setGrabacion] = useState(llamada.grabacion_url ?? '');
  const [sena, setSena] = useState(llamada.sena ? String(llamada.sena) : '');
  const [nota, setNota] = useState(() => notaGuardada(llamada).nota);
  const [motivo, setMotivo] = useState(() => notaGuardada(llamada).motivo);
  const { ocupado, correr } = useAccion();
  const ve = preguntas(respuesta, llamada);
  const guardar = () => correr(async () => {
    if (!respuesta) throw new Error('Elige qué pasó en la llamada.');
    const g = guardarResultado(llamada.id, { respuesta, califica, objecion, sena, grabacion, nota, motivo }, llamada);
    await rpc(g.fn, g.datos);
    alTerminar(llamada, g.resultado, g.sena);
  }, 'Resultado guardado');
  return (
    <Modal titulo={`¿Cómo fue con ${llamada.contacto_nombre}?`} abierto onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton variante="primario" ocupado={ocupado} disabled={!respuesta} onClick={guardar}>
        {!respuesta ? 'Elige qué pasó' : respuesta === 'compro' && registraVentas ? 'Guardar y registrar la venta' : 'Guardar'}</Boton></>}>
      <p className="tenue bajada">{fechaHora(llamada.inicio)}, {llamada.duracion_min} min{llamada.closer_nombre ? ` con ${llamada.closer_nombre}` : ''}</p>
      {noCalificaVieja(llamada) ? <p className="ayuda">Está guardada como «No califica», pero cuenta como que asistió. Si no llegó a la llamada, elige «No califica». Si llegó, elige «No compró» y marca que no calificaba.</p> : null}
      <div className="respuestas" role="radiogroup" aria-label="Qué pasó en la llamada">
        {(Object.keys(RESPUESTAS) as Respuesta[]).map((r) => (
          <label key={r} className={`opcion ${respuesta === r ? 'elegida' : ''}`}><input type="radio" name="respuesta" checked={respuesta === r} onChange={() => setRespuesta(r)} />{RESPUESTAS[r].texto}</label>
        ))}
      </div>
      {ve.objecion ? (
        <fieldset className="grupo-campo">
          <legend>¿Qué lo frenó?</legend>
          <div className="opciones">
            {OBJECIONES.map((o) => (
              <button key={o} type="button" className={`opcion ${!otra && objecion === o ? 'elegida' : ''}`} aria-pressed={!otra && objecion === o}
                onClick={() => { setObjecion(!otra && objecion === o ? '' : o); setOtra(false); }}>{o}</button>
            ))}
            <button type="button" className={`opcion ${otra ? 'elegida' : ''}`} aria-pressed={otra} onClick={() => { setOtra(!otra); setObjecion(''); }}>Otra</button>
          </div>
          {otra ? <Entrada etiqueta="Con sus palabras" value={objecion} onChange={(e) => setObjecion(e.target.value)} autoFocus ancho="completo" /> : null}
        </fieldset>
      ) : null}
      {ve.califica ? (
        <fieldset className="grupo-campo">
          <legend>¿Calificaba?</legend>
          <div className="opciones">
            {([[true, 'Sí'], [false, 'No']] as const).map(([v, t]) => (
              <label key={t} className={`opcion ${califica === v ? 'elegida' : ''}`}><input type="radio" name="califica" checked={califica === v} onChange={() => setCalifica(v)} />{t}</label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {respuesta ? (
        <div className="rejilla">
          {ve.sena ? <Entrada etiqueta={`Seña (${SIMBOLO}), si dejó`} type="number" inputMode="decimal" min="0" step={PASO_MONTO} value={sena} onChange={(e) => setSena(e.target.value)} ancho="completo"
            ayuda="Lo que dejó para separar. Se registra como pago al crear la venta." /> : null}
          {ve.grabacion ? <Entrada etiqueta="Link de la grabación (Fathom)" type="url" value={grabacion} onChange={(e) => setGrabacion(e.target.value)} placeholder="https://fathom.video/share/…" ancho="completo" /> : null}
          {ve.nota ? <Area etiqueta="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} /> : null}
          {ve.motivo ? <Area etiqueta="¿Por qué no califica?" value={motivo} onChange={(e) => setMotivo(e.target.value)} required
            ayuda="Es para quien se descalificó antes de la llamada: no cuenta como llamada. Si llegó a la llamada, elige «No compró» y marca que no calificaba." /> : null}
        </div>
      ) : null}
    </Modal>
  );
}

// ---------------------------------------------------------------- reagendar
type PropsReagendar = { llamada: LlamadaV | null; onCerrar: () => void; alTerminar: () => void };
export function ModalReagendar(props: PropsReagendar) {
  return props.llamada ? <FormReagendar key={props.llamada.id} {...props} llamada={props.llamada} /> : null;
}

function FormReagendar({ llamada, onCerrar, alTerminar }: PropsReagendar & { llamada: LlamadaV }) {
  const [inicio, setInicio] = useState(enUnaHora);
  const [nota, setNota] = useState('');
  const { ocupado, correr } = useAccion();
  const guardar = () => correr(async () => {
    const ts = deInputLocal(inicio);
    if (!ts) throw new Error('Elige la nueva fecha y hora.');
    await rpc('fn_reagendar_llamada', { p_llamada_id: llamada.id, p_nuevo_inicio: ts, p_nota: nota || null });
    alTerminar();
  }, 'Llamada reagendada');
  return (
    <Modal titulo={`Reagendar a ${llamada.contacto_nombre}`} abierto onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton variante="primario" ocupado={ocupado} onClick={guardar}>Reagendar</Boton></>}>
      <p className="tenue">Estaba para el {fechaHora(llamada.inicio)}.</p>
      <div className="rejilla">
        <Entrada etiqueta={`Nueva fecha y hora (hora de ${HORA_DE})`} type="datetime-local" value={inicio} onChange={(e) => setInicio(e.target.value)} ancho="completo" />
        <Area etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- registrar pago
type PropsCobro = { cobro: CobroV | null; onCerrar: () => void; alTerminar: () => void };
export function ModalPago(props: PropsCobro) {
  return props.cobro ? <FormPago key={props.cobro.id} {...props} cobro={props.cobro} /> : null;
}

function FormPago({ cobro, onCerrar, alTerminar }: PropsCobro & { cobro: CobroV }) {
  const [fechaPago, setFechaPago] = useState(hoyLocal);
  const [medio, setMedio] = useState<Medio>(MEDIO_INICIAL);
  const [referencia, setReferencia] = useState('');
  const [monto, setMonto] = useState(String(cobro.monto));
  const [nota, setNota] = useState('');
  const [archivo, setArchivo] = useState<File | null>(null);
  const { ocupado, correr } = useAccion();
  const parcial = Number(monto) > 0 && Number(monto) < Number(cobro.monto);
  const guardar = () => correr(async () => {
    await rpc('fn_registrar_pago', {
      p_cobro_id: cobro.id, p_medio: medio, p_pagado_el: fechaPago, p_referencia: referencia || null, p_nota: nota || null,
      p_monto: Number(monto) !== Number(cobro.monto) ? Number(monto) : null,
    });
    if (archivo) await subirComprobante(cobro.id, archivo);
    alTerminar();
  }, 'Pago registrado');
  return (
    <Modal titulo={`Registrar pago de ${cobro.contacto_nombre}`} abierto onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton variante="primario" ocupado={ocupado} onClick={guardar}>Registrar {dinero(monto || 0)}</Boton></>}>
      <p className="tenue">Cuota {cobro.n_cuota} de {cobro.n_cuotas}, {dinero(cobro.monto)}. Vence el {fecha(cobro.vence_el)}. {cobro.servicio}.</p>
      <div className="rejilla">
        <Entrada etiqueta={`Monto recibido (${SIMBOLO})`} type="number" min={PASO_MONTO} step={PASO_MONTO} value={monto} onChange={(e) => setMonto(e.target.value)} ancho="medio"
          ayuda={parcial ? `Pago parcial: queda un saldo de ${dinero(Number(cobro.monto) - Number(monto))} como cuota nueva.` : 'Si pagó menos, escribe lo que pagó.'} />
        <Entrada etiqueta="Fecha del pago" type="date" max={hoyLocal()} value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} ancho="medio" />
        <Selector etiqueta="Medio" value={medio} onChange={(e) => setMedio(e.target.value as Medio)} opciones={Object.entries(MEDIOS) as [string, string][]} ancho="medio" />
        <Entrada etiqueta="N.º de operación" value={referencia} onChange={(e) => setReferencia(e.target.value)} ancho="medio" />
        <Campo etiqueta="Foto del comprobante" ancho="completo" ayuda="JPG, PNG o PDF hasta 10 MB. Desde el celular puedes tomar la foto.">
          {(id) => <input id={id} type="file" accept="image/*,application/pdf" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />}
        </Campo>
        <Area etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} />
      </div>
    </Modal>
  );
}

export function ModalComprobante(props: PropsCobro) {
  return props.cobro ? <FormComprobante key={props.cobro.id} {...props} cobro={props.cobro} /> : null;
}

function FormComprobante({ cobro, onCerrar, alTerminar }: PropsCobro & { cobro: CobroV }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [nota, setNota] = useState('');
  const { ocupado, correr } = useAccion();
  return (
    <Modal titulo={`Subir comprobante de la cuota ${cobro.n_cuota}`} abierto onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton variante="primario" ocupado={ocupado} disabled={!archivo}
        onClick={() => correr(async () => { await subirComprobante(cobro.id, archivo!, nota); alTerminar(); }, 'Comprobante subido')}>Subir</Boton></>}>
      <div className="rejilla">
        <Campo etiqueta="Archivo" ancho="completo" ayuda="JPG, PNG o PDF hasta 10 MB.">
          {(id) => <input id={id} type="file" accept="image/*,application/pdf" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />}
        </Campo>
        <Area etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} />
      </div>
    </Modal>
  );
}
