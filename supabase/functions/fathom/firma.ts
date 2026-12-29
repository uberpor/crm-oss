// Verificación de la firma de los avisos (webhooks) de Fathom: HMAC-SHA256 en base64 de "id.segundos.cuerpo",
// con la clave que da Fathom («whsec_…», en base64 después del prefijo). Puede venir más de una firma.
const codificador = new TextEncoder();

function igualSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function firmar(clave: string, id: string, t: string, cuerpo: string): Promise<string> {
  const bytes = Uint8Array.from(atob(clave.replace(/^whsec_/, '').replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, codificador.encode(`${id}.${t}.${cuerpo}`)))));
}

/** Devuelve null si la firma es válida, o el motivo por el que no lo es. */
export async function revisarFirma(
  h: { id: string | null; t: string | null; firma: string | null }, cuerpo: string, clave: string,
  ahoraSeg = Math.floor(Date.now() / 1000), toleranciaSeg = 300,
): Promise<string | null> {
  if (!h.id || !h.t || !h.firma) return 'falta la firma';
  if (!/^\d+$/.test(h.t)) return 'firma mal formada';
  if (Math.abs(ahoraSeg - Number(h.t)) > toleranciaSeg) return 'firma vencida';
  const esperada = await firmar(clave, h.id, h.t, cuerpo);
  return h.firma.split(' ').some((f) => igualSeguro(esperada, f.slice(f.indexOf(',') + 1))) ? null : 'firma inválida';
}
