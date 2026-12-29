// Conecta Fathom con el CRM: el link de cada grabación queda solo en su llamada.
//   node scripts/conectar-fathom.mjs pruebas
//     Ensayo SIN el Fathom real: manda avisos inventados y firmados al proyecto de pruebas y revisa qué guardó.
//   node scripts/conectar-fathom.mjs produccion
//     Pide la clave de API de Fathom (User Settings → API Access) OCULTA en la Terminal y crea con ella el aviso (webhook).
//     La clave no se guarda ni se muestra. Fathom da la clave de firma, que queda como secreto en Supabase.
import { createHmac, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { entorno as datosDe, leerJson, RAIZ, sql, texto } from './supabase.mjs';
import { guardarSecreto, pedirOculto, preguntar, proyectoActivo } from './terminal.mjs';

const API = 'https://api.fathom.ai/external/v1';
const SECRETO = 'FATHOM_WEBHOOK_SECRET';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensayar(e, destino) {
  console.log('Ensayo en PRUEBAS, sin el Fathom real.');
  proyectoActivo('pruebas', e.ref);
  const clave = `whsec_${randomBytes(24).toString('base64')}`;
  guardarSecreto(e.ref, SECRETO, clave);
  console.log('✔ Clave de firma de ensayo guardada en el proyecto de pruebas.');

  const base = Date.now();
  const marca = base.toString(36);
  const correo = `fathom.${marca}@crm-prueba.test`;
  const inicio = new Date(base - 3600e3).toISOString();
  const [{ id: llamada }] = sql(e.ref, `with c as (insert into public.contactos (nombre, email) values (${texto(`Prueba Fathom ${marca}`)}, ${texto(correo)}) returning id)
    insert into public.llamadas (contacto_id, inicio, agendada_el) select id, ${texto(inicio)}::timestamptz, ${texto(inicio)}::timestamptz - interval '1 day' from c returning id`);
  const reunion = (n, invitado, hora = inicio) => ({ recording_id: base * 10 + n, title: 'Ensayo', share_url: `https://fathom.video/share/ensayo-${marca}-${n}`,
    scheduled_start_time: hora, recording_start_time: hora, recorded_by: { email: 'quien.graba@crm-prueba.test' }, calendar_invitees: [{ email: invitado }] });
  const mandar = async (p, conClave = clave) => {
    const cuerpo = JSON.stringify(p);
    const t = String(Math.floor(Date.now() / 1000));
    const firma = createHmac('sha256', Buffer.from(conClave.slice(6), 'base64')).update(`ensayo.${t}.${cuerpo}`).digest('base64');
    const r = await fetch(destino, { method: 'POST', body: cuerpo,
      headers: { 'content-type': 'application/json', 'webhook-id': 'ensayo', 'webhook-timestamp': t, 'webhook-signature': `v1,${firma}` } });
    return { estado: r.status, datos: await r.json().catch(() => ({})) };
  };
  // Una clave nueva tarda un poco en llegar a la función: mientras tanto responde 503 o «firma inválida»
  const buena = reunion(1, correo);
  let r;
  for (let i = 0; i < 30; i++) {
    r = await mandar(buena);
    if (![401, 503].includes(r.estado)) break;
    await esperar(Number(process.env.FATHOM_ESPERA_MS ?? 5000));
  }
  const url = () => sql(e.ref, `select grabacion_url from public.llamadas where id = ${texto(llamada)}`, { soloLectura: true })[0]?.grabacion_url;
  if (r.estado !== 200 || r.datos.resultado !== `asignada: ${llamada}` || url() !== buena.share_url) {
    throw new Error(`La grabación de ensayo no quedó en su llamada (respuesta ${r.estado}: ${r.datos.error ?? r.datos.resultado ?? 'sin detalle'}).`);
  }
  console.log('✔ Una grabación inventada quedó en su llamada.');
  r = await mandar(reunion(2, `personal.${marca}@crm-prueba.test`, new Date(base - 400 * 864e5).toISOString()));
  if (r.estado !== 200 || !/^ignorada/.test(r.datos.resultado ?? '')) throw new Error('Una reunión personal no fue ignorada.');
  console.log('✔ Una reunión que no es del CRM fue ignorada.');
  r = await mandar(reunion(3, correo), `whsec_${randomBytes(24).toString('base64')}`);
  if (r.estado !== 401) throw new Error(`Un aviso con firma falsa no fue rechazado (respuesta ${r.estado}).`);
  console.log('✔ Un aviso con firma falsa fue rechazado.\n\nEnsayo completo.');
}

async function fathom(clave, metodo, ruta, cuerpo) {
  const r = await fetch(`${API}${ruta}`, { method: metodo, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    headers: { 'x-api-key': clave, 'content-type': 'application/json' } });
  if (r.ok) return r.json().catch(() => ({}));
  const error = new Error(r.status === 401 ? 'Fathom no aceptó la clave: puede estar mal copiada o borrada. Crea otra en User Settings → API Access. No cambié nada.'
    : r.status === 429 ? 'Fathom pide esperar un momento (demasiados pedidos). Prueba de nuevo en un minuto.' : `Fathom respondió ${r.status} (${metodo} ${ruta.split('?')[0].split('/')[1]}).`);
  error.estado = r.status;
  throw error;
}

async function conectar(e, destino) {
  console.log(`Vas a conectar Fathom con el CRM REAL de ${leerJson('cliente.json').marca}.`);
  proyectoActivo('produccion', e.ref);
  console.log('Pega la clave de API de Fathom y presiona Enter. No se va a ver mientras la pegas (es normal).');
  const clave = await pedirOculto('Clave: ');
  if (clave.length < 16 || /\s/.test(clave)) throw new Error('Eso no parece una clave de Fathom. No cambié nada.');

  const reuniones = (await fathom(clave, 'GET', '/meetings')).items ?? [];
  const graban = [...new Set(reuniones.map((m) => m.recorded_by?.email).filter(Boolean))];
  console.log(`✔ Clave válida. ${graban.length ? `Sus últimas reuniones las grabó: ${graban.join(', ')}.` : 'Esa cuenta todavía no tiene reuniones grabadas.'}`);
  const ok = await preguntar('¿Es la cuenta de quien hace las llamadas de venta? Escribe SI para seguir: ');
  if (!/^s[ií]$/i.test(ok)) throw new Error('No cambié nada.');

  const pedido = { destination_url: destino, include_action_items: true }; // Fathom exige pedir algo: las tareas son lo mínimo y no se guardan
  let creado;
  try {
    creado = await fathom(clave, 'POST', '/webhooks', { ...pedido, triggered_for: ['my_recordings', 'my_shared_with_team_recordings'] });
  } catch (err) {
    if (err.estado !== 400) throw err;
    creado = await fathom(clave, 'POST', '/webhooks', { ...pedido, triggered_for: ['my_recordings'] }); // sin plan Team
  }
  if (!creado.id || !/^whsec_/.test(creado.secret ?? '') || creado.url !== destino) throw new Error('Fathom creó el aviso, pero su respuesta no es la esperada. Revísalo en User Settings → API Access → Manage.');
  try {
    guardarSecreto(e.ref, SECRETO, creado.secret);
  } catch (err) {
    await fathom(clave, 'DELETE', `/webhooks/${encodeURIComponent(creado.id)}`).catch(() => console.error('Además, borra a mano el aviso nuevo en Fathom (API Access → Manage).'));
    throw err;
  }
  // El id no es secreto: sirve para reemplazar la conexión la próxima vez sin dejar dos
  const entornos = leerJson('entornos.json');
  const anterior = entornos.produccion.fathom_webhook;
  entornos.produccion.fathom_webhook = creado.id;
  writeFileSync(join(RAIZ, 'entornos.json'), JSON.stringify(entornos, null, 2) + '\n');
  if (anterior) {
    await fathom(clave, 'DELETE', `/webhooks/${encodeURIComponent(anterior)}`).then(() => console.log('✔ Conexión anterior quitada.'))
      .catch(() => console.log('Aviso: no pude quitar la conexión anterior. Bórrala en Fathom → API Access → Manage.'));
  }
  console.log('✔ Conectado. Cada llamada nueva que grabe esa cuenta va a quedar en su llamada del CRM.');
  console.log('Falta la prueba final: la próxima llamada agendada que se grabe. El link llega cuando Fathom termina el resumen.');
}

try {
  const nombre = process.argv[2];
  if (!['pruebas', 'produccion'].includes(nombre)) throw new Error('Uso: node scripts/conectar-fathom.mjs pruebas|produccion');
  const e = datosDe(nombre);
  const destino = `https://${e.ref}.supabase.co/functions/v1/fathom`;
  await (nombre === 'pruebas' ? ensayar(e, destino) : conectar(e, destino));
  process.exit(0);
} catch (err) {
  console.error(`\n✘ ${err.message}`);
  process.exit(1);
}
