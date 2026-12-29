// Los lugares de la web donde un CRM pone pantallas propias. Lo propio vive en web/src/propio/, que el núcleo nunca reemplaza.
import type { ComponentType, ReactNode } from 'react';
import type { PerfilActual } from './lib';

export interface PaginaPropia {
  /** La dirección: #/ruta. No puede repetir una del núcleo. */
  ruta: string;
  nombre: string;
  /** El dibujo del menú: un <path> dentro de un cuadro de 24 × 24. */
  icono: ReactNode;
  pagina: ComponentType;
  /** Quién la ve en el menú y puede abrirla. Es para ordenar la pantalla: el permiso de verdad va en la base. */
  ve?: (perfil: PerfilActual) => boolean;
}
export interface Propio {
  /** Una sección más en «Hoy», debajo de todo lo demás. */
  panel?: ComponentType;
  paginas?: PaginaPropia[];
}
