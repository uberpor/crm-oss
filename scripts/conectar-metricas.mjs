// Conecta Instagram (API de Meta, con Instagram Login) con la página Marketing y enciende la actualización diaria.
//   node scripts/conectar-metricas.mjs pruebas|produccion          → pide el permiso OCULTO, confirma la cuenta y lo enciende
//   node scripts/conectar-metricas.mjs pruebas|produccion apagar   → deja de actualizar solo (los datos quedan)
// El permiso se crea en la app de Meta (Instagram → API setup with Instagram login). No se muestra ni queda en esta computadora.
import { entorno as datosDe, leerJson, sql, texto } from './supabase.mjs';
import { guardarSecreto, pedirOculto, preguntar, proyectoActivo } from './terminal.mjs';

try {
  const [nombre, accion = 'conectar'] = process.argv.slice(2);
  if (!['pruebas', 'produccion'].includes(nombre) || !['conectar', 'apagar'].includes(accion)) throw new Error('Uso: node scripts/conectar-metricas.mjs pruebas|produccion [apagar]');
  const e = datosDe(nombre);
  const cliente = leerJson('cliente.json');
  if (cliente.marketing?.activo !== true) throw new Error('Este cliente no usa Marketing (marketing.activo en cliente.json). No cambié nada.');
  proyectoActivo(nombre, e.ref);
  if (accion === 'apagar') {
    sql(e.ref, 'select interno.metricas_apagar()');
    console.log(`✔ La actualización diaria quedó apagada en ${nombre}. Los datos siguen, y «Actualizar Instagram» sigue funcionando.`);
    process.exit(0);
  }
  console.log(`Vas a conectar Instagram con el CRM de ${cliente.marca} (${nombre}).`);
  console.log('Pega el permiso (token) de Instagram y presiona Enter. No se va a ver mientras lo pegas (es normal).');
  const clave = await pedirOculto('Permiso: ');
  if (clave.length < 40 || /\s/.test(clave)) throw new Error('Eso no parece un permiso de Instagram. No cambié nada.');
  const r = await fetch('https://graph.instagram.com/v25.0/me?fields=user_id,username', { headers: { authorization: `Bearer ${clave}` } })
    .catch(() => { throw new Error('Instagram no respondió. No cambié nada.'); });
  const yo = await r.json().catch(() => ({}));
  if (!r.ok || !yo.username) throw new Error(`Instagram no aceptó el permiso (respuesta ${r.status}). No cambié nada.`);
  const ok = await preguntar(`¿La cuenta es @${yo.username}? Escribe SI para seguir: `);
  if (!/^s[ií]$/i.test(ok)) throw new Error('No cambié nada.');
  guardarSecreto(e.ref, 'METRICAS_CLAVE', clave);
  guardarSecreto(e.ref, 'METRICAS_PROVEEDOR', 'meta');
  sql(e.ref, `select interno.metricas_programar(${texto(`https://${e.ref}.supabase.co/functions/v1/metricas`)})`);
  console.log('✔ Conectado. Se actualiza solo cada día desde las 6 de la mañana, y el permiso se renueva antes de vencer.');
  console.log('Para verlo ahora: Marketing → «Actualizar Instagram».');
  process.exit(0);
} catch (err) {
  console.error(`\n✘ ${err.message}`);
  process.exit(1);
}
