// Guarda en Supabase la dirección de un webhook de Discord (solo Mac). Primero se corre y después se copia: espera
// hasta 5 minutos a que en el portapapeles aparezca un webhook. Lo demás que copies no lo muestra ni lo guarda.
// En Discord: canal → Editar canal → Integraciones → Webhooks → «Copiar URL de webhook».
//   node scripts/conectar-discord.mjs pruebas|produccion            → avisos de agendas (DISCORD_WEBHOOK_URL)
//   node scripts/conectar-discord.mjs pruebas|produccion reportes   → cierre del día (DISCORD_REPORTES_URL)
// Con --canal=<id> revisa que el webhook sea de ese canal (el id es el último número de la dirección del canal).
// La dirección es una clave: no se muestra ni queda guardada en esta computadora. Vacía el portapapeles también si falla.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cambiarConfiguracion, entorno } from './supabase.mjs';

const esWebhook = (t) => /^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(t);
const copiado = () => execFileSync('pbpaste', { encoding: 'utf8' }).trim();
let recibido = false;
try {
  const [nombre, tipo = 'agendas'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const canal = process.argv.find((a) => a.startsWith('--canal='))?.slice('--canal='.length);
  const secreto = { agendas: 'DISCORD_WEBHOOK_URL', reportes: 'DISCORD_REPORTES_URL' }[tipo];
  if (!['pruebas', 'produccion'].includes(nombre) || !secreto) throw new Error('Uso: node scripts/conectar-discord.mjs pruebas|produccion [agendas|reportes]');
  const e = entorno(nombre);
  let url = copiado();
  if (!esWebhook(url)) {
    console.log('Esperando… Ahora ve a Discord y toca «Copiar URL de webhook». No hace falta pegar nada aquí. (Ctrl + C cancela.)');
    const limite = Date.now() + Number(process.env.DISCORD_ESPERA_MS ?? 5 * 60_000);
    while (!esWebhook(url)) {
      if (Date.now() > limite) throw new Error('No apareció ningún webhook de Discord en el portapapeles. No cambié nada.');
      await new Promise((ok) => setTimeout(ok, 500));
      url = copiado();
    }
    console.log('✔ Recibí la dirección.');
  }
  recibido = true;
  // Consultar el webhook no publica nada en el canal: solo confirma que existe
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Discord no reconoce ese webhook (respuesta ${r.status}). No cambié nada.`);
  const { name, channel_id: suCanal } = await r.json();
  if (canal && suCanal !== canal) throw new Error(`Ese webhook es de otro canal (${suCanal}). No cambié nada.`);
  const carpeta = mkdtempSync(join(tmpdir(), 'crm-discord-'));
  try {
    const archivo = join(carpeta, 'secreto.env');
    writeFileSync(archivo, `${secreto}=${url}\n`, { mode: 0o600 });
    cambiarConfiguracion(['secrets', 'set', `--remote=${e.ref}`, '--env-file', archivo]);
  } finally {
    rmSync(carpeta, { recursive: true, force: true });
  }
  console.log(`✔ Webhook «${name}» guardado en ${nombre} para ${tipo}. Vacié el portapapeles.`);
} catch (err) {
  console.error(`✘ ${err.message}`);
  process.exitCode = 1;
} finally {
  // Si falla no puede quedar copiada; si la persona ya copió otra cosa, no se toca
  if (recibido && esWebhook(copiado())) execFileSync('pbcopy', { input: '' });
}
