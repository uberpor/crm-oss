// Corre las herramientas del proyecto (vite, wrangler, supabase, playwright) con el mismo Node, sin pasar por «npx».
// En Windows «npx» y «npm» son archivos .cmd y Node no los puede abrir directo: fallaba con «spawnSync npx ENOENT».
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/** El archivo que arranca una herramienta instalada en node_modules. */
export function rutaHerramienta(paquete, comando = paquete) {
  const carpeta = join(RAIZ, 'node_modules', paquete);
  if (!existsSync(join(carpeta, 'package.json'))) throw new Error(`Falta instalar las herramientas (${paquete}). Corre en esta carpeta: npm ci`);
  const { bin } = JSON.parse(readFileSync(join(carpeta, 'package.json'), 'utf8'));
  return join(carpeta, typeof bin === 'string' ? bin : bin[comando]);
}

/** Corre una herramienta: herramienta('vite', ['build']). Las opciones son las de execFileSync. */
export const herramienta = (paquete, args, opciones = {}, comando = paquete) =>
  execFileSync(process.execPath, [rutaHerramienta(paquete, comando), ...args], { cwd: RAIZ, ...opciones });

/** Corre un comando de package.json: guion('test'). En Windows npm necesita la consola; el nombre es fijo, nunca un dato. */
export function guion(nombre, opciones = {}) {
  if (!/^[a-z0-9:]+$/.test(nombre)) throw new Error('Nombre de comando no válido.');
  const enWindows = process.platform === 'win32';
  return enWindows
    ? execFileSync(`npm run ${nombre}`, { cwd: RAIZ, stdio: 'inherit', shell: true, ...opciones })
    : execFileSync('npm', ['run', nombre], { cwd: RAIZ, stdio: 'inherit', ...opciones });
}
