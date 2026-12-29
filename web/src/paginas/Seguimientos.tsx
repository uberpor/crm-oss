import { useState } from 'react';
import { fecha, instagram, puedeOperar, RESULTADOS, rpc, whatsapp, type Resultado } from '../lib';
import { Boton, Cargando, Copiar, Encabezado, Etiqueta, Fallo, PedirMotivo, Seccion, useAccion, useDatos, usePerfil, Vacio } from '../ui';

interface ParaEnviar {
  id: string; contacto_id: string; contacto_nombre: string; telefono: string | null; instagram: string | null;
  responsable: string | null; objecion: string; mensaje_n: number; variante: string; mensaje: string; atraso: number;
  dias_desde_llamada: number;
}
interface Despedida { id: string; contacto_id: string; contacto_nombre: string; despedida_el: string; objecion: string }
interface ParaIniciar { llamada_id: string; contacto_id: string; contacto_nombre: string; dia: string; resultado: Resultado; objecion: string | null }
interface FupsHoy { hoy: string; para_enviar: ParaEnviar[]; despedidas_sin_respuesta: Despedida[]; para_iniciar: ParaIniciar[]; activos: number }

const VARIANTES: Record<string, string> = {
  chequeo: 'Chequeo', valor: 'Valor', testimonio: 'Testimonio', agenda: 'Agenda', despedida: 'Despedida',
};
const PARA_QUE: Record<string, string> = {
  chequeo: 'Retomar la conversación.',
  valor: 'Darle algo útil sobre su objeción: un video de la biblioteca de Nutrición de Leads.',
  testimonio: 'Mostrar a alguien como él o ella que lo logró, con un caso con permiso.',
  agenda: 'Volver a una llamada para resolver dudas.',
  despedida: 'Último mensaje. Si no responde, se da por perdido.',
};

type Cerrar = { id: string; estado: 'no_quiere' | 'perdido'; nombre: string } | null;

export default function Seguimientos() {
  const perfil = usePerfil();
  const opera = puedeOperar(perfil);
  const datos = useDatos(() => rpc<FupsHoy>('fn_fups_hoy'), []);
  const accion = useAccion();
  const [cerrar, setCerrar] = useState<Cerrar>(null);
  const [iniciar, setIniciar] = useState<ParaIniciar | null>(null);
  const d = datos.datos;
  const recargar = datos.recargar;
  const correr = (fn: () => Promise<unknown>, ok: string) => accion.correr(async () => { await fn(); recargar(); }, ok);
  const empezar = (p: ParaIniciar) => (p.objecion?.trim()
    ? correr(() => rpc('fn_iniciar_fup', { p_llamada_id: p.llamada_id }), 'Seguimiento iniciado')
    : setIniciar(p));

  return (
    <>
      <Encabezado titulo="Seguimientos post-call"
        sub={<>
          <span>Para quien fue a la llamada y no compró. Los 3 primeros días seguidos; después, cada 2 o 3.</span>
          {d ? <span><b>{d.activos}</b> en seguimiento</span> : null}
        </>} />
      <Fallo error={datos.error} recargar={recargar} />
      {!d ? <Cargando /> : (
        <>
          <Seccion titulo={<>Para escribir hoy <Etiqueta tono={d.para_enviar.length ? 'ambar' : 'verde'}>{d.para_enviar.length || '✓'}</Etiqueta></>}>
            {!d.para_enviar.length ? <Vacio>No hay mensajes para hoy. ✓</Vacio> : (
              <div className="lista-hoy">
                {d.para_enviar.map((f) => {
                  const wa = whatsapp(f.telefono, f.mensaje);
                  const ig = instagram(f.instagram);
                  return (
                    <div key={f.id} className="bloque">
                      <h3>
                        <a href={`#/contacto/${f.contacto_id}`}>{f.contacto_nombre}</a>{' '}
                        <Etiqueta tono="azul">{VARIANTES[f.variante] ?? f.variante}</Etiqueta>{' '}
                        <Etiqueta>mensaje {f.mensaje_n} de 8</Etiqueta>
                        {f.atraso > 0 ? <> <Etiqueta tono="rojo">{f.atraso} d de atraso</Etiqueta></> : null}
                      </h3>
                      <p className="ayuda">
                        {PARA_QUE[f.variante]} Lo frenaba: <b>{f.objecion}</b>. La llamada fue hace {f.dias_desde_llamada === 1 ? '1 día' : `${f.dias_desde_llamada} días`}
                        {f.responsable ? <> con {f.responsable}</> : null}.
                      </p>
                      <blockquote className="mensaje-base">{f.mensaje}</blockquote>
                      <div className="botonera">
                        <Copiar texto={f.mensaje} etiqueta="Copiar mensaje" />
                        {wa ? <a className="boton boton-secundario" href={wa} target="_blank" rel="noreferrer">WhatsApp</a> : null}
                        {ig ? <a className="boton boton-secundario" href={ig} target="_blank" rel="noreferrer">Instagram</a> : null}
                        {opera ? <>
                          <Boton variante="primario" ocupado={accion.ocupado}
                            onClick={() => correr(() => rpc('fn_fup_enviado', { p_fup_id: f.id }), 'Anotado: mensaje enviado')}>Enviado</Boton>
                          <Boton ocupado={accion.ocupado}
                            onClick={() => correr(() => rpc('fn_cerrar_fup', { p_fup_id: f.id, p_estado: 'respondio' }), 'Respondió: sigue la conversación')}>Respondió</Boton>
                          <Boton variante="fantasma" onClick={() => setCerrar({ id: f.id, estado: 'no_quiere', nombre: f.contacto_nombre })}>No quiere</Boton>
                        </> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="ayuda">Los textos son la base: cámbialos a tu manera. Donde dice [video] o [caso], elige uno según
              <b> su</b> objeción, no al azar.</p>
          </Seccion>

          {d.despedidas_sin_respuesta.length ? (
            <Seccion titulo={<>Despedida sin respuesta <Etiqueta tono="ambar">{d.despedidas_sin_respuesta.length}</Etiqueta></>}>
              <div className="lista-hoy">
                {d.despedidas_sin_respuesta.map((f) => (
                  <div key={f.id} className="item">
                    <span><a href={`#/contacto/${f.contacto_id}`}><strong>{f.contacto_nombre}</strong></a><small>Despedida el {fecha(f.despedida_el)}, sin respuesta</small></span>
                    {opera ? <span className="acciones">
                      <Boton ocupado={accion.ocupado}
                        onClick={() => correr(() => rpc('fn_cerrar_fup', { p_fup_id: f.id, p_estado: 'respondio' }), 'Respondió: sigue la conversación')}>Respondió</Boton>
                      <Boton variante="peligro" ocupado={accion.ocupado}
                        onClick={() => correr(() => rpc('fn_cerrar_fup', { p_fup_id: f.id, p_estado: 'perdido' }), 'Dado por perdido')}>Dar por perdido</Boton>
                    </span> : null}
                  </div>
                ))}
              </div>
            </Seccion>
          ) : null}

          <Seccion titulo={<>Llamadas sin seguimiento {d.para_iniciar.length ? <Etiqueta tono="ambar">{d.para_iniciar.length}</Etiqueta> : null}</>}>
            {!d.para_iniciar.length ? <Vacio>Todas las llamadas de los últimos 14 días que no compraron ya tienen seguimiento. ✓</Vacio> : (
              <div className="lista-hoy">
                {d.para_iniciar.map((p) => (
                  <div key={p.llamada_id} className="item">
                    <span><a href={`#/contacto/${p.contacto_id}`}><strong>{p.contacto_nombre}</strong></a>
                      <small>{RESULTADOS[p.resultado] ?? p.resultado}, llamada del {fecha(p.dia)}{p.objecion ? <>, objeción: {p.objecion}</> : <> <Etiqueta tono="ambar">falta la objeción</Etiqueta></>}</small></span>
                    {opera ? <Boton ocupado={accion.ocupado} onClick={() => empezar(p)}>Empezar seguimiento</Boton> : null}
                  </div>
                ))}
              </div>
            )}
            <p className="ayuda">Solo se hace seguimiento si la persona estaba interesada y se sabe su objeción real.</p>
          </Seccion>
        </>
      )}

      <PedirMotivo abierto={!!cerrar} onCerrar={() => setCerrar(null)} peligro
        titulo={`${cerrar?.nombre ?? ''}: no quiere seguir`} etiqueta="¿Qué dijo?" boton="Cerrar y marcar como perdido"
        texto="El seguimiento se corta y el contacto pasa a perdido con este motivo."
        alConfirmar={(motivo) => accion.correr(async () => {
          await rpc('fn_cerrar_fup', { p_fup_id: cerrar!.id, p_estado: cerrar!.estado, p_motivo: motivo });
          recargar();
        }, 'Seguimiento cerrado')} />
      <PedirMotivo abierto={!!iniciar} onCerrar={() => setIniciar(null)}
        titulo={`Seguimiento de ${iniciar?.contacto_nombre ?? ''}`} etiqueta="Objeción real" boton="Empezar seguimiento"
        texto="Escribe qué lo frenó, con sus palabras. Por ejemplo: «lo tiene que hablar con su pareja»."
        alConfirmar={(objecion) => accion.correr(async () => {
          await rpc('fn_iniciar_fup', { p_llamada_id: iniciar!.llamada_id, p_objecion: objecion });
          recargar();
        }, 'Seguimiento iniciado')} />
    </>
  );
}
