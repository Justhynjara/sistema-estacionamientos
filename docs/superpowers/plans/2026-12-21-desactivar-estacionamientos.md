# Desactivar estacionamientos — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** El administrador puede desactivar y volver a activar un estacionamiento (con historial o sin él) desde su panel.

**Architecture:** Reutiliza la columna existente `estacionamientos.estado`; el mapa, la búsqueda, emitir, reservar y arrendar ya la exigen. Se agrega un endpoint de administrador con auditoría y un botón con confirmación; el dueño ve la etiqueta «Desactivado».

**Tech Stack:** Node/Express + PostgreSQL (node:test + supertest), React/Vite (Vitest + Testing Library).

**Spec:** docs/superpowers/specs/2026-12-21-desactivar-y-cobro-mensual-design.md (solo «PR 1 — Desactivar»; la marca `suspendido_por_deuda` es del PR 2).

## Global Constraints

- Ruta: `PATCH /api/admin/parking/:id/estado`, cuerpo `{ "estado": boolean }`, solo rol ADMIN.
- Auditoría: acción `estacionamiento.desactivar` o `estacionamiento.activar`, entidad `estacionamiento`.
- Desactivar no toca tickets ni ventas; los autos que ya están adentro se siguen cobrando.
- Textos en español con ortografía completa; botón «Desactivar» / «Activar»; etiqueta «Desactivado».
- Commits sin línea Co-Authored-By.

## Review Focus

1. Desactivado y luego emitir ticket nuevo → 4xx (ya lo bloquea `createTicket`; se fija con un test).
2. Desactivado → no aparece en `GET /api/parking` (público) y sí en `GET /api/admin/parking` con `estado:false`.
3. Cobrar la salida de un ticket ACTIVO de un estacionamiento desactivado sigue funcionando.
4. `estado` no booleano (`"no"`, ausente) → 400 por validación.
5. Id inexistente → 404.

---

### Task 1: Endpoint de administrador

**Files:**
- Modify: `backend/src/controllers/parking.controller.js` (nueva `updateEstado`)
- Modify: `backend/src/validation/parking.schema.js` (nuevo `updateEstadoSchema`)
- Modify: `backend/src/routes/admin.routes.js`
- Test: `backend/src/__tests__/admin.test.js` (nuevo `describe('admin: desactivar estacionamientos')`)

**Interfaces:**
- Produces: `PATCH /api/admin/parking/:id/estado` → 200 con la fila (`conHorario`), 400 cuerpo inválido, 404 inexistente, 403 no admin.

- [ ] **Step 1: Tests que fallan** — en un estacionamiento de prueba con un ticket ACTIVO:
  - `PATCH … {estado:false}` → 200 y `body.estado === false`; auditoría con acción `estacionamiento.desactivar`.
  - `GET /api/parking` no lo incluye; `GET /api/admin/parking` lo incluye con `estado:false`.
  - `POST` de emitir ticket en ese estacionamiento (como su dueño) → status ≥ 400.
  - Cerrar el ticket ACTIVO existente → 200.
  - `PATCH … {estado:true}` → 200, vuelve a `GET /api/parking`; acción `estacionamiento.activar`.
  - `{estado:"no"}` y `{}` → 400; id inexistente → 404; token no admin → 403.
  - Limpiar todo lo creado en `after`.
- [ ] **Step 2:** `npm test` en backend → FAIL (404 de ruta).
- [ ] **Step 3:** `updateEstadoSchema = z.object({ estado: z.boolean() }).strict()`; `updateEstado(req,res)`: `UPDATE estacionamientos SET estado=$1 WHERE id=$2 RETURNING *`, 404 si no hay fila, auditoría, `emitCupos` como en las otras actualizaciones si existe ese patrón, responde `conHorario(fila)`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(admin): desactivar y activar estacionamientos`.

### Task 2: Botón en el panel de administrador y etiqueta para el dueño

**Files:**
- Modify: `frontend/src/AdminPanel.jsx`
- Modify: `frontend/src/ClientePanel.jsx` (etiqueta en la lista de sus estacionamientos)
- Test: `frontend/src/AdminPanel.test.jsx`

**Interfaces:**
- Consumes: el endpoint de la Task 1.

- [ ] **Step 1: Tests que fallan** (`describe('AdminPanel — desactivar estacionamiento')`):
  - Con `estado:true`, botón con nombre accesible `Desactivar Estacionamiento Centro`; tras `confirm` → `api.patch('/admin/parking/p1/estado', { estado: false })`.
  - Con `estado:false`, la fila muestra «Desactivado» y el botón `Activar Estacionamiento con historial` llama con `{ estado: true }` sin pedir confirmación.
  - Si se cancela el `confirm`, no se llama a `api.patch`.
- [ ] **Step 2:** `npx vitest run src/AdminPanel.test.jsx` → FAIL.
- [ ] **Step 3:** Botón `secondary small` junto a «Eliminar»; texto de confirmación: «¿Desactivar "{nombre}"? Dejará de aparecer en el mapa y no podrá emitir tickets nuevos. Sus ventas se conservan y puedes volver a activarlo.»; etiqueta «Desactivado» junto al nombre; error con el mismo patrón `alert` que eliminar. En `ClientePanel.jsx`, etiqueta «Desactivado por el administrador» si `estado === false`.
- [ ] **Step 4:** `npx vitest run` (toda la suite del frontend) → PASS.
- [ ] **Step 5:** Commit `feat(web): botón Desactivar/Activar estacionamiento en el panel de administrador`.
