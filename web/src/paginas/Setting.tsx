// El embudo de setting, dos veces: lo que pasó este mes y lo que tendría que pasar para cobrar la cifra que se escriba.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { CLIENTE, dinero, num, pct, redondear, SIMBOLO } from '../lib';
import { Entrada, usePerfil } from '../ui';
import type { DatosEmbudo } from '../embudo';
import { embudoIdeal, embudoReal, FASES, leerMonto, leerPct, type Fase } from '../setting';
import type { Plata } from './Caja';

type Campo = 'cash' | 'ticket' | 'show_up' | 'tasa_cierre';
type Escrito = Partial<Record<Campo, string>>;

/** Lo que escribió esta persona, en este navegador. Si el navegador no deja guardar, el embudo funciona igual y solo no se acuerda. */
function useEscrito(clave: string) {
  const [escrito, setEscrito] = useState<Escrito>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(clave) ?? '{}');
      return Object.fromEntries((['cash', 'ticket', 'show_up', 'tasa_cierre'] as Campo[]).filter((k) => typeof v?.[k] === 'string').map((k) => [k, v[k]]));
    } catch { return {}; }
  });
  const escribir = (k: Campo, v: string | undefined) => {
    const nuevo = { ...escrito, [k]: v };
    setEscrito(nuevo);
    try { localStorage.setItem(clave, JSON.stringify(nuevo)); } catch { /* solo no se acuerda */ }
  };
  return [escrito, escribir] as const;
}

const signo = (n: number) => (n < 0 ? '−' : '+');

/** Una fase: el nombre y cuánta gente, la barra, y a la derecha la tasa. La barra se angosta hacia la de la fase que sigue. */
function Fila({ n, titulo, valor, ancho, sigue, ayuda, children }: { n: number; titulo: string; valor: string; ancho: number; sigue: number | null; ayuda?: string; children: ReactNode }) {
  return (
    <li className="fase" title={ayuda}>
      <span className="fase-nombre"><span><i>{n}</i> {titulo}</span><strong className={valor === 'SIN DATO' ? 'sin-dato' : ''}>{valor}</strong></span>
      <span className={`fase-barra ${sigue === null ? 'ultima' : ''}`} aria-hidden style={{ '--ancho': `${ancho * 100}%`, '--sigue': `${(sigue ?? 0) * 100}%` } as CSSProperties}><i /></span>
      <span className="fase-tasa">{children}</span>
    </li>
  );
}

/** «45 %» y debajo «Objetivo 50 % · −5 pts»: verde si llega al estándar y ámbar si no. El signo lo dice también sin el color. */
function TasaReal({ f, antes }: { f: Fase; antes?: Fase }) {
  if (!antes) return <small>Aquí empieza</small>;
  if (f.alReves) return <small className="ambar">Más gente que en {antes.titulo}: revisa el conteo</small>;
  return <>
    <strong className={f.pts === null ? 'sin-dato' : f.pts < 0 ? 'ambar' : 'verde'}>{pct(f.tasa)}</strong>
    <small>Objetivo {pct(f.objetivo)}{f.pts === null ? null : <><span className="fase-punto"> · </span><b className={f.pts < 0 ? 'ambar' : 'verde'}>{signo(f.pts)}{num(Math.abs(f.pts))} pts</b></>}</small>
  </>;
}

/** Lo que sigue después de la agenda: quién asistió, quién compró y cuánto se cobró. */
function Final({ filas }: { filas: [string, string, ReactNode?][] }) {
  return <dl className="setting-final">{filas.map(([t, v, d]) => <div key={t}><dt>{t}</dt><dd>{v}{d ? <small>{d}</small> : null}</dd></div>)}</dl>;
}

export function EmbudoSetting({ e, plata }: { e: DatosEmbudo; plata: Plata | null }) {
  const perfil = usePerfil();
  const [escrito, escribir] = useEscrito(`crm-${CLIENTE.slug}-setting-${perfil.id}`);

  // Lo que no se escribió sale del objetivo de este CRM y, si no hay, de lo que está pasando este mes. Quien no ve la plata pone el ticket a mano.
  const enPct = (n: number | null | undefined) => (n ? num(Math.round(n * 1000) / 10) : '');
  const sugerido = {
    cash: ['', ''],
    ticket: plata?.ticket_medio ? [num(redondear(Number(plata.ticket_medio))), 'El de este mes.'] : ['', 'Lo que se cobra por venta.'],
    show_up: CLIENTE.metas?.show_up ? [enPct(CLIENTE.metas.show_up), 'Tu objetivo.'] : e.show_rate ? [enPct(e.show_rate), 'El de este mes.'] : ['', 'Cuántos de los agendados asisten.'],
    tasa_cierre: CLIENTE.metas?.tasa_cierre ? [enPct(CLIENTE.metas.tasa_cierre), 'Tu objetivo.'] : e.cierre_sobre_asistencias ? [enPct(e.cierre_sobre_asistencias), 'La de este mes.'] : ['', 'Cuántos de los que asisten compran.'],
  } satisfies Record<Campo, [string, string]>;
  const texto = (k: Campo) => escrito[k] ?? sugerido[k][0];
  const [cash, ticket, show_up, tasa_cierre] = [leerMonto(texto('cash')), leerMonto(texto('ticket')), leerPct(texto('show_up')), leerPct(texto('tasa_cierre'))];
  const valores = { cash, ticket, show_up, tasa_cierre };
  const campo = (k: Campo, etiqueta: string, ejemplo: string) => {
    const mal = texto(k).trim() !== '' && valores[k] === null;
    const enTasa = k === 'show_up' || k === 'tasa_cierre';
    return <Entrada etiqueta={etiqueta} inputMode={k === 'cash' ? 'text' : 'decimal'} autoComplete="off" placeholder={ejemplo} value={texto(k)} aria-invalid={mal || undefined}
      onChange={(x) => escribir(k, x.target.value)} onBlur={() => { if (!texto(k).trim()) escribir(k, undefined); }}
      ayuda={mal ? <span className="ambar">{enTasa ? 'Va de 1 a 100, por ejemplo 80.' : `No entendí esa cifra. Prueba con ${num(10000)} o 10k.`}</span>
        : k === 'cash' ? 'Escribe la cifra que quieras.' : escrito[k] === undefined || !escrito[k].trim() ? sugerido[k][1] : 'Lo pusiste tú.'} />;
  };

  const real = embudoReal(e as unknown as Record<string, unknown>, CLIENTE.tasas_setting);
  const hayReal = real.some((f) => f.valor !== null);
  const mayor = Math.max(1, ...real.map((f) => f.valor ?? 0));
  const anchoReal = real.map((f) => (f.valor ?? 0) / mayor);
  const ideal = embudoIdeal(valores, CLIENTE.tasas_setting);
  // Sin una cifra, la forma ideal se ve igual: es la del estándar
  const anchoIdeal = CLIENTE.tasas_setting.reduce((xs, t) => [...xs, xs[xs.length - 1] * t], [1]);
  const faltan = (hay: number | null, hacen: number) => (hay === null ? null : hay >= hacen ? <b className="verde">Ya llegaste</b> : <>Faltan {num(hacen - hay)}</>);
  const cobrado = plata ? Number(plata.cash_neto) : null;
  const falta = ([['cash', 'el cash que quieres cobrar'], ['ticket', 'el ticket'], ['show_up', 'el show-up'], ['tasa_cierre', 'la tasa de cierre']] as [Campo, string][]).filter(([k]) => valores[k] === null).map(([, t]) => t);

  return (
    <div className="setting">
      <div className="setting-meta">
        {campo('cash', `Cash collected que quieres en el mes (${SIMBOLO})`, `Por ejemplo, ${num(10000)}`)}
        {campo('ticket', `Ticket (${SIMBOLO})`, 'SIN DATO')}
        {campo('show_up', 'Show-up (%)', 'SIN DATO')}
        {campo('tasa_cierre', 'Cierre (%)', 'SIN DATO')}
      </div>
      <div className="setting-dos">
        <div className="setting-real">
          <h3>Lo real</h3>
          <p className="ayuda">{hayReal ? `Todo el equipo, en ${e.dias_reportados === 1 ? '1 día reportado' : `${num(e.dias_reportados)} días reportados`}.` : <>Nadie cargó las fases este mes. Salen del <a href="#/cierre">cierre del día</a>.</>}</p>
          <ol aria-label="Embudo real">
            {real.map((f, i) => {
              const antes = real[i - 1];
              return <Fila key={f.titulo} n={i + 1} titulo={f.titulo} valor={num(f.valor)} ancho={anchoReal[i]} sigue={anchoReal[i + 1] ?? null}
                ayuda={antes && f.tasa !== null ? `${num(f.valor)} de ${num(antes.valor)} pasaron de ${antes.titulo} a ${f.titulo}` : undefined}><TasaReal f={f} antes={antes} /></Fila>;
            })}
          </ol>
          <Final filas={[
            ['Asistencias', num(e.asistencias)], ['Cierres', num(e.cierres)],
            ...(cobrado === null ? [] : [['Cash', dinero(cobrado, true), cash ? <span className={cobrado < cash ? 'ambar' : 'verde'}>{cobrado < cash ? `Faltan ${dinero(redondear(cash - cobrado), true)}` : `${dinero(redondear(cobrado - cash), true)} de más`}</span> : undefined] as [string, string, ReactNode?]]),
          ]} />
        </div>
        <div className="setting-ideal">
          <h3>Lo ideal</h3>
          <p className="ayuda">{ideal ? <>La gente que hace falta para cobrar <b>{dinero(cash, true)}</b>.</> : <>Para ver cuánta gente hace falta, escribe {falta.length > 1 ? `${falta.slice(0, -1).join(', ')} y ${falta[falta.length - 1]}` : falta[0]}.</>}</p>
          <ol aria-label="Embudo ideal">
            {FASES.map(([, titulo], i) => {
              const t = CLIENTE.tasas_setting[i - 1];
              return <Fila key={titulo} n={i + 1} titulo={titulo} valor={ideal ? num(ideal.fases[i]) : '—'} ancho={ideal ? ideal.fases[i] / ideal.fases[0] : anchoIdeal[i]} sigue={i === FASES.length - 1 ? null : ideal ? ideal.fases[i + 1] / ideal.fases[0] : anchoIdeal[i + 1]}
                ayuda={i ? `${pct(t)} de ${FASES[i - 1][1]} debería pasar a ${titulo}` : undefined}>
                {i ? <strong>{pct(t)}</strong> : null}
                {ideal ? <small>{faltan(real[i].valor, ideal.fases[i])}</small> : i ? null : <small>Aquí empieza</small>}
              </Fila>;
            })}
          </ol>
          <Final filas={[['Asistencias', ideal ? num(ideal.asistencias) : '—'], ['Cierres', ideal ? num(ideal.cierres) : '—'], ...(plata || ideal ? [['Cash', ideal ? dinero(cash, true) : '—'] as [string, string]] : [])]} />
        </div>
      </div>
      <p className="ayuda">
        Cada porcentaje dice cuántos pasaron de la fase anterior. Para que sea cierto, en el cierre del día una conversación se cuenta en todas las fases a las que llegó.
        Lo ideal supone que cada venta se cobra completa en el mes: si vendes en cuotas, pon como ticket lo que cobras por venta en el mes. Lo que escribes arriba queda solo en este navegador.
      </p>
    </div>
  );
}
