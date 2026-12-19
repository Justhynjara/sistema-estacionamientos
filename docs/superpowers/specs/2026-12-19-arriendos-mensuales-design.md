# Arriendos mensuales — diseño

**Fecha:** 2026-12-19 · **Estado:** aprobado por el usuario («sí, ponlo por escrito y hazlo»).

## Intención

Muchos dueños arriendan un espacio por mes a clientes que estacionan todos los días. Hoy la app no
los distingue: cada entrada se cobra por minuto y el dueño lleva la lista por fuera. Se quiere que el
dueño registre esos arriendos en su panel y que, al escanear la patente en la entrada, el sistema
indique que tiene arriendo mensual vigente y **no se le cobre**. El pago mensual queda registrado como
venta del dueño y cuenta para la comisión de Estacionados (el modelo de negocio de la tesis).

Junto con esto se corrige la validación de patentes a los formatos chilenos reales: **autos de 6
caracteres y motos de 5** (pedido del usuario).

## Objetivos

1. Sección «Arriendos mensuales» en el panel del dueño: crear, listar, registrar pago, terminar.
2. Al escanear una patente con arriendo vigente en ese recinto: aviso verde, entrada sin cobro y sin
   ocupar otro cupo; la salida se cierra con $0 y método «Mensual».
3. Si el arriendo está vencido (no pagado al día): aviso amarillo y se trata como auto normal.
4. Cada arriendo activo reserva 1 cupo del público todo el mes.
5. Los pagos de arriendos suman a las ventas del dueño y a su liquidación (comisión 20 %).
6. Patentes válidas: autos AB1234 o BBBB12; motos AB123 o BBB12.

## No objetivos

- Cobro automático recurrente con tarjeta (Webpay recurrente): requiere otro contrato con Transbank.
- Correo automático de aviso de vencimiento: por ahora el aviso es visual en el panel (amarillo a 5
  días o menos). Queda como trabajo futuro.
- Tarifas distintas para motos.

## Antiobjetivos

- Que un arriendo sirva para no pagar comisión: por eso el pago se registra y se liquida.
- Que el dueño vea o maneje arriendos de recintos ajenos.
- Que el público vea un cupo libre que en realidad está asegurado a un arrendatario.

## Enfoques considerados

1. **Arriendo con fecha «pagado hasta» (elegido).** Cada pago extiende la cobertura un mes. Vigente =
   activo y hoy ≤ pagado hasta. Una sola regla cubre «vencido» y «no pagado», y la renovación es
   registrar el pago siguiente.
2. Arriendo con fecha de término fija y pagos aparte: dos conceptos que se desalinean (contrato
   vigente pero impago); más casos para el dueño.
3. Marcar la patente como «exenta» sin registrar pagos: simple, pero deja fuera la comisión y abre el
   incentivo a declarar clientes como mensuales.

## Diseño

### Datos (migración nueva)

- `arriendos_mensuales`: id, estacionamiento_id (FK), cliente_nombre, cliente_email (opcional),
  patente, patente2 (opcional, segundo vehículo), valor_mensual (entero CLP > 0), inicio (date),
  pagado_hasta (date, null hasta el primer pago), estado (`ACTIVO`/`TERMINADO`), terminado_en,
  created_at. Índice único parcial: una patente no puede estar en dos arriendos activos del mismo
  recinto.
- `arriendo_pagos`: id, arriendo_id (FK), monto, metodo_pago (`EFECTIVO`/`DEBITO`/`CREDITO`/
  `TRANSFERENCIA`), cubre_desde, cubre_hasta, created_at.
- `tickets.arriendo_id` (FK opcional) y `metodo_pago` admite `MENSUAL`.
- `liquidaciones`: columnas `cobrado_arriendos`, `cantidad_arriendos` (default 0).

### Reglas

- **Crear arriendo:** el recinto debe ser del dueño y tener cupo libre; descuenta 1 cupo. Patentes
  válidas y distintas entre sí. Se registra el primer pago al crearlo (cubre `inicio` + 1 mes − 1 día).
- **Registrar pago:** cubre un mes. Si estaba al día (`pagado_hasta ≥ hoy`), `cubre_desde =
  pagado_hasta + 1 día`; si estaba vencido, `cubre_desde = hoy` (no se cobran días pasados).
  `cubre_hasta = cubre_desde + 1 mes − 1 día` y pasa a ser el nuevo `pagado_hasta`. Fechas en hora de
  Chile.
- **Terminar:** estado `TERMINADO`, devuelve el cupo (si no hay un auto del arriendo dentro; si lo hay,
  el cupo vuelve cuando sale).
- **Entrada (createTicket):** si la patente pertenece a un arriendo `ACTIVO` del recinto:
  - vigente (hoy ≤ pagado_hasta, hora de Chile): ticket con `arriendo_id`, **sin descontar cupo**;
    respuesta incluye `arriendo: { estado: 'VIGENTE', cliente_nombre, pagado_hasta }`.
  - vencido: ticket normal (descuenta cupo, se cobra); respuesta incluye
    `arriendo: { estado: 'VENCIDO', pagado_hasta }`.
  - Solo un vehículo del arriendo dentro a la vez (patente o patente2).
- **Salida (closeTicket):** ticket con `arriendo_id` → monto 0, método `MENSUAL`, **sin devolver
  cupo** (el cupo sigue asegurado), salvo que el arriendo ya esté terminado.
- **Liquidación:** ingresos = tickets + reservas + pagos de arriendos del mes; comisión 20 % sobre el
  total.

### API (rol CLIENTE = dueño)

- `GET /api/arriendos?estacionamiento_id=` — lista de los arriendos del dueño, con `vigente` y
  `dias_restantes`.
- `POST /api/arriendos` — crea (con primer pago).
- `POST /api/arriendos/:id/pagos` — registra un pago mensual.
- `POST /api/arriendos/:id/terminar` — termina.
Validación con zod, auditoría en `audit_log`, solo recintos propios.

### Interfaz

- Pestaña nueva «Arriendos mensuales» en el panel del dueño: formulario (recinto, cliente, correo
  opcional, patente, segunda patente opcional, valor mensual, medio del primer pago), lista con estado
  (verde vigente, amarillo vence en ≤ 5 días, rojo vencido), botones «Registrar pago» y «Terminar».
- En la entrada de vehículos, tras registrar la patente: aviso verde «Arriendo mensual vigente hasta
  el DD-MM — no se cobra» o amarillo «Arriendo vencido el DD-MM: se cobra como auto normal».
- En el cobro de salida de un ticket mensual: «Arriendo mensual — $0», sin elegir medio de pago.
- Historial y liquidaciones muestran «Mensual» y la línea «Arriendos mensuales».

### Patentes

`esPatenteValida`: autos `^[A-Z]{2}\d{4}$` (antigua) o `^[BCDFGHJKLPRSTVWXYZ]{4}\d{2}$` (nueva);
motos `^[A-Z]{2}\d{3}$` (antigua) o `^[BCDFGHJKLPRSTVWXYZ]{3}\d{2}$` (nueva). Mensaje: «Patente
inválida: autos AB1234 o BBCD12, motos AB123 o BCD12». Los datos ya guardados no se tocan.

### Privacidad y términos

Nombre, correo y patente del arrendatario son datos personales visibles solo para el dueño del
recinto (y soporte/admin). Se agrega a la política de privacidad. El arriendo es un acuerdo entre
dueño y cliente; Estacionados solo lo registra.

## Lo que queda al implementador

Nombres de componentes, estilos (usar los existentes), textos de error menores.
