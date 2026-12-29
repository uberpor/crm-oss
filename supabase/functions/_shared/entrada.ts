// Lo que mandan otros servicios (Calendly, Cal.com, Fathom): cuánto se lee y qué texto puede guardar la base.

/** El cuerpo del pedido, o null si pasa el tope. Deja de leer al pasarlo: nadie llena la memoria antes de revisar la firma. */
export async function leerCuerpo(req: Request, maximo: number): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > maximo) return null;
  const lector = req.body?.getReader();
  if (!lector) return '';
  const trozos: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.length;
    if (total > maximo) {
      await lector.cancel();
      return null;
    }
    trozos.push(value);
  }
  const todo = new Uint8Array(total);
  let i = 0;
  for (const t of trozos) {
    todo.set(t, i);
    i += t.length;
  }
  return new TextDecoder().decode(todo);
}

// El carácter nulo y las mitades sueltas de un emoji son JSON válido, pero Postgres los rechaza y se perdía el aviso entero
const NO_GUARDABLE = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
export const leerJson = (texto: string) => JSON.parse(texto, (_clave, v) => (typeof v === 'string' ? v.replace(NO_GUARDABLE, '') : v));
