// Verificación de la firma de los avisos (webhooks) de Calendly.
// Encabezado: Calendly-Webhook-Signature: t=<segundos>,v1=<hmac sha256 hex de "t.cuerpo">
const codificador = new TextEncoder();

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function igualSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function firmar(clave: string, t: string, cuerpo: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', codificador.encode(clave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, codificador.encode(`${t}.${cuerpo}`)));
}

/** Devuelve null si la firma es válida, o el motivo por el que no lo es. */
export async function revisarFirma(
  encabezado: string | null, cuerpo: string, clave: string, ahoraSeg = Math.floor(Date.now() / 1000), toleranciaSeg = 300,
): Promise<string | null> {
  if (!encabezado) return 'falta la firma';
  const partes = Object.fromEntries(encabezado.split(',').map((p) => {
    const i = p.indexOf('=');
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  }));
  const t = partes['t'];
  const v1 = partes['v1'];
  if (!t || !v1 || !/^\d+$/.test(t)) return 'firma mal formada';
  if (Math.abs(ahoraSeg - Number(t)) > toleranciaSeg) return 'firma vencida';
  const esperada = await firmar(clave, t, cuerpo);
  return igualSeguro(esperada, v1.toLowerCase()) ? null : 'firma inválida';
}
