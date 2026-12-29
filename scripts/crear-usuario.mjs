// Crea el PRIMER usuario (o rescata el acceso) y abre su enlace en el navegador de ESTA computadora.
// El enlace no se imprime: sirve una sola vez y es como una contraseña temporal.
// Uso: node scripts/crear-usuario.mjs produccion correo@x.com "Nombre Apellido" director
// Los demás se invitan desde el CRM: Ajustes → Usuarios. La comisión también se configura ahí.
import { execFileSync } from 'node:child_process';
import { authAdmin, claves, conReintentos, entorno, leerJson, sql, texto } from './supabase.mjs';

const [nombreEntorno, email, nombre, rol] = process.argv.slice(2);
const roles = Object.keys(leerJson('cliente.json').roles);
if (!email || !nombre || !roles.includes(rol)) {
  throw new Error(`Uso: node scripts/crear-usuario.mjs pruebas|produccion correo "Nombre" ${roles.join('|')}`);
}
const e = entorno(nombreEntorno);
const c = await conReintentos('Claves', () => claves(e.ref));
let tipo = 'invite';
let link;
try {
  link = await authAdmin(c, '/admin/generate_link', { type: tipo, email, redirect_to: e.sitio });
} catch (err) {
  if (!/already|registered|exists/i.test(err.message)) throw err;
  tipo = 'recovery';
  link = await authAdmin(c, '/admin/generate_link', { type: tipo, email, redirect_to: e.sitio });
}
const hash = link.hashed_token ?? link.properties?.hashed_token;
const id = link.id ?? link.user?.id;
if (!hash || !id) throw new Error('Supabase no devolvió el enlace.');
sql(e.ref, `select interno.crear_perfil(${texto(id)}::uuid, ${texto(email)}, ${texto(nombre)}, ${texto(rol)}::public.rol_usuario)`);
const enlace = `${e.sitio}/#/acceso?token_hash=${encodeURIComponent(hash)}&tipo=${tipo}`;
if (process.platform === 'win32') execFileSync('rundll32', ['url.dll,FileProtocolHandler', enlace]);
else execFileSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [enlace]);
console.log(`Usuario listo (${rol}). Se abrió su enlace en el navegador de esta computadora. Sirve una sola vez.`);
console.log('Todavía no entró: cuenta como adentro cuando crea su contraseña (Ajustes → Usuarios lo muestra).');
