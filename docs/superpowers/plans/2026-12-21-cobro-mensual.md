# Cobro mensual con avisos y suspensión — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Avisar a los dueños antes y después del vencimiento de su liquidación y suspender automáticamente sus estacionamientos si el atraso supera 15 días, reactivándolos al pagar.

**Architecture:** Funciones puras de calendario (`cobranza.service.js`) decididas por fecha de Chile; un paso `procesarCobranza` en el barrido horario existente que registra cada aviso una sola vez en `avisos_cobro` y envía el correo; la suspensión reutiliza `estacionamientos.estado` más la marca `suspendido_por_deuda`.

**Tech Stack:** Node/Express, PostgreSQL + node-pg-migrate, node:test; React + Vitest.

**Spec:** docs/superpowers/specs/2026-12-21-desactivar-y-cobro-mensual-design.md (PR 2). Rama `cobro-mensual`, sobre `cobro-mensual-y-desactivar` (PR #84).

## Global Constraints

- Vence = fecha de emisión en Chile + 10 días. `d` = días entre hoy (Chile) y `vence_en`.
- Avisos (tipo → ventana): `PREAVISO` últimos 3 días del mes, si el estimado tiene saldo > 0; `VENCE_PRONTO` −3 ≤ d < 0; `VENCIMIENTO` 0 ≤ d < 10; `AVISO_SUSPENSION` 10 ≤ d < 16; `SUSPENDIDO` d ≥ 16 **y** `AVISO_SUSPENSION` registrado hace ≥ 5 días.
- Cada aviso una vez por (cliente, periodo, tipo). Correo solo a dueños activos; el aviso en el panel se calcula en vivo.
- Suspender: `estado=false, suspendido_por_deuda=true` en sus estacionamientos activos; auditoría `cobranza.suspender`.
- Reactivar al quedar sin liquidaciones PENDIENTE con d ≥ 16: solo los `suspendido_por_deuda`; auditoría `cobranza.reactivar`. Activar a mano (PR 1) limpia la marca y no se vuelve a suspender en ese periodo.
- Solo liquidaciones `PENDIENTE`. No se toca el contrato. Commits sin Co-Authored-By.

## Review Focus

1. Barrido que no corrió unos días: con d = 20 sin aviso previo se envía `AVISO_SUSPENSION` y **no** se suspende hasta 5 días después.
2. Dueño desactivado (`usuarios.activo=false`): no recibe correos, pero el aviso sí se registra.
3. Pago de una liquidación cuando hay otra también vencida > 15 días: no se reactiva.
4. Cambio de mes y de año en el preaviso (29–31 de diciembre → periodo 2026-12).
5. Liquidación `A_FAVOR_DUENO` o `SIN_MOVIMIENTO`: nunca avisos ni suspensión.

---

### Task 1: Migración y calendario puro

**Files:** Create `backend/migrations/1789340000025_cobranza.js`, `backend/src/services/cobranza.service.js`, `backend/src/__tests__/cobranza-calendario.test.js`; Modify `backend/src/services/liquidacion.service.js` (INSERT guarda `vence_en`).

**Interfaces — Produces:** `hoyChile(ahora: Date): string 'YYYY-MM-DD'`; `sumarDias(fecha: string, n: number): string`; `diasEntre(desde: string, hasta: string): number`; `etapaCobranza(venceEn: string, hoy: string): 'VENCE_PRONTO'|'VENCIMIENTO'|'AVISO_SUSPENSION'|'SUSPENDER'|null`; `enPreaviso(hoy: string): boolean`; `PLAZO_PAGO_DIAS = 10`.

- [ ] Tests (puros, sin base): `etapaCobranza('2027-02-11', d)` para hoy 07→null, 08→VENCE_PRONTO, 11→VENCIMIENTO, 20→VENCIMIENTO, 21→AVISO_SUSPENSION, 26→AVISO_SUSPENSION, 27→SUSPENDER; `enPreaviso` true en 2026-12-29/30/31 y 2027-02-26/27/28, false en 2026-12-28 y 2027-01-01; `sumarDias('2026-12-25', 10) === '2027-01-04'`; `hoyChile(new Date('2027-01-01T02:30:00Z')) === '2026-12-31'`.
- [ ] Migración: `estacionamientos.suspendido_por_deuda BOOLEAN NOT NULL DEFAULT FALSE`; `liquidaciones.vence_en DATE` + backfill `(created_at AT TIME ZONE 'America/Santiago')::date + 10`; tabla `avisos_cobro(id uuid pk, cliente_id uuid NOT NULL REFERENCES usuarios ON DELETE CASCADE, periodo DATE NOT NULL, tipo VARCHAR(20) CHECK (tipo IN ('PREAVISO','VENCE_PRONTO','VENCIMIENTO','AVISO_SUSPENSION','SUSPENDIDO')), creado_en TIMESTAMPTZ DEFAULT NOW(), UNIQUE(cliente_id,periodo,tipo))`. `down = false`.
- [ ] Commit `feat(cobranza): calendario de vencimiento y migración`.

### Task 2: Avisos, suspensión y reactivación

**Files:** Modify `cobranza.service.js`, `liquidacion.service.js` (barrido llama `procesarCobranza`; `marcarLiquidacion` llama `reactivarSiCorresponde`), `payment.service.js` (`aplicarPagoLiquidacion` → `reactivarSiCorresponde` cuando `resultado==='pagada'`), `parking.controller.js` (`updateEstado` con `estado=true` también pone `suspendido_por_deuda=false`); Test `backend/src/__tests__/cobranza.test.js`.

**Interfaces — Produces:** `procesarCobranza({ ahora }): Promise<{ avisos: number, suspendidos: number }>`; `reactivarSiCorresponde(clienteId, ahora?): Promise<number>` (estacionamientos reactivados).

- [ ] Tests con base y correo simulado (`mock.method(transporteCorreo,'enviar',…)`), dueño + 2 recintos + liquidación PENDIENTE con `vence_en` fijado:
  - hoy = vence−3 → un `VENCE_PRONTO` y un correo; segunda pasada el mismo día → nada nuevo.
  - hoy = vence+10 → `AVISO_SUSPENSION`; hoy = vence+16 con aviso de hace 6 días → recintos `estado=false, suspendido_por_deuda=true`, aviso `SUSPENDIDO`, correo.
  - hoy = vence+20 sin aviso previo → solo `AVISO_SUSPENSION`, sin suspender (Review Focus 1).
  - dueño inactivo → aviso registrado, 0 correos.
  - liquidación `A_FAVOR_DUENO` vencida → nada.
  - pagar (marcar PAGADA) → recintos reactivados; un recinto desactivado a mano antes de la suspensión sigue desactivado.
  - con otra PENDIENTE vencida > 15 días, marcar una pagada → no reactiva.
  - preaviso: el 30 del mes, dueño con contrato firmado y tickets del mes → un `PREAVISO`; sin ingresos → ninguno.
- [ ] Implementar; correos con asunto `Tu liquidación de {mes} — …` y texto según tipo, con enlace `${env.frontendUrl}/?panel=pagos`.
- [ ] `npm test` (backend) verde; commit `feat(cobranza): avisos por correo, suspensión automática y reactivación al pagar`.

### Task 3: API para los paneles

**Files:** Modify `liquidacion.service.js`; Test en `cobranza.test.js`.

**Interfaces — Produces:** `GET /api/liquidaciones` agrega `aviso: { tipo, texto, liquidacion_id?, vence_en?, dias? } | null`; `GET /api/liquidaciones/admin` agrega por fila `vence_en` y `cobranza: 'AL_DIA'|'POR_VENCER'|'VENCIDA'|'SUSPENDIDA'`.

- [ ] Tests: dueño suspendido → `aviso.tipo==='SUSPENDIDO'`; PENDIENTE con d=−2 → `VENCE_PRONTO` con `dias===2`; sin deuda fuera de preaviso → `null`. Admin: fila suspendida → `SUSPENDIDA`; pagada → `AL_DIA`.
- [ ] Commit `feat(cobranza): estado de cobranza para el dueño y el administrador`.

### Task 4: Paneles

**Files:** Create `frontend/src/AvisoCobro.jsx` + test; Modify `ClientePanel.jsx` (aviso arriba de las pestañas, botón «Ir a pagar» → pestaña pagos), `LiquidacionesTab.jsx` (columna «Cobranza» con badge y «Vence {fecha}») + test.

- [ ] Tests: `AvisoCobro` con `SUSPENDIDO` muestra texto y botón «Ir a pagar» que llama `onIrAPagar`; con `null` no renderiza; admin muestra «Suspendida».
- [ ] `npx vitest run` y `npm run build` verdes; commit `feat(web): avisos de cobro en el panel del dueño y estado de cobranza para el administrador`.
