// GENERADO desde cliente.json por scripts/aplicar-cliente.mjs: no editar a mano.
export interface PasoConfirmacion { titulo: string; copiar?: string; mensaje?: string; whatsapp?: boolean }
export type Metas = Record<'conversaciones_dia' | 'tasa_agenda' | 'show_up' | 'tasa_cierre', number | null>;
export interface Cliente {
  slug: string; marca: string; zona_horaria: string; hora_de: string; idioma: string; moneda: string; simbolo: string; decimales: number; pais: string;
  telefono_ejemplo: string; color: string; color_texto: string; tema: Record<string, string>; fuente_principal: string;
  etapas: Record<'nuevo' | 'conversacion' | 'agendado' | 'llamada' | 'cliente' | 'perdido' | 'no_califica', string>;
  roles: Record<string, { nombre: string; ve_plata: boolean; opera: boolean; cobra: boolean; administra: boolean }>;
  medios: Record<string, string>; interes: { etiqueta: string; opciones: string[] }; servicios: string[]; objeciones: string[]; servidor: string;
  marketing: boolean; triage: { mensaje: string; cierre: string }; confirmacion: { a_cargo: string; pasos: PasoConfirmacion[] };
  modulos: string[]; iva_pct: number | null; tutorial_cierre: string | null; logo: string | null; metas: Metas | null; tasas_setting: number[];
}
export const CLIENTE: Cliente = {
  "slug": "oss",
  "marca": "OSS Consulting",
  "zona_horaria": "America/Lima",
  "hora_de": "Lima",
  "idioma": "es-PE",
  "moneda": "USD",
  "simbolo": "US$",
  "decimales": 2,
  "pais": "Perú",
  "telefono_ejemplo": "+51 987 654 321",
  "color": "#34d399",
  "color_texto": "#08130f",
  "tema": {},
  "fuente_principal": "instagram",
  "etapas": {
    "nuevo": "Nuevo",
    "conversacion": "En conversación",
    "agendado": "Agendado",
    "llamada": "Tuvo llamada",
    "cliente": "Cliente",
    "perdido": "Perdido",
    "no_califica": "No califica"
  },
  "roles": {
    "dueno": {
      "nombre": "Dueño",
      "ve_plata": true,
      "opera": true,
      "cobra": true,
      "administra": true
    },
    "director": {
      "nombre": "Director de ventas",
      "ve_plata": true,
      "opera": true,
      "cobra": true,
      "administra": true
    },
    "sistemas": {
      "nombre": "Director de sistemas",
      "ve_plata": true,
      "opera": true,
      "cobra": false,
      "administra": true
    },
    "closer": {
      "nombre": "Closer",
      "ve_plata": false,
      "opera": true,
      "cobra": false,
      "administra": false
    },
    "setter": {
      "nombre": "Setter",
      "ve_plata": false,
      "opera": true,
      "cobra": false,
      "administra": false
    }
  },
  "medios": {
    "transferencia": "Transferencia",
    "tarjeta": "Tarjeta",
    "otro": "Otro"
  },
  "interes": {
    "etiqueta": "Qué le interesa",
    "opciones": [
      "Contenido",
      "Ventas",
      "Contenido y ventas"
    ]
  },
  "servicios": [
    "DWY: lo implementamos contigo",
    "DFY: lo hacemos por ti"
  ],
  "objeciones": [
    "Precio",
    "Lo quiere pensar",
    "Consultar con su socio o su pareja",
    "No tiene tiempo ahora",
    "Desconfianza"
  ],
  "servidor": "crm-oss",
  "marketing": false,
  "triage": {
    "mensaje": "Hola {nombre}, gracias por agendar. Antes de la llamada, ayúdame a confirmar los datos de tu aplicación:",
    "cierre": "¿Todo correcto?"
  },
  "confirmacion": {
    "a_cargo": "closer",
    "pasos": [
      {
        "titulo": "Preséntate",
        "mensaje": "¿Cómo estás, {nombre}? Te escribe {closer}, del equipo de {marca}.",
        "whatsapp": true
      },
      {
        "titulo": "Manda el video de {marca} que te presenta"
      },
      {
        "titulo": "Confirma el horario",
        "mensaje": "Tu llamada quedó agendada para el {dia} a las {hora} (hora de {zona}). ¿Es correcto?"
      },
      {
        "titulo": "Si confirma, sigue con el video de preparación y la palabra, como dice tu guion"
      }
    ]
  },
  "modulos": [
    "cierre_etapas"
  ],
  "iva_pct": null,
  "tutorial_cierre": null,
  "logo": null,
  "metas": null,
  "tasas_setting": [
    0.5,
    0.84,
    0.75,
    0.67,
    0.8,
    0.3,
    0.9
  ]
};
