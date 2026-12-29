// Conecta Calendly con el CRM: cada reserva, reprogramación o cancelación entra sola.
//
//   node scripts/conectar-calendly.mjs pruebas
//     Ensayo SIN el Calendly real: guarda una clave nueva en el proyecto de pruebas y le manda una reserva y una
//     cancelación inventadas y firmadas. Comprueba que el CRM las registre y que rechace un aviso con firma falsa.
//
//   node scripts/conectar-calendly.mjs produccion
//     Pide el token de Calendly (el que se crea en Calendly → Integraciones → API y webhooks) OCULTO en la Terminal.
//     Con él crea el aviso (webhook) hacia el CRM, con una clave de firma nueva que guarda como secreto en Supabase.
//     El token no se guarda en ninguna parte y ninguna clave se muestra.
import { createHmac, randomBytes } from 'node:crypto';
import { entorno as datosDe, leerJson, sql } from './supabase.mjs';
import { guardarSecreto, pedirOculto, preguntar, proyectoActivo } from './terminal.mjs';

const EVENTOS = ['invitee.created', 'invitee.canceled'];
const API = 'https://api.calendly.com';
const PERMISOS = 'users:read, organizations:read, webhooks:read, webhooks:write y scheduled_events:read';

const entorno = process.argv[2];
if (!['pruebas', 'produccion'].includes(entorno)) throw new Error('Uso: node scripts/conectar-calendly.mjs pruebas|produccion');
const e = datosDe(entorno);
const MARCA = leerJson('cliente.json').marca;
const DESTINO = `https://${e.ref}.supabase.co/functions/v1/calendly`;

const revisarProyecto = () => proyectoActivo(entorno, e.ref);
const guardarClave = (clave) => guardarSecreto(e.ref, 'CALENDLY_SIGNING_KEY', clave);
const firmar = (clave, cuerpo, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', clave).update(`${t}.${cuerpo}`).digest('hex')}`;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- ensayo en pruebas
async function ensayar() {
  console.log('Ensayo en PRUEBAS, sin el Calendly real.');
  revisarProyecto();
  const clave = randomBytes(32).toString('base64url');
  guardarClave(clave);
  console.log('✔ Clave de firma nueva guardada en el proyecto de pruebas.');

  const marca = Date.now().toString(36);
  const invitado = `${API}/scheduled_events/PRUEBA-${marca}/invitees/IN-${marca}`;
  const inicio = new Date(Date.now() + 2 * 86400e3);
  const reserva = {
    uri: invitado, name: `Prueba Calendly ${marca}`, email: `calendly.${marca}@crm-prueba.test`, created_at: new Date().toISOString(),
    questions_and_answers: [{ question: '¿Cuál es tu Instagram?', answer: `@prueba_${marca}`, position: 0 }],
    scheduled_event: { uri: `${API}/scheduled_events/PRUEBA-${marca}`, name: 'Llamada de prueba (ensayo automático)',
      start_time: inicio.toISOString(), end_time: new Date(+inicio + 30 * 60e3).toISOString() },
  };
  const mandar = async (evento, payload, conClave = clave) => {
    const cuerpo = JSON.stringify({ event: evento, created_at: new Date().toISOString(), payload });
    const r = await fetch(DESTINO, { method: 'POST', body: cuerpo, headers: { 'content-type': 'application/json', 'calendly-webhook-signature': firmar(conClave, cuerpo) } });
    return { estado: r.status, datos: await r.json().catch(() => ({})) };
  };
  const llamada = () => sql(e.ref, `select l.estado::text, l.fuente::text, c.instagram from public.llamadas l join public.contactos c on c.id = l.contacto_id
    where l.calendly_invitado_uri = '${invitado}'`, { soloLectura: true });

  // Una clave nueva tarda un poco en llegar a la función: mientras tanto responde 503 o «firma inválida»
  let r;
  for (let i = 0; i < 30; i++) {
    r = await mandar('invitee.created', reserva);
    if (r.estado === 200) break;
    if (![401, 503].includes(r.estado)) break;
    await esperar(Number(process.env.CALENDLY_ESPERA_MS ?? 5000));
  }
  if (r.estado !== 200 || !/^agendada/.test(r.datos.resultado ?? '')) {
    throw new Error(`La reserva de prueba no entró (respuesta ${r.estado}: ${r.datos.error ?? r.datos.resultado ?? 'sin detalle'}).`);
  }
  const [agendada] = llamada();
  if (agendada?.estado !== 'agendada' || agendada.fuente !== 'calendly' || agendada.instagram !== `prueba_${marca}`) {
    throw new Error('La función respondió bien, pero la llamada no quedó como se esperaba en la base.');
  }
  console.log('✔ Una reserva inventada creó el contacto y la llamada.');

  r = await mandar('invitee.canceled', { ...reserva, rescheduled: false, cancellation: { reason: 'Ensayo automático' } });
  if (r.estado !== 200 || !/^cancelada/.test(r.datos.resultado ?? '') || llamada()[0]?.estado !== 'cancelada') {
    throw new Error(`La cancelación de prueba no entró (respuesta ${r.estado}: ${r.datos.error ?? r.datos.resultado ?? 'sin detalle'}).`);
  }
  console.log('✔ La cancelación la dejó como cancelada.');

  r = await mandar('invitee.created', { ...reserva, uri: `${invitado}-falso` }, 'una-clave-que-no-es');
  if (r.estado !== 401) throw new Error(`Un aviso con firma falsa no fue rechazado (respuesta ${r.estado}).`);
  console.log('✔ Un aviso con firma falsa fue rechazado.');
  console.log(`\nEnsayo completo. Quedó en pruebas el contacto «${reserva.name}» con su llamada cancelada.`);
}

// ---------------------------------------------------------------- conexión real
async function calendly(token, metodo, ruta, cuerpo) {
  const r = await fetch(ruta.startsWith('https://') ? ruta : `${API}${ruta}`, {
    method: metodo, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  });
  const datos = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (r.ok) return datos;
  const detalle = [datos.title, datos.message].filter(Boolean).join(': ') || `respuesta ${r.status}`;
  if (r.status === 401) throw new Error(`Calendly no aceptó el token (${detalle}). Puede estar mal copiado, vencido o borrado: pide uno nuevo.`);
  if (r.status === 403 && /upgrade|paid/i.test(detalle)) throw new Error(`El plan de Calendly no lo permite (${detalle}).`);
  if (r.status === 403 && /scope/i.test(JSON.stringify(datos))) {
    // Calendly dice qué permisos pide en una lista «required_scopes» (no trae nada secreto)
    const pide = JSON.stringify(datos).match(/"required_scopes":\[([^\]]*)\]/)?.[1].replace(/"/g, '').split(',').filter(Boolean) ?? [];
    throw new Error(`Al token le faltan permisos${pide.length ? `: para este paso Calendly pide ${pide.join(', ')}` : ` (${detalle})`}. ` +
      `No cambié nada. Crea un token nuevo con estos cinco marcados: ${PERMISOS}.`);
  }
  const error = new Error(`Calendly respondió ${r.status} (${detalle}).`);
  error.estado = r.status;
  throw error;
}

async function listar(token, consulta) {
  const todas = [];
  let siguiente = `/webhook_subscriptions?${new URLSearchParams({ ...consulta, count: '100' })}`;
  for (let i = 0; siguiente && i < 20; i++) {
    const r = await calendly(token, 'GET', siguiente);
    todas.push(...(r.collection ?? []));
    siguiente = r.pagination?.next_page ?? null;
  }
  return todas;
}

async function conectar() {
  console.log(`Vas a conectar Calendly con el CRM REAL de ${MARCA}.`);
  revisarProyecto();
  console.log('Pega el token de Calendly y presiona Enter. No se va a ver mientras lo pegas (es normal).');
  const token = await pedirOculto('Token: ');
  if (token.length < 20) throw new Error('Eso no parece un token de Calendly. No cambié nada.');
  console.log(`(Recibí ${token.length} caracteres.)`);

  const yo = (await calendly(token, 'GET', '/users/me')).resource ?? {};
  if (!yo.uri || !yo.current_organization) throw new Error('Calendly no devolvió el usuario. No cambié nada.');
  const membresia = await calendly(token, 'GET', `/organization_memberships?${new URLSearchParams({ user: yo.uri, organization: yo.current_organization })}`);
  const rol = membresia.collection?.[0]?.role ?? 'user';
  // Dueño o admin: los avisos de todas las personas de su Calendly. Si no, solo los suyos.
  const alcance = ['owner', 'admin'].includes(rol) ? 'organization' : 'user';
  console.log(`✔ Token válido: ${yo.name ?? 'cuenta de Calendly'} (${rol === 'owner' ? 'dueño' : rol}).`);

  const existentes = [
    ...(alcance === 'organization' ? await listar(token, { organization: yo.current_organization, scope: 'organization' }) : []),
    ...await listar(token, { organization: yo.current_organization, scope: 'user', user: yo.uri }),
  ].filter((w) => w.callback_url === DESTINO);
  if (existentes.length) {
    console.log(`Ya hay ${existentes.length} conexión(es) de este Calendly hacia el CRM. Para usar una clave nueva hay que reemplazarla.`);
    const r = await preguntar('¿La reemplazo? Escribe SI para seguir: ');
    if (r.toUpperCase() !== 'SI') throw new Error('No cambié nada.');
  }

  // Primero la clave en Supabase y después el aviso: así nunca llega un aviso que el CRM no pueda comprobar
  const clave = randomBytes(32).toString('base64url');
  guardarClave(clave);
  console.log('✔ Clave de firma nueva guardada en el CRM.');
  for (const w of existentes) await calendly(token, 'DELETE', w.uri);
  if (existentes.length) console.log('✔ Conexión anterior quitada.');

  const cuerpo = { url: DESTINO, events: EVENTOS, organization: yo.current_organization, scope: alcance, signing_key: clave };
  if (alcance === 'user') cuerpo.user = yo.uri;
  const creado = (await calendly(token, 'POST', '/webhook_subscriptions', cuerpo)).resource ?? {};
  if (creado.state !== 'active') throw new Error(`Calendly creó la conexión, pero quedó «${creado.state ?? 'sin estado'}».`);
  console.log(`✔ Conectado. Calendly avisará al CRM de cada reserva y cancelación de ${alcance === 'organization' ? 'todas las personas de su cuenta' : 'su calendario'}.`);
  console.log('\nFalta la prueba final: haz una reserva de prueba en ese Calendly y mírala en Ajustes → Calendly.');
  console.log('Después cancélala allí mismo, en Calendly.');
}

try {
  await (entorno === 'pruebas' ? ensayar() : conectar());
  process.exit(0);
} catch (err) {
  console.error(`\n✘ ${err.message}`);
  process.exit(1);
}
