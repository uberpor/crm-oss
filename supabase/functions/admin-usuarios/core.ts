// Invitaciones y enlaces de acceso (lógica pura: la usan la función web y el servidor local de demo/pruebas).
// No manda correos: devuelve un enlace de un solo uso para enviarlo por WhatsApp.
export interface Dependencias {
  /** Id de quien llama según su sesión, o null. */
  quienLlama: (token: string) => Promise<string | null>;
  /** Perfil por id, con su permiso de administrar ya resuelto. */
  perfil: (id: string) => Promise<{ nombre: string; email: string; rol: string; activo: boolean; administra: boolean } | null>;
  perfilPorEmail: (email: string) => Promise<{ nombre: string } | null>;
  roles: () => Promise<string[]>;
  /** Lanza si ese rol tiene más permisos que quien llama (interno.exigir_alcance). Se pregunta antes de generar nada. */
  exigirAlcance: (llamador: string, rol: string) => Promise<void>;
  crearPerfil: (llamador: string, id: string, email: string, nombre: string, rol: string) => Promise<void>;
  generarEnlace: (tipo: 'invite' | 'recovery', email: string, sitio: string) => Promise<{ id: string; hash: string } | { error: string }>;
  /** Deja en el historial quién creó un enlace de acceso y para quién. Si no se puede anotar, no se entrega. */
  anotarEnlace: (llamador: string, id: string) => Promise<void>;
  usuarios: () => Promise<{ id: string; ultimo_ingreso: string | null; clave_creada_el: string | null }[]>;
  /** Direcciones del CRM desde las que se pueden crear enlaces. */
  sitios: string[];
}

export const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json', ...cors } });
const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function crearManejador(d: Dependencias) {
  const frenado = (llamador: string, rol: string) => d.exigirAlcance(llamador, rol).then(() => null, (e: Error) => json({ error: e.message }, 403));
  return async function manejar(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method !== 'POST') return json({ error: 'Solo POST' }, 405);
    try {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
      const llamador = token ? await d.quienLlama(token) : null;
      if (!llamador) return json({ error: 'Inicia sesión de nuevo.' }, 401);
      const yo = await d.perfil(llamador);
      if (!yo?.activo || !yo.administra) return json({ error: 'Solo un administrador maneja los usuarios.' }, 403);

      const p = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
      if (p.accion === 'estado') return json({ ok: true, usuarios: await d.usuarios() });

      const sitio = String(p.sitio ?? '').replace(/\/$/, '');
      if (!d.sitios.includes(sitio)) return json({ error: `La dirección ${sitio || '(vacía)'} no está permitida para enlaces.` }, 400);
      const armar = (hash: string, tipo: string) => `${sitio}/#/acceso?token_hash=${encodeURIComponent(hash)}&tipo=${tipo}`;

      if (p.accion === 'invitar') {
        const email = String(p.email ?? '').trim().toLowerCase();
        const nombre = String(p.nombre ?? '').trim();
        const rol = String(p.rol ?? '');
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'El correo no es válido.' }, 400);
        if (!nombre) return json({ error: 'Falta el nombre.' }, 400);
        if (!(await d.roles()).includes(rol)) return json({ error: 'Ese rol no se usa en este CRM.' }, 400);
        const no = await frenado(llamador, rol);
        if (no) return no;
        const ya = await d.perfilPorEmail(email);
        if (ya) return json({ error: `Ya existe un usuario con ese correo (${ya.nombre}). Usa «Enlace de acceso».` }, 400);
        let tipo: 'invite' | 'recovery' = 'invite';
        let r = await d.generarEnlace(tipo, email, sitio);
        if ('error' in r && /already|registered|exists/i.test(r.error)) {
          tipo = 'recovery';
          r = await d.generarEnlace(tipo, email, sitio);
        }
        if ('error' in r) return json({ error: r.error }, 400);
        await d.crearPerfil(llamador, r.id, email, nombre, rol);
        return json({ ok: true, enlace: armar(r.hash, tipo), perfil_id: r.id });
      }

      if (p.accion === 'enlace_acceso') {
        const id = String(p.perfil_id ?? '');
        const u = UUID.test(id) ? await d.perfil(id) : null;
        if (!u) return json({ error: 'El usuario no existe.' }, 404);
        if (!u.activo) return json({ error: `${u.nombre} está desactivado. Reactívalo primero.` }, 400);
        const no = await frenado(llamador, u.rol);
        if (no) return no;
        const r = await d.generarEnlace('recovery', u.email, sitio);
        if ('error' in r) return json({ error: r.error }, 400);
        await d.anotarEnlace(llamador, id);
        return json({ ok: true, enlace: armar(r.hash, 'recovery') });
      }
      return json({ error: 'Acción desconocida.' }, 400);
    } catch (e) {
      return json({ error: (e as Error).message }, 500);
    }
  };
}
