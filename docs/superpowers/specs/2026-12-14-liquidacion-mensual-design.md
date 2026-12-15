# Liquidación mensual de los dueños — diseño

Fecha: 2026-12-14 · Estado: aprobado por el usuario (en conversación)

## Para qué

El contrato de los dueños (cláusula séptima, v1.0) cambió la mantención fija por una comisión del
20 % (IVA incluido) de sus ingresos mensuales. Hoy la app no calcula ni cobra esa comisión: habría
que hacerlo a mano. La liquidación mensual le muestra a cada dueño **cuánto tiene que pagar** y lo
lleva a **pagarlo con Webpay**, sin trabajo manual del administrador.

## Objetivos

- Calcular cada mes, por dueño, sus ingresos del mes anterior, la comisión y el saldo.
- Guardar ese resultado fijo (no cambia aunque después se corrija un ticket).
- Mostrárselo al dueño en su panel y permitirle pagarlo con Webpay Plus.
- Avisarle por correo cuando haya una liquidación nueva con saldo a pagar.
- Que el administrador vea todas las liquidaciones y registre los pagos o transferencias hechos fuera de Webpay.

## No objetivos (decisión del usuario)

- Recordatorios, plazos de vencimiento, avisos de suspensión o suspensión automática.
- Objeción de la liquidación desde la app.
- Emisión de boletas o facturas al SII.
- Cobro automático con tarjeta inscrita (Webpay Oneclick).

## Antiobjetivos

- Que el monto que se paga difiera del que se mostró.
- Que un dueño vea o pague la liquidación de otro.
- Cobrar dos veces la misma liquidación.

## Enfoques considerados

1. **Calcular y guardar al cerrar el mes (elegido).** Un registro fijo por dueño y mes; el pago usa
   ese monto. Trazable y sin sorpresas.
2. **Calcular al vuelo cada vez que se abre la pestaña.** Más simple, pero el monto podría cambiar
   entre que el dueño lo ve y lo paga, y no queda historial. Descartado.

Medio de pago: **Webpay Plus**, ya integrado para las reservas (decisión mía, aceptada por el usuario).
Oneclick se descartó porque exige otro contrato con Transbank.

## Cálculo (por dueño y mes calendario, hora de Chile)

- Recintos: los estacionamientos cuyo `cliente_id` es el dueño.
- **Cobrado al salir**: suma de `tickets.monto` de tickets `CERRADO`/`PAGADO` cuya `fecha_salida`
  cae en el mes (ese monto ya tiene descontada la reserva).
- **Reservas**: pagos `payments` tipo `RESERVA` en estado `APROBADO` creados en el mes, de sus
  recintos (los reembolsados no cuentan). Incluye las reservas no usadas (decisión del usuario).
- **Ingresos** = cobrado al salir + reservas.
- **Comisión** = redondeo(20 % × ingresos). El porcentaje se guarda en la liquidación.
- **Saldo** = comisión − reservas (Estacionados ya recaudó las reservas).
  - Saldo > 0: el dueño paga → estado `PENDIENTE`.
  - Saldo < 0: Estacionados le debe → estado `A_FAVOR_DUENO`.
  - Ingresos 0 → estado `SIN_MOVIMIENTO` (se guarda, sin correo).
- Se guarda también el detalle por recinto (JSON) y la cantidad de tickets y reservas.

Decisiones mías (a revisar por el usuario):
- La liquidación solo se genera si el contrato está activo (`contratoActivo()`), y solo cuenta los
  movimientos desde que el dueño firmó la versión vigente del contrato: antes no había aceptado el 20 %.
- Los ingresos de tickets se cuentan por fecha de salida (cuando se cobró), no de entrada.

## Generación

- Barrido cada hora (mismo patrón `setInterval` que los pagos y reservas) y además al abrir la
  pestaña: genera las liquidaciones del mes anterior que falten. Idempotente gracias a
  `UNIQUE (cliente_id, periodo)` + `ON CONFLICT DO NOTHING`.
- Tras crear una liquidación `PENDIENTE` o `A_FAVOR_DUENO`, envía un correo al dueño con el resumen
  y un enlace a su panel (sin token de pago en el correo: pagar exige sesión).

## Pago con Webpay

- `POST /api/liquidaciones/:id/pagar` (rol CLIENTE, dueño de la liquidación, estado `PENDIENTE`):
  crea la transacción por el saldo **leído de la base**, inserta un `payments` tipo `LIQUIDACION`
  enlazado a la liquidación y devuelve la URL de Webpay.
- El retorno usa el mismo `/api/payments/webpay/return`; `confirmPayment` distingue por tipo. Si se
  aprueba: en una transacción, la liquidación pasa a `PAGADA` solo si seguía `PENDIENTE`. Si ya
  estaba pagada (doble pago), se anula el cargo con la lógica de reembolso existente.
- Redirige a la web con `?liquidacion=pagada|rechazada|cancelada`.

## Pantallas

- **Dueño, pestaña "Pagos"**: liquidaciones de meses cerrados (detalle, estado, botón
  "Pagar con Webpay" si está pendiente; "Estacionados te transferirá $X" si es a favor) y el mes en
  curso estimado en vivo ("llevas $X · comisión estimada $Y").
- **Administrador, sección "Liquidaciones"**: lista por mes con dueño, montos y estado; acciones
  "Marcar pagada" (pago fuera de Webpay) y "Marcar transferida" (para `A_FAVOR_DUENO`), ambas con
  auditoría.

## Datos

- Tabla nueva `liquidaciones` (id, cliente_id, periodo DATE primer día del mes, montos, cantidades,
  porcentaje, saldo, estado, detalle JSONB, pagada_en, marcada_por, created_at), `UNIQUE (cliente_id, periodo)`.
- `payments`: tipo admite `LIQUIDACION`; columna `liquidacion_id` (FK).

## Seguridad

- El monto a pagar nunca viene del navegador.
- Cada consulta filtra por el dueño de la sesión; el administrador usa rutas propias con `roles('ADMIN')`.
- Doble confirmación y doble pago controlados con bloqueo de fila (`FOR UPDATE`).
- Auditoría de cada pago y de cada marca manual.

## Pruebas

Cálculo (incluidos los bordes de mes en hora de Chile, reservas reembolsadas y saldo negativo),
generación idempotente, permisos (un dueño no ve ni paga ajenas), flujo de pago con Webpay simulado
(aprobado, rechazado, doble retorno) y pantallas del dueño y del administrador. Las pruebas limpian
sus datos.

## Queda al constructor

Nombres exactos de rutas y componentes, formato del correo y ubicación de la pestaña del administrador.
