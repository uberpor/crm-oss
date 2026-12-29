# CRM de OSS Consulting

> Este archivo se genera desde `cliente.json`. Para cambiar los textos, edita `scripts/plantillas/README.md` y corre `node scripts/aplicar-cliente.mjs`.

- **Dirección (uso real):** https://crm-oss.pages.dev
- **Entorno de pruebas:** https://pruebas.crm-oss.pages.dev (datos de mentira; se ve una franja «ENTORNO DE PRUEBAS»)
- **Fechas y horas** de Lima (America/Lima), esté donde esté cada persona. **Montos** en USD.

## 1. Qué hace

| Sección | Para qué |
|---|---|
| **Hoy** | La pantalla de entrada: **el día en orden de hora**, con la llamada que toca destacada, y lo que falta cargar, cobrar o seguir. Al lado, los números del mes y el embudo. Con el módulo `cierre_etapas`, también el **embudo de setting**: las 8 fases de la OSS contra su estándar, y cuánta gente hace falta en cada una para cobrar la cifra que escribas. |
| **Llamadas** | Agenda (agendar, reagendar, no-show, resultado, objeción, seña, link de la grabación) y contactos con la fecha de cada etapa. |
| **Seguimientos** | Seguimiento post-call de quien fue a la llamada y no compró: cada día dice a quién escribirle y con qué mensaje base (chequeo, valor, testimonio, agenda y despedida), hasta que responda, compre o se dé por perdido. No deja escribir dos veces el mismo día y, si la persona compra, se cierra solo. |
| **Auditor de llamadas** | El feedback del agente auditor (fathom-insights) sobre cada llamada con grabación: cada punto con el minuto exacto (el minuto abre la grabación justo ahí), qué pasó, la frase para decir la próxima vez y el puntaje del guion. El closer ve solo las suyas y marca «Ya lo vi»; quien administra ve todas y cuántas esperan al agente. |
| **Cierre del día** | El EOD del setter: conversaciones nuevas, calendarios enviados, agendas logradas, la objeción que más escuchó y qué hacer para agendar más. Al guardarlo sale en el canal #reportes de Discord. Lo carga quien agenda; el closer lo consulta. |
| **Marketing** (opcional: `marketing.activo` en `cliente.json`) | El recorrido del contenido al cobro por semana, mes o fechas: cuánto rindió cada reel contra la mediana, qué trajo agendas y ventas con rastro real, por palabra clave, y ManyChat contra el EOD. Las métricas entran por CSV, por la API de Instagram (sola cada día, con `scripts/conectar-metricas.mjs`) o por Windsor (función `metricas`); los avisos de ManyChat, por la función `manychat` con su secreto. |
| **Ventas** | Precio libre, pago único o cuotas, pagos parciales, mora, reembolsos y cancelaciones. |
| **Caja** | Cobros con su comprobante, comisiones y cierre de mes. |
| **Ajustes** | Usuarios, comisión, conector de Claude Code, Calendly e historial de cambios. |

### Roles

| Rol | Ve la plata | Opera (contactos y llamadas) | Vende y cobra | Administra |
|---|:-:|:-:|:-:|:-:|
| Dueño | ✓ | ✓ | ✓ | ✓ |
| Director de ventas | ✓ | ✓ | ✓ | ✓ |
| Director de sistemas | ✓ | ✓ | — | ✓ |
| Closer | — | ✓ | — | — |
| Setter | — | ✓ | — | — |

- Todo el equipo ve contactos y llamadas, incluida la **seña acordada en una llamada** y el **capital declarado**. «Ver la plata» es ver ventas, cobros, caja, comprobantes, comisiones de todos e historial.
- Quien no ve la plata igual ve **su propia** comisión (y el total sobre el que se calcula).
- Solo un dueño puede nombrar o cambiar a otro dueño, o crear su enlace de acceso.
- Nadie puede dar un rol, ni crear el enlace de acceso de alguien, con más permisos que los suyos. Un director de sistemas que no cobra no puede entrar como quien sí cobra. Conviene que haya dos personas con rol de dueño: así una puede recuperar la cuenta de la otra.
- Setter y closer ven que una venta se canceló o se devolvió, pero no el motivo.

### Reglas que el CRM no deja romper

- La plata y los estados solo cambian con funciones de la base de datos que validan todo. Ni la web ni el conector pueden editarlos directo.
- Un **mes cerrado** (Caja → Cierre de mes) no acepta ventas, pagos ni reembolsos con fecha de ese mes. Para cargar algo olvidado, se reabre.
- Un reembolso descuenta de la comisión el porcentaje que se pagó al cobrar, aunque hoy sea otro.
- Si alguien reserva otra vez sin cancelar, vale la hora nueva. En la agenda siguen las dos: hay que cancelar la vieja ahí.
- Cada cambio queda en **Ajustes → Historial** con quién, cuándo y desde dónde.
- Un dato que no existe se muestra como **SIN DATO**, nunca como cero.

## 2. El día a día

1. **Entrar:** un administrador crea un enlace en **Ajustes → Usuarios** y lo manda por WhatsApp. Sirve una sola vez. Esa pantalla dice si la persona ya creó su contraseña o solo abrió el enlace.
2. **Agendar:** Llamadas → **+ Agendar llamada**.
3. **Después de la llamada:** botón **Resultado**. **No califica** es para quien se descalificó antes: no cuenta como llamada. Si llegó y no calificaba, es **No compró** con «¿Calificaba?: No».
4. **Cobros:** en la venta o en Caja → **Registrar pago**, con la foto del comprobante.
5. **Al final del día:** **Cierre del día**.
6. **Fin de mes:** revisar comisiones en Caja, pagarlas y **cerrar el mes**.

## 3. Respaldos (importante)

El plan gratis de Supabase **no hace respaldos** y **pausa el proyecto tras 7 días sin uso** (se reactiva desde supabase.com con **Restore**). Una vez por semana, y siempre antes de un cambio grande:

```bash
node scripts/respaldo.mjs produccion
```

Queda en `respaldos/` con todos los datos y las fotos de los comprobantes. Tiene datos personales: guarda una copia en un lugar privado, fuera de esta computadora. Publicar en producción también hace un respaldo antes.

Para recuperar un respaldo hace falta un proyecto **vacío**, y primero se ensaya en pruebas:

```bash
node scripts/restaurar.mjs respaldos/<carpeta> pruebas --confirmado
```

Después, cada persona necesita un enlace de acceso nuevo y, si lo usaba, otra clave del conector.

## 4. Conectar Claude Code

1. En el CRM: **Ajustes → Claude Code → Crear clave**. Se muestra una sola vez.
2. En esta carpeta, abre **`CONECTAR-CRM-MAC.command`** (en Windows, `CONECTAR-CRM-WINDOWS.bat`) y pega la clave ahí. **Nunca en el chat.**
3. Abre una sesión **nueva** de Claude Code en esta carpeta y acepta el conector **`crm-oss`**.

El conector actúa con tus mismos permisos. Las claves vencen y se revocan en Ajustes.

## 5. Calendly (opcional)

Cada reserva, reprogramación o cancelación entra sola. Según la documentación de Calendly, los avisos de reservas y cancelaciones funcionan en todos sus planes. Se conecta una sola vez, con un token y un comando (no desde las pantallas de Calendly):

1. En Calendly → **Integraciones → API y webhooks**, crea un token personal con los permisos `users:read`, `organizations:read`, `webhooks:read`, `webhooks:write` y `scheduled_events:read`. Ese token es como una contraseña: **nunca en el chat**.
2. Ensayo en pruebas, con una reserva inventada: `node scripts/conectar-calendly.mjs pruebas`
3. Conexión real. Córrelo tú en la Terminal: pide el token oculto y no lo guarda: `node scripts/conectar-calendly.mjs produccion`
4. Haz una reserva de prueba y mírala en **Ajustes → Calendly**. Después cancélala en Calendly.

Entran las reservas de todos los tipos de evento de la cuenta. Si Supabase pausa el proyecto (una semana sin uso), Calendly apaga la conexión tras 24 horas de fallos: reactívalo y repite el paso 3.

### Aviso en Discord (opcional)

Cada agenda, reprogramación o cancelación de Calendly también avisa en un canal de Discord, gratis y sin Make. Si una reserva no pudo entrar al CRM, también avisa, con el motivo, para cargarla a mano. El setter
hace el triage con ese aviso: las respuestas de riesgo salen marcadas en rojo (poca urgencia, decide con alguien que no
entra a la llamada y presupuesto por debajo de `triage.presupuesto_minimo` de `cliente.json`). Sale con el formato de
siempre (una línea con emoji por dato) y lleva el WhatsApp y el Instagram del lead para escribirle; el correo, no.

1. En Discord, en el canal de agendas: **Editar canal → Integraciones → Webhooks → Nuevo webhook → Copiar URL**.
2. Guárdala como secreto `DISCORD_WEBHOOK_URL` en supabase.com → el proyecto → **Edge Functions → Secrets**. No la
   pegues en el chat: con esa URL cualquiera puede escribir en el canal.
3. Haz una reserva de prueba y mira que llegue el aviso. Si no llega, el motivo queda en **Edge Functions → calendly →
   Logs**. La reserva se guarda en el CRM aunque Discord falle.

**EOD en #reportes (opcional).** Cada vez que un setter guarda su cierre del día, sale en el canal #reportes con sus
5 respuestas y las agendas que registró el CRM ese día. Se arma igual: un webhook en el canal #reportes, guardado como
secreto `DISCORD_REPORTES_URL`. Si falta, el cierre se guarda igual y no avisa.

### Fathom (opcional)

Cuando Fathom termina de procesar una llamada, su link queda solo en la llamada del CRM si coinciden el correo de la persona y la hora (hasta 3 horas). Lo dudoso aparece en **Llamadas → Grabaciones de Fathom sin asignar**, para quien administra. De las reuniones que no son del CRM no se guarda título, link ni invitados, y la transcripción nunca se pide. El resultado de la llamada se sigue cargando a mano.

1. Quien graba las llamadas crea una clave en Fathom → **User Settings → API Access**. Es como una contraseña: **nunca en el chat**. El comando conecta **una** cuenta de Fathom: entran las llamadas que graba esa persona.
2. Ensayo en pruebas, con una llamada inventada: `node scripts/conectar-fathom.mjs pruebas`
3. Conexión real. Córrelo tú en la Terminal: pide la clave oculta y no la guarda: `node scripts/conectar-fathom.mjs produccion`

Las llamadas anteriores a la conexión no entran: en esas se pega el link a mano. Fathom tampoco avisa de una llamada tan corta que no genera resumen.

## 6. Mantenerlo

Requisitos: Node.js 22 o más nuevo, Google Chrome (para las pruebas), `npm ci` en esta carpeta y haber iniciado sesión con `npx supabase login` y `npx wrangler login`.

Ver el CRM con datos de mentira, sin cuentas ni internet:

```bash
npm run demo
```

Pruebas de la base, los permisos, el conector y la web:

```bash
npm test
```

Pruebas de punta a punta en el navegador, contra un servidor local:

```bash
npm run test:e2e
```

Publicar, siempre primero en pruebas. Si una prueba falla, no publica nada:

```bash
node scripts/publicar.mjs pruebas
```

```bash
node scripts/publicar.mjs produccion --confirmado
```

Producción solo acepta el mismo código que ya pasó en pruebas.

| Carpeta o archivo | Qué es |
|---|---|
| `cliente.json` | Todo lo propio de este cliente. Después de editarlo: `node scripts/aplicar-cliente.mjs`. |
| `entornos.json` | Qué proyecto es de pruebas y cuál de producción. |
| `supabase/migrations/` | La base de datos. Una migración publicada **nunca** se edita. |
| `supabase/functions/` | Funciones web: conector, invitaciones y Calendly. |
| `web/` | La página. |
| `tests/` | Todas las pruebas. |
| `scripts/local/` | El servidor de la demo y de las pruebas. |

### Si algo falla

- **No carga nada:** revisa si Supabase pausó el proyecto.
- **Alguien no puede entrar:** crea un **Enlace de acceso** nuevo. Cada enlace sirve una sola vez.
- **Un comando de Supabase se queda esperando:** en Mac, mira si hay una ventana del sistema pidiendo permiso para el llavero.
- **Supabase responde 502:** es una falla de ellos. El script reintenta solo.
