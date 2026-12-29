// El puntaje del CRM para el aviso de Discord: lo usan las funciones de cada agenda (Calendly y Cal.com).
import type { Puntaje } from './discord.ts';

// deno-lint-ignore no-explicit-any
type Sql = (partes: TemplateStringsArray, ...valores: any[]) => PromiseLike<any>;

/** El nivel y las alertas del CRM para la llamada recién agendada; null si no hay puntaje (el aviso sale igual). */
export async function puntajeDe(sql: Sql, resultado: string): Promise<Puntaje | null> {
  const id = /^agendada: ([0-9a-f-]{36})$/.exec(resultado)?.[1];
  if (!id) return null;
  try {
    const [r] = await sql`
      select a.nivel, array(
        select jsonb_array_elements_text(coalesce(a.resultado -> 'banderas', '[]'))
        union all select p ->> 'motivo' from jsonb_array_elements(coalesce(a.resultado -> 'puertas', '[]')) p
      ) as alertas
      from public.llamadas l join public.aplicaciones a on a.contacto_id = l.contacto_id
      where l.id = ${id} and a.nivel is not null`;
    return r ? { nivel: r.nivel, alertas: r.alertas } : null;
  } catch (e) {
    console.error(`No pude leer el puntaje para el aviso: ${(e as Error).message}`);
    return null;
  }
}
