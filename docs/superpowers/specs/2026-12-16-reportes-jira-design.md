# Reportes de problemas con tickets en Jira — diseño

Fecha: 2026-12-16 · Estado: propuesto

## Intención

Que conductores y dueños de estacionamiento puedan reportar un problema desde la app y que cada
reporte se convierta en un ticket de Jira, donde el equipo de soporte lo gestiona (estado,
responsable, historial). Da a Estacionados una mesa de ayuda formal y, en la tesis, un proceso de
gestión de incidencias trazable.

## Metas

- Botón **«Reportar un problema»** para los roles `USUARIO` (conductor) y `CLIENTE` (dueño).
- Cada reporte crea un ticket (issue) en un proyecto de Jira Cloud.
- El usuario ve **«Mis reportes»** con el número de Jira (p. ej. `SOP-12`), la fecha y el estado.
- Correo de confirmación con el número, desde `no-reply@estacionados.cl`.
- Ningún reporte se pierde: si Jira no responde o aún no está configurado, el reporte queda
  guardado y se reenvía solo.

## No metas (por ahora)

- Ver en la app las respuestas o comentarios que soporte escriba en Jira.
- Adjuntar capturas o archivos.
- Reportes sin iniciar sesión (visitantes).
- Gestionar los tickets desde el panel de Soporte de la app: se trabajan en Jira.

## Anti-metas

- Que el token de Jira llegue al navegador o quede en el repositorio.
- Que el ticket lleve contraseñas, datos de tarjeta, tokens de Webpay o el texto completo de
  documentos personales.
- Que un usuario pueda inundar Jira (límite de envíos).

## Restricciones encontradas en el código

- «Ticket» ya significa el ticket de estacionamiento (`tickets`, `/api/tickets`). Esta función se
  llama **reportes**: tabla `reportes_soporte`, ruta `/api/reportes`.
- Los tickets de estacionamiento no guardan qué conductor los creó, así que el conductor no puede
  elegir «su» reserva de una lista. En su lugar, el formulario tiene un campo opcional
  **«Código del ticket o reserva»** (texto corto). El dueño, en cambio, elige opcionalmente **uno de
  sus estacionamientos** de una lista.
- Patrones existentes a seguir: rutas Express con `auth` + `roles(...)` + validación Zod
  (`validateBody`), servicios en `backend/src/services`, correos con `sendMail` de
  `utils/mailer.js`, trabajos periódicos con `setInterval(...).unref()` (como en
  `liquidacion.service.js`), migraciones `node-pg-migrate` numeradas (la siguiente es
  `1789340000021_reportes_soporte.js`), configuración en `config/env.js`.
- Jira Cloud (REST API v3): `POST {JIRA_BASE_URL}/rest/api/3/issue` con autenticación básica
  `correo:token de API`; la descripción va en formato ADF (Atlassian Document Format).

## Enfoques considerados

1. **Solo Jira, sin copia local.** La app llama a Jira y muestra el resultado. Simple, pero si Jira
   falla el reporte se pierde y el usuario no puede ver sus reportes. Descartado.
2. **Copia mínima local + envío a Jira con reintento (elegido).** La app guarda el reporte, intenta
   crear el ticket en el momento y, si falla, un proceso lo reintenta. «Mis reportes» lee la copia
   local. El estado se actualiza consultando Jira (ver abajo).
3. **Sincronización completa en ambos sentidos (webhooks de Jira).** Permitiría mostrar respuestas
   de soporte en la app, pero exige exponer un endpoint de webhook y más superficie. Se deja para
   después.

Elegido por el usuario: el enfoque 2, tal como se propuso.

## Diseño

### Lo que ve el usuario

En la cabecera, junto al botón de seguridad de la cuenta, aparece **«Reportar un problema»** para
conductores y dueños. Abre un panel:

```
Reportar un problema
Categoría   [ Pago ▾ ]   (Pago · Reserva o ticket · Acceso a la cuenta · Estacionamiento · Otro)
Asunto      [__________________________]  (5–120 caracteres)
Detalle     [__________________________]  (10–2000 caracteres)
            [__________________________]
Código del ticket o reserva (opcional)  [______]        ← conductor
Estacionamiento (opcional) [ Mis estacionamientos ▾ ]   ← dueño
                                         [ Enviar reporte ]

Mis reportes
SOP-12 · Pago · 16-12-2026 · En curso
(pendiente) · Acceso a la cuenta · 16-12-2026 · Recibido
```

Al enviar: «Recibimos tu reporte. Te enviamos la confirmación a tu correo.» El número de Jira se
muestra cuando ya existe; si el envío a Jira quedó pendiente, se muestra «Recibido» sin número y el
correo se manda cuando se cree el ticket.

### Datos (`reportes_soporte`)

| Columna | Tipo | Nota |
|---|---|---|
| id | UUID PK | |
| usuario_id | UUID → usuarios, ON DELETE SET NULL | quien reporta |
| rol | VARCHAR(10) | `USUARIO` o `CLIENTE`, al momento del reporte |
| categoria | VARCHAR(20) | `PAGO`, `RESERVA`, `CUENTA`, `ESTACIONAMIENTO`, `OTRO` |
| asunto | VARCHAR(120) | |
| detalle | TEXT (≤ 2000) | |
| referencia | VARCHAR(40) NULL | código del ticket/reserva (conductor) |
| estacionamiento_id | UUID NULL → estacionamientos | solo dueño, y solo uno propio |
| jira_key | VARCHAR(30) NULL UNIQUE | p. ej. `SOP-12` |
| jira_estado | VARCHAR(60) NULL | nombre del estado en Jira |
| envio | VARCHAR(12) | `PENDIENTE`, `ENVIADO` |
| intentos | INTEGER default 0 | |
| ultimo_error | TEXT NULL | solo para diagnóstico, nunca se muestra al usuario |
| created_at / updated_at | TIMESTAMPTZ | |

### API

- `POST /api/reportes` — `auth`, `roles('USUARIO','CLIENTE')`, Zod estricto, límite de **5 reportes
  por usuario por hora** (y el limitador por IP). Si viene `estacionamientoId`, debe pertenecer al
  dueño; si no, 400. Guarda el reporte, intenta crear el ticket en Jira (con tiempo límite de
  ~8 s) y responde `{ id, jiraKey|null, estado }`. Un fallo de Jira **no** es un error para el
  usuario.
- `GET /api/reportes/mios` — `auth`, `roles('USUARIO','CLIENTE')`, `Cache-Control: no-store`. Lista
  sus reportes (máx. 50, recientes primero) sin `ultimo_error` ni campos internos.

### Ticket en Jira

- Proyecto: `JIRA_PROJECT_KEY`; tipo: `JIRA_ISSUE_TYPE` (por defecto `Task`).
- Resumen: `[Conductor|Dueño] Categoría — asunto`.
- Etiquetas: `estacionados`, `conductor` o `dueno`, y la categoría en minúsculas.
- Descripción (ADF): detalle; quién reporta (nombre, correo, rol, id interno); referencia o
  estacionamiento (nombre y dirección); id interno del reporte; fecha. El texto del usuario va como
  texto plano en nodos ADF (nunca se interpreta como marcado).

### Envío, reintentos y estado

- Servicio `jira.service.js` con `crearIssue(campos)` y `estadoIssue(key)`, usando `fetch` nativo y
  `AbortSignal.timeout`. Objeto reemplazable en pruebas (como `transporteCorreo`), y **nunca** llama
  a Jira real bajo `NODE_TEST_CONTEXT`.
- `jiraConfigurado()` es verdadero solo con `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` y
  `JIRA_PROJECT_KEY`. Sin configuración, los reportes quedan `PENDIENTE` (no se pierden) y se
  envían cuando se configure.
- Cada 10 minutos, un proceso (`setInterval(...).unref()`):
  1. reenvía hasta 20 reportes `PENDIENTE` (los más antiguos primero, con espera creciente según
     `intentos`);
  2. actualiza `jira_estado` de los reportes enviados en los últimos 30 días, consultando Jira.
- Correo de confirmación al usuario cuando el reporte obtiene su `jira_key` (en el momento o en el
  reintento). Un fallo de correo no deshace nada.
- Se registra en `audit_log` la creación del reporte (sin el detalle).

### Configuración (Render, API)

`JIRA_BASE_URL` (p. ej. `https://estacionados.atlassian.net`), `JIRA_EMAIL`, `JIRA_API_TOKEN`
(secreto; lo pega el dueño de la cuenta en el panel de Render, nunca en el chat ni en el
repositorio), `JIRA_PROJECT_KEY` (p. ej. `SOP`), `JIRA_ISSUE_TYPE` (opcional).

Creación del sitio de Jira: la hace el usuario con **el correo de la empresa** (no el personal), que
también será `JIRA_EMAIL` (cuenta de Atlassian gratuita, proyecto «Soporte
Estacionados» con clave `SOP`, token de API en id.atlassian.com). La guía va en el informe final.

### Textos legales

La política de privacidad debe mencionar que los reportes de soporte (y el nombre y correo de quien
reporta) se procesan en Jira, de Atlassian, como proveedor.

## Seguridad (OWASP)

- Control de acceso: solo los roles indicados; el dueño solo puede referir sus propios
  estacionamientos; «Mis reportes» filtra por `usuario_id` de la sesión.
- Validación estricta de entrada (Zod `.strict()`, largos máximos).
- Sin inyección hacia Jira: el texto viaja como nodos de texto ADF; el resumen se recorta y se
  limpian saltos de línea.
- Secretos solo en variables de entorno; `ultimo_error` no incluye cabeceras ni el token.
- Límite de envíos por usuario e IP.
- Correo de confirmación con escape HTML del asunto (`utils/html.js`).

## Pruebas

Backend (node:test, con la base de pruebas): validación; control de rol; estacionamiento ajeno
rechazado; reporte queda `PENDIENTE` si Jira falla o no está configurado; reintento lo envía y fija
`jira_key`; correo se envía una sola vez; límite por usuario; el cuerpo ADF contiene el texto del
usuario como texto plano; «Mis reportes» no muestra datos de otros ni `ultimo_error`. Las pruebas
borran sus datos. Frontend (Vitest): el formulario valida, muestra campo según rol, y la lista
muestra «Recibido» sin número y el número cuando existe.

## Lo que queda a criterio de quien implemente

Ubicación exacta del botón y estilos (siguiendo `DESIGN.md`), nombres internos de funciones, y la
traducción de estados de Jira a «Recibido / En curso / Resuelto» (por categoría de estado de Jira:
`new`, `indeterminate`, `done`).
