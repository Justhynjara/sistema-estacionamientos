# Desactivar estacionamientos y cobro mensual con aviso y suspensión

Fecha: 2026-12-21 · Estado: aprobado por el autor (contrato actual, 10 días)

## Intención

Que la plataforma cobre sola la comisión mensual a los dueños desde enero de 2027, cuando entren clientes
reales: aviso antes de fin de mes, pago con Webpay desde el panel, recordatorios por correo y en la
plataforma, y suspensión automática de quien no paga, respetando el contrato de operador vigente.
Además, que el administrador pueda sacar de circulación un estacionamiento con historial sin borrarlo.

## Lo que ya existe (no se rehace)

- `estacionamientos.estado` (boolean): el mapa, la búsqueda, emitir tickets, reservar y arrendar ya
  exigen `estado=true`. Cobrar la salida de un auto que ya está adentro no lo exige.
- Liquidaciones (`liquidacion.service.js`): cada hora se generan las del mes anterior, se envían por correo
  y el dueño las paga con Webpay en su pestaña de pagos; el administrador puede marcarlas pagadas.

## Plazos (cláusula séptima del contrato, sin cambiarla)

La liquidación del mes M se emite el día 1 de M+1 (`created_at`). Vence 10 días después.
Se puede suspender si el atraso supera 15 días, con un aviso previo de 5 días.

| Momento (para una liquidación PENDIENTE) | Qué pasa |
|---|---|
| Últimos 3 días del mes (hora de Chile) | Preaviso: «tu liquidación estará lista el 1 (estimado $X)» si el estimado tiene saldo a pagar |
| Emisión (día 1) | Correo actual + botón «Pagar con Webpay» (ya existe) |
| Vence − 3 días | Recordatorio |
| Día del vencimiento | Recordatorio «vence hoy» |
| Vencimiento + 10 días | Aviso formal: «si no pagas, tus estacionamientos se suspenden en 5 días» |
| Vencimiento + 16 días (atraso > 15) | Suspensión automática |
| Pago aprobado o marcado pagado | Reactivación automática de lo suspendido por deuda |

Cada aviso va por correo (si el dueño está activo) y se ve como aviso en su panel. Cada aviso se envía
una sola vez (registro único por liquidación/periodo y tipo).

## Diseño

**PR 1 — Desactivar.** `PATCH /api/admin/parking/:id/estado {estado:boolean}` con auditoría; botón
«Desactivar/Activar» con confirmación en la lista de estacionamientos del administrador y etiqueta
«Desactivado» (también en el panel del dueño). Activar a mano un estacionamiento suspendido por deuda
limpia la marca de suspensión.

**PR 2 — Cobro.**
- Migración: `estacionamientos.suspendido_por_deuda BOOLEAN DEFAULT FALSE`; `liquidaciones.vence_en DATE`
  (rellenada para las existentes = `created_at` + 10 días); tabla `avisos_cobro(cliente_id, periodo, tipo,
  creado_en)` UNIQUE (cliente_id, periodo, tipo).
- Suspender = `estado=false, suspendido_por_deuda=true` en los estacionamientos activos del dueño (reutiliza
  todos los bloqueos existentes). Reactivar = `estado=true, suspendido_por_deuda=false` solo en esos.
- El barrido horario existente suma `procesarCobranza(ahora)`: preaviso, recordatorios, aviso formal,
  suspensión. Puro y probado con fechas inyectadas.
- `GET /liquidaciones/mias` suma `aviso` (tipo, texto, días restantes) para el panel del dueño; el panel
  muestra un aviso arriba y, si está suspendido, solo deja pagar.
- El administrador ve en Liquidaciones el estado de cobranza (al día, vencida, suspendida) y puede
  reactivar a mano.

## Fuera de alcance

Cambiar el contrato o la comisión; cobrar intereses; suspender la cuenta del dueño (sigue entrando para
pagar); avisos por SMS o push.

## Notas

- Las cifras de demostración de Manuel (nov–dic 2026) deben limpiarse antes del 1-1-2027, o su liquidación
  de diciembre las incluiría.
- No se despliega antes de la defensa del 23-12 salvo que el autor lo pida.
