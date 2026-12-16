# Liquidación mensual de los dueños — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada mes, calcular y guardar lo que cada dueño debe (20 % de sus ingresos menos las reservas ya recaudadas), mostrárselo en su panel y dejarlo pagar con Webpay Plus.

**Architecture:** Tabla `liquidaciones` con un registro fijo por dueño y mes. Un servicio calcula (`liquidacion.service.js`), un barrido horario y la vista del dueño generan lo que falte, y el pago reutiliza Webpay y el retorno existentes (`payment.service.js`, tipo `LIQUIDACION`). Panel del dueño: pestaña "Pagos"; panel de administración: pestaña "Liquidaciones".

**Tech Stack:** Node/Express, PostgreSQL (node-pg-migrate), Zod v4, transbank-sdk (Webpay Plus), node:test + supertest; React 18 + Vite, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-14-liquidacion-mensual-design.md`

## Global Constraints

- Comisión: 20 % (IVA incluido); se guarda como `porcentaje = 20` en cada liquidación. Montos en CLP enteros (`Math.round`).
- Mes calendario en hora de Chile: `America/Santiago`.
- Ingresos = `tickets.monto` de tickets `CERRADO`/`PAGADO` con `fecha_salida` en el mes + pagos `RESERVA` `APROBADO` creados en el mes (los `REEMBOLSADO`/`REEMBOLSO_PENDIENTE` no cuentan). Reservas no usadas sí cuentan.
- Saldo = comisión − reservas. `> 0` → `PENDIENTE`; `< 0` → `A_FAVOR_DUENO`; ingresos 0 → `SIN_MOVIMIENTO`.
- Solo se genera si `contratoActivo()` y el dueño firmó la versión vigente (`CONTRATO_VERSION`); se cuentan movimientos desde `max(inicio del mes, firmado_en)`.
- El monto a pagar siempre se lee de la base, nunca del navegador.
- Sin recordatorios, vencimientos, suspensión, objeción, boletas ni Oneclick.
- Las pruebas limpian todos sus datos. La palabra "simulado" no aparece en los paneles. Textos en español con ortografía completa.

## Review Focus

1. Un ticket cobrado el 30 a las 23:30 hora de Chile (ya día 1 en UTC) debe contar en el mes del día 30 → prueba en Task 1.
2. Dueño que vuelve de Webpay dos veces con el mismo token (recarga) no paga dos veces ni ve error → prueba en Task 3.
3. Dueño que inicia dos pagos de la misma liquidación y ambos se aprueban: el segundo se anula en Webpay → prueba en Task 3.
4. Un dueño intenta pagar o ver la liquidación de otro → 404, prueba en Task 3.
5. El barrido corre varias veces el mismo mes (o dos instancias a la vez): una sola liquidación y un solo correo → prueba en Task 2.

---

### Task 1: Tabla y cálculo

**Files:**
- Create: `backend/migrations/1789340000020_liquidaciones.js`
- Create: `backend/src/services/liquidacion.service.js`
- Test: `backend/src/__tests__/liquidacion.test.js`

**Interfaces:**
- Produces:
  - Tabla `liquidaciones(id UUID PK default gen_random_uuid(), cliente_id UUID FK usuarios ON DELETE SET NULL, periodo DATE NOT NULL /*día 1*/, desde TIMESTAMPTZ, hasta TIMESTAMPTZ, cobrado_tickets NUMERIC(14,0), cantidad_tickets INT, cobrado_reservas NUMERIC(14,0), cantidad_reservas INT, ingresos NUMERIC(14,0), porcentaje NUMERIC(5,2), comision NUMERIC(14,0), saldo NUMERIC(14,0), estado VARCHAR(20) CHECK IN ('PENDIENTE','PAGADA','A_FAVOR_DUENO','TRANSFERIDA','SIN_MOVIMIENTO'), detalle JSONB /*[{estacionamiento_id,nombre,cobrado_tickets,cantidad_tickets,cobrado_reservas,cantidad_reservas}]*/, pagada_en TIMESTAMPTZ, marcada_por UUID, correo_enviado BOOLEAN DEFAULT FALSE, created_at)`, `UNIQUE (cliente_id, periodo)`.
  - `payments.tipo` CHECK pasa a `('COBRO','RESERVA','LIQUIDACION')`; columna `payments.liquidacion_id UUID REFERENCES liquidaciones ON DELETE SET NULL`.
  - `rangoMes(periodo: 'YYYY-MM') -> { inicio: Date, fin: Date }` (fin exclusivo, hora de Chile).
  - `periodoAnterior(ahora = new Date()) -> 'YYYY-MM'`.
  - `calcularLiquidacion(clienteId, periodo, { desde?: Date, db? }) -> { periodo, desde, hasta, cobrado_tickets, cantidad_tickets, cobrado_reservas, cantidad_reservas, ingresos, porcentaje: 20, comision, saldo, estado, detalle }` (no escribe nada).

- [ ] **Step 1: Write the failing tests** in `liquidacion.test.js` (crea un dueño, 2 recintos, tickets y pagos con `PREFIJO`; borra todo en `after`):
  - `'suma lo cobrado al salir y las reservas del mes, y descuenta las reservas del 20 %'`: tickets cerrados 10.000 y 5.000, 3 reservas aprobadas de 100 → `cobrado_tickets 15000`, `cobrado_reservas 300`, `ingresos 15300`, `comision 3060`, `saldo 2760`, `estado 'PENDIENTE'`, `detalle.length 2`.
  - `'cuenta el ticket por la hora de Chile, no por la UTC'`: ticket con `fecha_salida '2026-11-30 23:30-03'` cuenta en `'2026-11'` y no en `'2026-12'`.
  - `'no cuenta reservas reembolsadas ni tickets activos'`.
  - `'si las reservas superan la comisión queda a favor del dueño'`: solo 5 reservas de 100 → `comision 100`, `saldo -400`, `estado 'A_FAVOR_DUENO'`.
  - `'sin movimientos queda SIN_MOVIMIENTO'`.
  - `'desde recorta los movimientos anteriores a la firma'`.
- [ ] **Step 2:** Run `node --test src/__tests__/liquidacion.test.js` (con `DATABASE_URL` de la base temporal, migraciones aplicadas) → FAIL (módulo no existe).
- [ ] **Step 3:** Escribir la migración y el servicio. Rango de mes con SQL: `date_trunc('month', $periodo::date) AT TIME ZONE 'America/Santiago'` (inicio) y `+ interval '1 month'` (fin). Comisión `Math.round(ingresos * 0.20)`.
- [ ] **Step 4:** Run the tests → PASS.
- [ ] **Step 5:** Commit `feat(liquidaciones): tabla y cálculo mensual`.

### Task 2: Generación, correo y barrido

**Files:**
- Modify: `backend/src/services/liquidacion.service.js`
- Modify: `backend/src/server.js` (arrancar el barrido)
- Test: `backend/src/__tests__/liquidacion.test.js`

**Interfaces:**
- Consumes: `calcularLiquidacion`, `periodoAnterior` (Task 1); `contratoActivo` (`config/env.js`); `CONTRATO_VERSION`; `sendMail` (`utils/mailer.js`); `escapeHtml`.
- Produces:
  - `generarLiquidaciones(periodo = periodoAnterior()) -> number` (cantidad creadas). Dueños = usuarios `CLIENTE` activos con contrato `FIRMADO` de `CONTRATO_VERSION` y al menos un recinto. `desde = max(inicio, firmado_en)`; si la firma es posterior al fin del mes, no se genera. `INSERT ... ON CONFLICT (cliente_id, periodo) DO NOTHING RETURNING id`; solo a las insertadas se les envía correo (`PENDIENTE` o `A_FAVOR_DUENO`) y se marca `correo_enviado`.
  - `startLiquidacionSweeper(logger)`: `setInterval` de 60 min con `.unref()`, más una ejecución al arrancar; errores al logger.
  - Correo: asunto `Tu liquidación de <mes año> — Estacionados`; cuerpo con ingresos, comisión, reservas descontadas, total y enlace `${env.frontendUrl}/?panel=pagos` (sin token).

- [ ] **Step 1: Write the failing tests:**
  - `'genera una liquidación por dueño con contrato firmado y le envía el correo'` (captura con `mock.method(transporteCorreo,'enviar',...)`; `env.empresa` con `Object.assign` como en `contrato.test.js`).
  - `'correr el barrido dos veces (también en paralelo) crea una sola liquidación y un solo correo'`: `await Promise.all([generarLiquidaciones('2026-11'), generarLiquidaciones('2026-11')])` → 1 fila, 1 correo.
  - `'sin contrato activo o sin firma no genera nada'`.
  - `'SIN_MOVIMIENTO no envía correo'`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `generarLiquidaciones` y `startLiquidacionSweeper`; llamar el barrido en `server.js` junto a `startPaymentSweeper(logger)`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(liquidaciones): generación mensual con correo`.

### Task 3: API del dueño y pago con Webpay

**Files:**
- Create: `backend/src/routes/liquidacion.routes.js` (montar en `app.js` en `/api/liquidaciones`)
- Modify: `backend/src/services/liquidacion.service.js`, `backend/src/services/payment.service.js`, `backend/src/routes/payment.routes.js`
- Test: `backend/src/__tests__/liquidacion-pago.test.js`

**Interfaces:**
- Consumes: Task 1–2; `webpayTransaction`, `reembolsar` (exportar desde `payment.service.js`); `auth`, `roles('CLIENTE')`; `registrarAuditoria`.
- Produces:
  - `GET /api/liquidaciones` → `{ liquidaciones: [...] /*del dueño, periodo DESC*/, enCurso: { periodo, ingresos, comision_estimada, saldo_estimado } }`. Antes de responder llama `generarLiquidaciones()` (idempotente).
  - `POST /api/liquidaciones/:id/pagar` (`:id` UUID validado) → `{ url, token }`. 404 si no existe o es de otro dueño; 409 si no está `PENDIENTE`. Crea `payments(tipo 'LIQUIDACION', liquidacion_id, buy_order 'L'+uuid recortado a 26, monto = saldo de la base, estado 'INICIADO')`.
  - `confirmPayment(token)` busca el pago por token sin filtrar tipo y, si es `LIQUIDACION`, delega en `confirmarPagoLiquidacion(payment, tx)` → `{ tipo: 'LIQUIDACION', aprobado, monto }`. Aprobado: en transacción con `SELECT ... FOR UPDATE` sobre la liquidación; si sigue `PENDIENTE` → `PAGADA`, `pagada_en = NOW()`, auditoría `liquidacion.pagar`; si ya estaba `PAGADA` → `reembolsar(tx, payment)`.
  - Retorno: para `LIQUIDACION` redirige a `${frontendUrl}/?liquidacion=pagada|rechazada`; si se canceló en Webpay, `?liquidacion=cancelada` (el retorno abortado trae `TBK_ORDEN_COMPRA`: si empieza con `L`, es liquidación).

- [ ] **Step 1: Write the failing tests** (mock de `Tx.create`, `Tx.commit`, `Tx.refund` como en `payments.test.js`):
  - `'el dueño ve sus liquidaciones y el mes en curso'`.
  - `'un dueño no ve ni puede pagar la liquidación de otro'` → 404.
  - `'pagar crea la transacción por el saldo guardado'`: `Tx.create` recibe `saldo` de la base aunque el cuerpo traiga `monto: 1`.
  - `'al volver aprobado la liquidación queda PAGADA y redirige con liquidacion=pagada'`.
  - `'volver dos veces con el mismo token no cobra dos veces'`.
  - `'si dos pagos de la misma liquidación se aprueban, el segundo se anula en Webpay'` → `Tx.refund` llamado una vez, segundo pago `REEMBOLSADO`.
  - `'una liquidación PAGADA o A_FAVOR_DUENO no se puede pagar'` → 409.
  - `'un rechazo deja la liquidación PENDIENTE'`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement rutas, servicio y la rama en `confirmPayment`/`handleWebpayReturn`. Las reservas siguen funcionando igual (correr `payments.test.js`).
- [ ] **Step 4:** Run `liquidacion-pago.test.js` y `payments.test.js` → PASS.
- [ ] **Step 5:** Commit `feat(liquidaciones): pago con Webpay desde el panel del dueño`.

### Task 4: API del administrador

**Files:**
- Modify: `backend/src/routes/liquidacion.routes.js`, `backend/src/services/liquidacion.service.js`
- Test: `backend/src/__tests__/liquidacion-pago.test.js`

**Interfaces:**
- Produces:
  - `GET /api/liquidaciones/admin?periodo=YYYY-MM` (`roles('ADMIN')`) → lista con `cliente_nombre`, `cliente_email` y montos.
  - `PATCH /api/liquidaciones/admin/:id` body `{ estado: 'PAGADA' | 'TRANSFERIDA' }` (Zod estricto). `PAGADA` solo desde `PENDIENTE`; `TRANSFERIDA` solo desde `A_FAVOR_DUENO`; si no, 409. Guarda `marcada_por`, `pagada_en`; auditoría `liquidacion.marcar`.

- [ ] **Step 1: Write the failing tests:** `'el administrador lista y marca una liquidación como pagada'`, `'no se puede marcar TRANSFERIDA una PENDIENTE'` (409), `'soporte y dueños no acceden a la vista del administrador'` (403).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; luego la suite completa del backend → 0 fallas, base temporal sin datos de prueba.
- [ ] **Step 5:** Commit `feat(liquidaciones): vista y marcas del administrador`.

### Task 5: Pestaña "Pagos" del dueño

**Files:**
- Create: `frontend/src/PagosTab.jsx`, `frontend/src/PagosTab.test.jsx`
- Modify: `frontend/src/ClientePanel.jsx` (agregar `['pagos', 'Pagos', 'wallet' o el ícono existente más cercano]` a `TABS`), `frontend/src/App.jsx` (leer `?liquidacion=` y `?panel=pagos`, abrir la pestaña y mostrar el aviso), `frontend/src/index.css` si hace falta.

**Interfaces:**
- Consumes: `GET /api/liquidaciones`, `POST /api/liquidaciones/:id/pagar` (Task 3).
- Produces: `PagosTab({ avisoPago })` — `avisoPago` ∈ `'pagada' | 'rechazada' | 'cancelada' | undefined`.

- [ ] **Step 1: Write the failing tests:**
  - `'muestra el desglose y el total a pagar de una liquidación pendiente'`: textos "Cobrado en tus recintos", "Comisión 20 % (IVA incluido)", "Menos reservas ya recaudadas", "Total a pagar" y el monto con `formatCLP`.
  - `'Pagar con Webpay lleva a la URL que entrega el servidor'` (espía `window.location.assign`).
  - `'a favor del dueño muestra que Estacionados le transferirá'`.
  - `'muestra el mes en curso como estimado'`.
  - `'avisa el resultado al volver de Webpay'`.
- [ ] **Step 2:** Run `npx vitest run src/PagosTab.test.jsx` → FAIL.
- [ ] **Step 3:** Implement con el estilo de las otras pestañas (tarjetas, `badge`, `formatCLP`). Botón deshabilitado mientras se pide la URL.
- [ ] **Step 4:** Run → PASS; `npx vitest run` completo → PASS.
- [ ] **Step 5:** Commit `feat(liquidaciones): pestaña Pagos del dueño`.

### Task 6: Pestaña "Liquidaciones" del administrador, textos legales y verificación

**Files:**
- Create: `frontend/src/LiquidacionesTab.jsx`, `frontend/src/LiquidacionesTab.test.jsx`
- Modify: `frontend/src/AdminPanel.jsx` (`TABS` + render), `frontend/src/legal/TermsOfService.jsx` (dueños: comisión mensual pagable con Webpay), `frontend/src/legal/PrivacyPolicy.jsx` (Transbank procesa también el pago de la liquidación del dueño), `frontend/src/legal/contenido.js` (`ULTIMA_ACTUALIZACION`).

**Interfaces:**
- Consumes: `GET /api/liquidaciones/admin`, `PATCH /api/liquidaciones/admin/:id` (Task 4).

- [ ] **Step 1: Write the failing tests:** `'lista las liquidaciones del mes con su estado'`, `'marcar pagada pide confirmación en la página y llama al PATCH'`, `'marcar transferida solo aparece en las que son a favor del dueño'`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; selector de mes; actualizar textos legales.
- [ ] **Step 4:** Run vitest completo y `npx vite build` → PASS.
- [ ] **Step 5:** Verificación en el navegador con API y web locales, base Docker temporal y contrato activo con datos de prueba: generar una liquidación, verla en "Pagos", pagar con el ambiente de integración de Webpay, volver y verla `PAGADA`; verla y marcar en el panel del administrador. Desktop y celular. Borrar contenedor y datos al terminar.
- [ ] **Step 6:** Commit `feat(liquidaciones): panel del administrador y textos legales`.
