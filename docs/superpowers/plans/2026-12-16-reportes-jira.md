# Reportes de problemas con Jira — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Conductores y dueños reportan problemas desde la app; cada reporte se guarda y se convierte en un issue de Jira Cloud, con reintento, estado y correo de confirmación.

**Architecture:** Tabla `reportes_soporte` como copia local; `jira.service.js` arma el issue (ADF) y habla con Jira vía `fetch`; `reporte.service.js` crea, reenvía pendientes y refresca estados (proceso cada 10 min); rutas `/api/reportes`; en el frontend, un panel `ReportarProblema.jsx` abierto desde la cabecera.

**Tech Stack:** Node 20 + Express + pg + Zod + node:test/supertest; React + Vitest/Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-16-reportes-jira-design.md`

## Global Constraints

- Nombre de la función: **reportes** (`reportes_soporte`, `/api/reportes`); «ticket» sigue siendo el ticket de estacionamiento.
- Roles que reportan: `USUARIO` (conductor) y `CLIENTE` (dueño). Ningún otro.
- Categorías: `PAGO`, `RESERVA`, `CUENTA`, `ESTACIONAMIENTO`, `OTRO`. Asunto 5–120, detalle 10–2000, referencia ≤ 40.
- Límite: 5 reportes por usuario por hora.
- Variables: `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY`, `JIRA_ISSUE_TYPE` (default `Task`). Configurado solo si las cuatro primeras existen.
- Nunca se llama a Jira real ni se envía correo real bajo `NODE_TEST_CONTEXT`.
- `ultimo_error` y el token nunca salen en respuestas ni en el ticket.
- Las pruebas borran los datos que crean. Commits terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No incluir `backend/src/validation/parking.schema.js` ni carpetas sin seguimiento.
- Tests backend: `LOG_LEVEL=silent node --test --test-concurrency=1 src/__tests__/<archivo>` con Postgres de pruebas en Docker (puerto 5433) y migraciones aplicadas.

## Review Focus

1. Jira devuelve 400/401/5xx o se demora: el reporte queda `PENDIENTE`, el usuario recibe 201 y no ve error → prueba en Task 3.
2. Dos procesos de reintento a la vez (o reintento mientras se crea) no generan dos issues para el mismo reporte → `enviarPendientes` toma filas con `FOR UPDATE SKIP LOCKED` y la creación inmediata marca antes de responder; prueba en Task 3.
3. Texto con saltos de línea, `<script>` o caracteres de marcado en asunto/detalle: el resumen de Jira queda en una línea ≤ 255 y el detalle va como nodos de texto → prueba en Task 2.
4. Dueño envía `estacionamientoId` de otro dueño o inexistente → 400 sin crear nada; prueba en Task 3.
5. Usuario borrado después de reportar: el reporte se conserva (`ON DELETE SET NULL`) y el reintento no falla → prueba en Task 3.

---

### Task 1: Migración y configuración

**Files:**
- Create: `backend/migrations/1789340000021_reportes_soporte.js`
- Modify: `backend/src/config/env.js`
- Test: `backend/src/__tests__/reportes.test.js` (primer bloque)

**Interfaces:**
- Produces: tabla `reportes_soporte` (columnas del spec; `envio` CHECK IN ('PENDIENTE','ENVIADO') default 'PENDIENTE'; `rol` CHECK IN ('USUARIO','CLIENTE'); `categoria` CHECK; columna extra `jira_estado_categoria VARCHAR(20) NULL`; índice en `(envio, created_at)` y en `usuario_id`); `env.jira = { baseUrl, email, apiToken, projectKey, issueType }`; `jiraConfigurado(e = env): boolean`.

- [ ] **Step 1: Test** `describe('jiraConfigurado')`: falso con `{jira:{baseUrl:'',...}}`; verdadero con las cuatro; `issueType` cae a `'Task'`; `baseUrl` sin `/` final.
- [ ] **Step 2: Run** → FAIL (no exporta `jiraConfigurado`).
- [ ] **Step 3: Implement** migración (`down = false`, como las demás) y `env.jira`/`jiraConfigurado` en `env.js`.
- [ ] **Step 4: Run** `npx node-pg-migrate up -m migrations` y el test → PASS.
- [ ] **Step 5: Commit** `feat(reportes): tabla de reportes y configuración de Jira`.

### Task 2: Cliente de Jira

**Files:**
- Create: `backend/src/services/jira.service.js`
- Test: `backend/src/__tests__/jira.test.js`

**Interfaces:**
- Produces:
  - `construirIssue(reporte, ctx) -> { fields }` con `reporte={id,rol,categoria,asunto,detalle,referencia,created_at}`, `ctx={nombre,email,estacionamiento:{nombre,direccion}|null}`. `fields.project={key}`, `fields.issuetype={name}`, `fields.summary` = `[Conductor|Dueño] <Categoría legible> — <asunto>` sin saltos, recortado a 255; `fields.labels=['estacionados','conductor'|'dueno', categoria.toLowerCase()]`; `fields.description` ADF `{type:'doc',version:1,content:[párrafos]}`, un párrafo por línea del detalle y párrafos de datos (Reportado por, Correo, Rol, Referencia/Estacionamiento, Reporte interno, Fecha).
  - `clienteJira = { async crear(fields) -> {key}, async estado(key) -> {nombre, categoria} }` (categoria = `statusCategory.key`). Lanza `Error` en respuesta no-2xx (mensaje con el código HTTP, sin cabeceras). `fetch` con `Authorization: Basic base64(email:token)`, `Accept/Content-Type: application/json`, `signal: AbortSignal.timeout(8000)`. `estado` usa `GET /rest/api/3/issue/{key}?fields=status`.
  - Bajo `NODE_TEST_CONTEXT` o sin `jiraConfigurado()`, `crear`/`estado` lanzan `Error('Jira no configurado')` (las pruebas reemplazan los métodos con `mock.method`).

- [ ] **Step 1: Tests**: summary de conductor `'[Conductor] Pago — No me cobró'`; dueño usa `'[Dueño]'` y etiqueta `dueno`; asunto con `"a\nb"` → summary sin `\n`; detalle con `<script>x</script>\nlinea2` → dos párrafos cuyo nodo es `{type:'text',text:'<script>x</script>'}`; ningún nodo de texto vacío (ADF lo rechaza); `crear` lanza sin configuración.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `jira.service.js`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(reportes): cliente de Jira y armado del issue`.

### Task 3: Servicio y rutas de reportes

**Files:**
- Create: `backend/src/services/reporte.service.js`, `backend/src/routes/reporte.routes.js`, `backend/src/validation/reporte.schema.js`
- Modify: `backend/src/app.js` (montar `/api/reportes`), `backend/src/server.js` (iniciar proceso)
- Test: `backend/src/__tests__/reportes.test.js`

**Interfaces:**
- Consumes: `construirIssue`, `clienteJira` (Task 2); `jiraConfigurado` (Task 1); `sendMail`; `escapeHtml`; `registrarAuditoria(usuarioId, accion, entidad, entidadId, detalle)`; `ErrorNegocio`.
- Produces:
  - `crearReporteSchema` (Zod `.strict()`): `categoria`, `asunto`, `detalle`, `referencia?`, `estacionamientoId?` (uuid).
  - `crearReporte(usuario:{id,rol}, datos) -> {id, jiraKey|null, estado:'RECIBIDO'|...}`: valida propiedad del estacionamiento (si no es del dueño o el rol es USUARIO → `ErrorNegocio('Estacionamiento no válido')`); inserta; llama `enviarReporte(id)` capturando errores.
  - `enviarReporte(id) -> boolean`: en una transacción toma la fila `PENDIENTE` `FOR UPDATE SKIP LOCKED`; arma el issue (nombre/correo del usuario si existe, si no "Usuario eliminado"); `clienteJira.crear`; guarda `jira_key`, `envio='ENVIADO'`; si falla: `intentos+1`, `ultimo_error` (≤ 300 chars). Tras confirmar, envía correo de confirmación si hay usuario (fallo de correo solo se registra).
  - `enviarPendientes(limite=20)`: pendientes por `created_at`, saltando los que tienen `updated_at > now() - (intentos² minutos)`.
  - `actualizarEstados()`: enviados de los últimos 30 días → `jira_estado` = nombre del estado.
  - `misReportes(usuarioId) -> [{id,categoria,asunto,jiraKey,estado,createdAt}]` (máx 50), donde `estado` = `'RECIBIDO'` si no hay key, si no según categoría Jira: `new`→`RECIBIDO`, `indeterminate`→`EN_CURSO`, `done`→`RESUELTO` (lee `jira_estado_categoria`).
  - `iniciarProcesoReportes()`: `setInterval(() => enviarPendientes().then(actualizarEstados), 10*60000).unref()`; no corre bajo `NODE_TEST_CONTEXT`.
  - Rutas: `POST /api/reportes` (`auth`, `roles('USUARIO','CLIENTE')`, limitador 5/h por `req.user.id`, `validateBody`) → 201; `GET /api/reportes/mios` → 200, `no-store`.

- [ ] **Step 1: Tests** (usuarios creados con prefijo y borrados en `after`):
  - conductor crea reporte con Jira mockeado → 201, `jiraKey:'SOP-1'`, fila `ENVIADO`, `sendMail` llamado 1 vez con el key en el asunto.
  - Jira lanza → 201, `jiraKey:null`, fila `PENDIENTE`, `intentos=1`; luego `enviarPendientes()` con Jira ok → `ENVIADO` y correo 1 vez.
  - dos `enviarReporte(id)` en paralelo → `clienteJira.crear` llamado 1 vez.
  - dueño con estacionamiento ajeno → 400; conductor con `estacionamientoId` → 400.
  - rol `ADMIN` y `SOPORTE` → 403; sin sesión → 401; campo extra → 400; asunto de 4 chars → 400.
  - 6.º reporte en la hora → 429.
  - usuario borrado tras reportar → `enviarPendientes()` no lanza y lo envía.
  - `GET /mios` solo trae los propios, sin `ultimo_error`, con `estado:'RECIBIDO'` para pendiente y `'EN_CURSO'` tras `actualizarEstados()` con categoría `indeterminate`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** schema, servicio, rutas, montaje en `app.js`, inicio en `server.js`.
- [ ] **Step 4: Run** el archivo y luego la suite backend completa → PASS.
- [ ] **Step 5: Commit** `feat(reportes): crear, reenviar y listar reportes`.

### Task 4: Panel «Reportar un problema»

**Files:**
- Create: `frontend/src/ReportarProblema.jsx`, `frontend/src/ReportarProblema.test.jsx`
- Modify: `frontend/src/App.jsx` (botón en `Header` vía prop `onReportar`, icono `flag`, texto «Reportar un problema»; panel visible como `SeguridadCuenta`, solo para `USUARIO` y `CLIENTE`), `frontend/src/index.css` si hace falta.

**Interfaces:**
- Consumes: `POST /reportes`, `GET /reportes/mios`, `GET /parking/mine` (solo dueño).
- Produces: `<ReportarProblema rol="USUARIO"|"CLIENTE" onCerrar={fn}/>`.

- [ ] **Step 1: Tests**: conductor ve «Código del ticket o reserva» y no ve «Estacionamiento»; dueño ve el selector con sus recintos (de `/parking/mine`); enviar con asunto corto muestra error y no llama a la API; envío ok muestra «Recibimos tu reporte» y recarga la lista; lista muestra `SOP-12` · `En curso` y un pendiente como `Recibido` sin número; error de la API (429) muestra su mensaje.
- [ ] **Step 2: Run** `npx vitest run src/ReportarProblema.test.jsx` → FAIL.
- [ ] **Step 3: Implement** componente y conexión en `App.jsx` (labels asociados, `maxLength`, contador de caracteres del detalle).
- [ ] **Step 4: Run** test, suite frontend y `npm run build` → PASS.
- [ ] **Step 5: Commit** `feat(reportes): panel para reportar un problema`.

### Task 5: Textos legales y documentación

**Files:**
- Modify: `frontend/src/legal/contenido.js` (o el archivo donde la política lista proveedores), `README.md` (variables `JIRA_*` y cómo crear el sitio).
- Test: tests existentes de las páginas legales.

- [ ] **Step 1:** Agregar a la política de privacidad: los reportes de soporte (asunto, detalle, nombre, correo y rol de quien reporta) se gestionan en Jira, de Atlassian, como proveedor de mesa de ayuda.
- [ ] **Step 2:** README: sección «Reportes y Jira» con las variables y los pasos (crear sitio gratuito con el correo de la empresa, proyecto clave `SOP`, token en id.atlassian.com, cargar variables en Render).
- [ ] **Step 3: Run** suite frontend → PASS.
- [ ] **Step 4: Commit** `docs(reportes): política de privacidad y configuración de Jira`.

## Cierre

- Suite backend completa y frontend completa en verde; `npm run build` ok.
- Informe de seguridad de la entrega (política OWASP).
