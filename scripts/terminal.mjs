// Ayudas de los comandos que conectan otro servicio (Calendly, Fathom): pedir una clave sin mostrarla y guardarla en Supabase.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { cli } from './supabase.mjs';

// Sin terminal (solo en las pruebas automáticas) se leen líneas de la entrada.
const lineas = !process.stdin.isTTY ? createInterface({ input: process.stdin })[Symbol.asyncIterator]() : null;
export async function preguntar(texto) {
  if (lineas) {
    process.stdout.write(texto);
    return String((await lineas.next()).value ?? '').trim();
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const r = await new Promise((ok) => rl.question(texto, ok));
  rl.close();
  return r.trim();
}
/** Lee algo sin mostrarlo en pantalla. */
export async function pedirOculto(texto) {
  if (lineas) {
    if (!process.env.ENTRADA_SIN_TERMINAL) throw new Error('Corre este comando en una Terminal: así la clave no se ve en pantalla.');
    return preguntar(texto);
  }
  process.stdout.write(texto);
  return new Promise((ok, mal) => {
    let s = '';
    const terminar = () => {
      process.stdin.off('data', alEscribir);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
    };
    const alEscribir = (d) => {
      for (const ch of d.replace(/\x1b\[20[01]~/g, '')) {
        if (ch === '\r' || ch === '\n') { terminar(); return ok(s.trim()); }
        if (ch === '\u0003') { terminar(); return mal(new Error('Cancelado: no cambié nada.')); }
        s = ch === '\u007f' || ch === '\b' ? s.slice(0, -1) : s + ch;
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', alEscribir);
    process.stdin.resume();
  });
}

/** El plan gratis pausa un proyecto tras una semana sin uso: pausado no recibe avisos. Se revisa antes de cambiar nada. */
export function proyectoActivo(entorno, ref) {
  const lista = cli(['projects', 'list'], { json: true });
  const p = (Array.isArray(lista) ? lista : lista.projects ?? lista.data ?? []).find((x) => (x.ref ?? x.id) === ref);
  if (!p) throw new Error(`No encuentro el proyecto de ${entorno} en tu cuenta de Supabase. No cambié nada.`);
  if (p.status !== 'ACTIVE_HEALTHY') {
    throw new Error(`El proyecto de ${entorno} no está activo en Supabase (estado: ${p.status}). Si está pausado, reactívalo con ` +
      `«Restore project» en https://supabase.com/dashboard/project/${ref}, espera a que diga que está listo y vuelve a correr esto. No cambié nada.`);
  }
}

/** Guarda un secreto de las funciones web. Pasa por un archivo temporal que solo tú puedes leer. */
export function guardarSecreto(ref, nombre, valor) {
  const carpeta = mkdtempSync(join(tmpdir(), 'crm-secreto-'));
  try {
    const archivo = join(carpeta, 'secreto.env');
    writeFileSync(archivo, `${nombre}=${valor}\n`, { mode: 0o600 });
    cli(['secrets', 'set', `--remote=${ref}`, '--env-file', archivo]);
  } finally {
    rmSync(carpeta, { recursive: true, force: true });
  }
}
