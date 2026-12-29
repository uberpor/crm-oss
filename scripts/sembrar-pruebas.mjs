// Prepara el ENTORNO DE PRUEBAS (nunca producción): una persona de prueba por cada rol del cliente.
// Las contraseñas son al azar y quedan solo en .env.pruebas.local (no va a git ni se muestra).
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { authAdmin, claves, conReintentos, entorno, leerEnv, leerJson, RAIZ, sql, texto } from './supabase.mjs';

const { ref } = entorno('pruebas');
const cliente = leerJson('cliente.json');
const c = await conReintentos('Claves', () => claves(ref));
const previos = leerEnv('.env.pruebas.local');
const lista = await authAdmin(c, '/admin/users?per_page=200', null, 'GET');
const existentes = new Map((lista.users ?? []).map((u) => [u.email, u.id]));
const salida = ['# Personas del ENTORNO DE PRUEBAS. No subir a git.'];
for (const [rol, datos] of Object.entries(cliente.roles)) {
  const email = `${rol}.prueba@crm-prueba.test`;
  const clave = previos[`PRUEBA_${rol.toUpperCase()}_CLAVE`] ?? randomBytes(18).toString('base64url');
  const cuerpo = { password: clave, email_confirm: true, user_metadata: { clave_creada_el: new Date().toISOString() } };
  let id = existentes.get(email);
  if (id) await authAdmin(c, `/admin/users/${id}`, cuerpo, 'PUT');
  else id = (await authAdmin(c, '/admin/users', { email, ...cuerpo })).id;
  sql(ref, `select interno.crear_perfil(${texto(id)}::uuid, ${texto(email)}, ${texto(`${datos.nombre} (prueba)`)}, ${texto(rol)}::public.rol_usuario)`);
  salida.push(`PRUEBA_${rol.toUpperCase()}_EMAIL=${email}`, `PRUEBA_${rol.toUpperCase()}_CLAVE=${clave}`);
}
writeFileSync(join(RAIZ, '.env.pruebas.local'), salida.join('\n') + '\n', { mode: 0o600 });
console.log(`Entorno de pruebas listo: ${Object.keys(cliente.roles).length} personas de prueba.`);
