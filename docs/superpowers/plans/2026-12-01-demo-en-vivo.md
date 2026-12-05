# Demo en vivo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pestaña "En vivo" con los conectados en tiempo real, más un ambiente demo (Neon + Render) poblado y un simulador de carga de 300+ visitantes y autos con patentes.

**Architecture:** La web abre un único socket compartido en todas las páginas y le informa la sección; el backend cuenta conexiones por sección en memoria (con muestras cada 10 s y máximo) y lo expone a ADMIN por REST. Scripts Node aparte pueblan la base demo y generan carga real por HTTP y Socket.io.

**Tech Stack:** Express + Socket.io 4.8 (backend), React 18 + socket.io-client 4.8.3 (frontend), node:test, Vitest, Neon (rama solo esquema), Render.

**Spec:** `docs/superpowers/specs/2026-12-01-demo-en-vivo-design.md`

## Global Constraints

- El panel no muestra "simulado" ni distingue bots: total + desglose por sección. Sin tarjeta de autos.
- Secciones permitidas: `busqueda`, `ticket`, `duenio`, `admin`, `soporte`, `otra` (cualquier otro valor → `otra`).
- Muestras cada 10 s, historial de 30 min (180 muestras); el panel refresca cada 2 s.
- Sin IP, cookie ni identidad en la presencia; nada de presencia se persiste.
- Sin clave de bots ni excepciones a los límites de peticiones.
- Datos de demo: dominio de correo `demo.example.com`; contraseñas aleatorias en `backend/scripts/demo/.credenciales-demo.json` (gitignored); estacionamientos en Curicó.
- `poblar.mjs` se niega a correr si existe algún usuario cuyo email no termine en `@demo.example.com`.
- Cambios en Neon y Render se confirman con el usuario antes de ejecutarlos.
- Commits solo con los archivos de cada tarea; nunca `backend/src/validation/parking.schema.js`. Firma `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Una pestaña que navega de búsqueda a panel no debe contarse dos veces (cambia de sección, no suma). → Task 1.
2. Un cliente que manda una sección inventada o un objeto no debe romper el conteo. → Task 1.
3. Un no-ADMIN que pide `/admin/presencia` recibe 403. → Task 1.
4. La página de búsqueda no debe abrir un segundo socket (BuscarCercanos usaba el suyo). → Task 2.
5. Correr `poblar.mjs` contra producción por error no debe escribir nada. → Task 4.

---

### Task 1: Presencia en el backend

**Files:** Create `backend/src/services/presencia.service.js`, `backend/src/__tests__/presencia.test.js`; Modify `backend/src/sockets/parking.socket.js`, `backend/src/server.js`, `backend/src/controllers/admin.controller.js`, `backend/src/routes/admin.routes.js`.

**Interfaces — Produces:**
- `crearPresencia({ ahora = () => Date.now() })` → `{ conectar(id), seccion(id, valor), desconectar(id), muestrear(), reiniciarMaximo(), resumen() }`
- `resumen()` → `{ total, porSeccion: {busqueda,ticket,duenio,admin,soporte,otra}, maximo: { valor, en: ISO|null }, historial: [{ en: ISO, valor }] }` (≤180)
- singleton `presencia` exportado; socket events: cliente emite `presencia` con un string.
- `GET /api/admin/presencia` → `resumen()`; `POST /api/admin/presencia/reiniciar-maximo` → `{ ok: true }`, auditado `presencia.reiniciar_maximo`.

- [ ] Step 1: tests (unitarios de `crearPresencia` con `ahora` falso + API): conectar sin sección cuenta en `otra`; `seccion(id,'busqueda')` mueve de sección sin sumar; valor inválido (`'x'`, `{}`) → `otra`; desconectar resta; máximo guarda valor y hora y no baja al desconectar; `reiniciarMaximo` lo deja en el total actual; historial con tope 180; API 200 para ADMIN, 403 para CLIENTE, 401 sin sesión; reiniciar queda en audit_log.
- [ ] Step 2: correr → FAIL.
- [ ] Step 3: implementar; en `registerSockets` llamar `conectar`/`seccion`/`desconectar`; en `server.js` `setInterval(muestrear, 10000).unref()`.
- [ ] Step 4: suite backend → PASS. Step 5: commit.

### Task 2: Socket compartido y reporte de sección en la web

**Files:** Create `frontend/src/services/socket.js`, `frontend/src/utils/presencia.js` (+ test); Modify `frontend/src/App.jsx`, `frontend/src/BuscarCercanos.jsx`, `frontend/src/App.test.jsx`.

**Interfaces — Produces:** `obtenerSocket()` (singleton `io(API_ORIGIN)`); `seccionActual({ user, ticketCodigo, vista })` → una de las 6 secciones; `usePresencia(seccion)` emite `presencia` al conectar/reconectar y al cambiar.

- [ ] Step 1: tests: `seccionActual` → `busqueda` sin sesión; `ticket` con código y sin sesión de dueño; `duenio`/`admin`/`soporte` por rol; `otra` en legal/postular. App: con sesión ADMIN emite `presencia` `admin` (socket mockeado).
- [ ] Step 2: FAIL. Step 3: implementar; BuscarCercanos usa `obtenerSocket()` y en el cleanup solo quita sus listeners (no desconecta).
- [ ] Step 4: suite frontend PASS. Step 5: commit.

### Task 3: Pestaña "En vivo"

**Files:** Create `frontend/src/EnVivoTab.jsx`, `frontend/src/EnVivoTab.test.jsx`; Modify `frontend/src/AdminPanel.jsx` (TABS + render), `frontend/src/index.css`.

**Interfaces — Consumes:** `GET /admin/presencia`, `POST /admin/presencia/reiniciar-maximo` (Task 1).

- [ ] Step 1: tests (timers falsos): muestra el total y "Máximo de la sesión" con su hora; desglose "Dónde están" con etiquetas Búsqueda / Ticket escaneado / Panel de dueños / Administración / Soporte / Otras páginas; vuelve a pedir cada 2 s; "Reiniciar máximo" llama al POST y recarga; error de red muestra aviso sin romper; no aparece el texto "simulado".
- [ ] Step 2: FAIL. Step 3: implementar (gráfico SVG propio, sin librerías). Step 4: PASS + revisar en navegador local. Step 5: commit.

### Task 4: Scripts de demo

**Files:** Create `backend/scripts/demo/lib.mjs`, `backend/scripts/demo/poblar.mjs`, `backend/scripts/demo/simular.mjs`, `backend/src/__tests__/demo-scripts.test.js`; Modify `backend/package.json` (devDependency `socket.io-client@4.8.3`), `.gitignore` (`backend/scripts/demo/.credenciales-demo.json`).

**Interfaces — Produces (lib.mjs):** `generarPatente(rng)` → `'BBCD12'` o `'AB1234'` (las nuevas, sin vocales); `baseEsDemo(pool)` → `true` si no hay usuarios fuera de `@demo.example.com`; `ESTACIONAMIENTOS_CURICO` (12 con lat/lng/nombre/dirección/cupo/precio).

- [ ] Step 1: tests: 1000 patentes pasan `esPatenteValida` del backend; `baseEsDemo` false con un usuario real, true con solo demo o vacía; `poblar` ejecutado contra la base de pruebas con un usuario real aborta sin insertar nada.
- [ ] Step 2: FAIL. Step 3: implementar `poblar.mjs` (`--borrar` opcional; crea admin, soporte, 8 dueños, 12 estacionamientos, 14 días de tickets cerrados con métodos variados; guarda credenciales) y `simular.mjs` (`--api`, `--visitantes N`, `--autos`; visitantes: socket con sección `busqueda` + `/parking/nearby` + `/parking/:id`, permanencia 1–6 min con reemplazo; autos: login de dueños, emite tickets con `generarPatente` y cobra tras 2–8 min; Ctrl+C cierra sockets y cobra lo abierto).
- [ ] Step 4: PASS; probar `simular.mjs --visitantes 50 --autos` contra Docker local y ver el número en "En vivo"; limpiar. Step 5: commit.

### Task 5: Ambiente demo (Neon + Render) — con confirmación del usuario

- [ ] Step 1: pedir confirmación y crear rama Neon `demo` solo esquema en `sistema-estacionamientos`.
- [ ] Step 2: pedir confirmación y crear `estacionamientos-api-demo` y `estacionamientos-web-demo` (mismos comandos que producción, autodeploy desde `main`), variables propias (secretos generados, nunca mostrados).
- [ ] Step 3: verificar `/health`, migraciones aplicadas; correr `poblar.mjs` contra la demo; login de admin demo en la web demo.
- [ ] Step 4: prueba de carga real con `--visitantes 300 --autos` durante 5 min; registrar memoria/latencia en logs de Render; detener y confirmar que no quedan tickets abiertos.

### Task 6: Seguridad y entrega

- [ ] Semgrep, Gitleaks, `npm audit`/Trivy, suites completas, prueba dinámica: no-ADMIN no ve presencia; secciones inválidas; datos de prueba limpios. Commit + push + CI.
