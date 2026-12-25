import { reactivarSiCorresponde } from './cobranza.service.js';
import { ErrorNegocio } from '../utils/errores.js';
import crypto from 'crypto';
import { pool } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { webpayTransaction } from './webpay.service.js';
import { reserveTicket, getReservationTtlMin, exigirPatenteLibre } from './ticket.service.js';
import { motivoNoReservable } from '../utils/horario.js';
import { registrarAuditoria } from './audit.service.js';

const STALE_PAYMENT_MIN = 30; // Transbank invalida el token bastante antes de esto.

// Un pago queda en INICIADO si el usuario nunca vuelve de Webpay (cerró la pestaña, perdió
// conexión, etc.). Sin este barrido esos registros quedan "colgados" para siempre y ensucian
// cualquier reporte/panel que revise pagos pendientes. No libera cupos: startReservationPayment
// nunca reserva un cupo antes de que Transbank confirme el pago.
export async function releaseStalePayments() {
  const r = await pool.query(
    `UPDATE payments SET estado='EXPIRADO'
     WHERE estado='INICIADO' AND created_at < NOW() - ($1 || ' minutes')::interval
     RETURNING id`,
    [STALE_PAYMENT_MIN]
  );
  return r.rowCount;
}

export function startPaymentSweeper(logger) {
  setInterval(() => {
    releaseStalePayments().catch(err => logger?.error({ err }, 'Error liberando pagos vencidos'));
    retryPendingRefunds().catch(err => logger?.error({ err }, 'Error reintentando reembolsos pendientes'));
    conciliarPagosLiquidacion().catch(err => logger?.error({ err }, 'Error conciliando pagos de liquidaciones'));
  }, 5 * 60000);
}

export async function getReservaMontoClp() {
  const r = await pool.query(`SELECT valor FROM parametros_sistema WHERE clave='reserva_monto_clp'`);
  const monto = Number(r.rows[0]?.valor);
  return Number.isFinite(monto) && monto >= 100 ? monto : 100;
}

export async function startReservationPayment(estacionamientoId, patente) {
  const p = await pool.query('SELECT id,cupos_disponibles,estado,horario FROM estacionamientos WHERE id=$1', [estacionamientoId]);
  if (!p.rowCount || !p.rows[0].estado) throw new ErrorNegocio('Estacionamiento no encontrado');
  // Antes de cobrar: no se paga una reserva en un estacionamiento cerrado (o que cierra antes de
  // que venza la reserva). Si cerrara justo entre el pago y la confirmación, reserveTicket lo
  // rechaza y el cobro se anula como en el caso sin cupo.
  const cerrado = motivoNoReservable(p.rows[0].horario, await getReservationTtlMin());
  if (cerrado) throw new ErrorNegocio(cerrado);
  if (p.rows[0].cupos_disponibles <= 0) throw new ErrorNegocio('Sin cupos disponibles');
  await exigirPatenteLibre(pool, estacionamientoId, patente);

  const monto = await getReservaMontoClp();
  const buyOrder = ('R' + crypto.randomUUID().replace(/-/g, '')).slice(0, 26);
  const sessionId = crypto.randomUUID().replace(/-/g, '').slice(0, 26);

  const tx = webpayTransaction();
  const resp = await tx.create(buyOrder, sessionId, monto, env.webpay.returnUrl);

  await pool.query(
    `INSERT INTO payments(tipo,estacionamiento_id,patente,buy_order,token,monto,estado)
     VALUES('RESERVA',$1,$2,$3,$4,$5,'INICIADO')`,
    [estacionamientoId, patente || null, buyOrder, resp.token, monto]
  );

  return { url: resp.url, token: resp.token, monto };
}

// El cobro al cerrar un ticket ya no pasa por Webpay: en la práctica el cajero cobra con su
// propio POS físico (débito/crédito) o en efectivo, y solo registra el medio usado (ver
// ticket.service.closeTicket). El único pago real que sigue pasando por Transbank es el
// micropago anti-fraude de la reserva pública (startReservationPayment más arriba).
export async function confirmPayment(token) {
  const p = await pool.query(`SELECT * FROM payments WHERE token = $1 AND tipo IN ('RESERVA','LIQUIDACION')`, [token]);
  if (!p.rowCount) throw new ErrorNegocio('Pago no encontrado');
  const payment = p.rows[0];
  if (payment.tipo === 'LIQUIDACION') return { tipo: 'LIQUIDACION', ...(await confirmarPagoLiquidacion(payment)) };

  // Recargar la página de retorno (o un reintento de Transbank) trae el mismo token: se responde
  // con el resultado ya guardado en vez de confirmar otra vez y arriesgar una segunda reserva.
  if (payment.estado === 'APROBADO' && payment.ticket_id) {
    const t = await pool.query('SELECT codigo_qr FROM tickets WHERE id=$1', [payment.ticket_id]);
    return { aprobado: true, monto: Number(payment.monto), codigoQr: t.rows[0]?.codigo_qr };
  }
  if (payment.estado !== 'INICIADO') return { aprobado: false, monto: Number(payment.monto) };

  const tx = webpayTransaction();
  const result = await tx.commit(token);
  const aprobado = result.response_code === 0 && result.status === 'AUTHORIZED';

  await pool.query(
    `UPDATE payments SET estado=$1, response_code=$2, authorization_code=$3 WHERE id=$4`,
    [aprobado ? 'APROBADO' : 'RECHAZADO', result.response_code, result.authorization_code, payment.id]
  );

  if (!aprobado) return { aprobado, monto: Number(payment.monto) };
  let reserva;
  try {
    reserva = await reserveTicket(payment.estacionamiento_id, payment.patente);
  } catch (e) {
    // El pago se aprobó pero el cupo se agotó justo antes de confirmar (carrera poco frecuente).
    // Sin reserva no hay nada que cobrar: se anula el cargo en Webpay en vez de quedarse con él.
    const reembolsado = await reembolsar(tx, payment);
    return { aprobado: false, reembolsado, monto: Number(payment.monto), buyOrder: payment.buy_order, error: e.message };
  }
  await pool.query(`UPDATE payments SET ticket_id=$1 WHERE id=$2`, [reserva.id, payment.id]);
  return { aprobado, monto: Number(payment.monto), codigoQr: reserva.codigo_qr };
}

// Webpay Plus responde REVERSED (reversa total: el cargo desaparece) o NULLIFIED (anulación, con
// response_code 0 si se aceptó) según cuánto tiempo pasó desde el pago.
function reembolsoAceptado(r) {
  return r?.type === 'REVERSED' || (r?.type === 'NULLIFIED' && r.response_code === 0);
}

async function marcarReembolsado(paymentId, tipo) {
  await pool.query(
    `UPDATE payments SET estado='REEMBOLSADO', reembolso_tipo=$1, reembolsado_at=NOW() WHERE id=$2`,
    [tipo, paymentId]
  );
}

async function anularEnWebpay(tx, payment) {
  const r = await tx.refund(payment.token, Number(payment.monto));
  if (!reembolsoAceptado(r)) throw new Error(`Transbank no aceptó el reembolso (${r?.type}, código ${r?.response_code})`);
  await marcarReembolsado(payment.id, r.type);
}

export async function reembolsar(tx, payment) {
  try {
    await anularEnWebpay(tx, payment);
    return true;
  } catch (err) {
    // El conductor sigue con el cargo: queda pendiente para que retryPendingRefunds lo reintente.
    await pool.query(`UPDATE payments SET estado='REEMBOLSO_PENDIENTE' WHERE id=$1`, [payment.id]);
    logger.error({ err, paymentId: payment.id, buyOrder: payment.buy_order }, 'No se pudo reembolsar un pago (reserva sin cupo o liquidación ya pagada)');
    return false;
  }
}

// Transbank solo permite consultar el estado de una transacción hasta 7 días después del pago.
const REFUND_RETRY_DAYS = 7;

// Reintenta los reembolsos que fallaron en confirmPayment. Antes de anular de nuevo se consulta el
// estado en Transbank: si el primer intento sí llegó (y lo que falló fue la respuesta), no se anula dos veces.
export async function retryPendingRefunds() {
  const pendientes = await pool.query(
    `SELECT * FROM payments
     WHERE estado='REEMBOLSO_PENDIENTE' AND created_at > NOW() - ($1 || ' days')::interval`,
    [REFUND_RETRY_DAYS]
  );
  let reembolsados = 0;
  for (const payment of pendientes.rows) {
    const tx = webpayTransaction();
    try {
      const estado = await tx.status(payment.token);
      if (estado.status === 'REVERSED' || estado.status === 'NULLIFIED') {
        await marcarReembolsado(payment.id, estado.status);
        reembolsados++;
      } else if (estado.status === 'AUTHORIZED') {
        await anularEnWebpay(tx, payment);
        reembolsados++;
      }
    } catch (err) {
      logger.error({ err, paymentId: payment.id, buyOrder: payment.buy_order }, 'Reintento de reembolso fallido');
    }
  }
  return reembolsados;
}

// Retorno de Webpay del pago de una liquidación. Si al aprobarse la liquidación ya estaba pagada
// (el dueño inició dos pagos), se anula este cargo en vez de cobrar dos veces.
async function confirmarPagoLiquidacion(payment) {
  const monto = Number(payment.monto);
  // Una vuelta repetida, o la primera tras una caída entre la confirmación y la marca: se aplica de nuevo (es idempotente).
  if (payment.estado === 'APROBADO') return aplicarPagoLiquidacion(payment);
  if (payment.estado === 'REEMBOLSADO' || payment.estado === 'REEMBOLSO_PENDIENTE') return { aprobado: true, monto };
  if (payment.estado !== 'INICIADO') return { aprobado: false, monto };

  const tx = webpayTransaction();
  const result = await tx.commit(payment.token);
  const aprobado = result.response_code === 0 && result.status === 'AUTHORIZED';
  await pool.query(
    `UPDATE payments SET estado=$1, response_code=$2, authorization_code=$3 WHERE id=$4`,
    [aprobado ? 'APROBADO' : 'RECHAZADO', result.response_code, result.authorization_code, payment.id]
  );
  if (!aprobado) return { aprobado: false, monto };
  return aplicarPagoLiquidacion(payment, tx);
}

// Aplica un pago APROBADO a su liquidación. Idempotente: corre en el retorno, en una recarga y en el barrido.
// Si la liquidación ya quedó saldada con otro pago (o el administrador la marcó pagada), este cargo se anula.
async function aplicarPagoLiquidacion(payment, tx = webpayTransaction()) {
  const monto = Number(payment.monto);
  const client = await pool.connect();
  let resultado = 'duplicado';
  let clienteId = null;
  try {
    await client.query('BEGIN');
    const l = await client.query('SELECT estado, cliente_id, pagada_con FROM liquidaciones WHERE id=$1 FOR UPDATE', [payment.liquidacion_id]);
    const fila = l.rows[0];
    clienteId = fila?.cliente_id || null;
    if (fila?.pagada_con === payment.id) resultado = 'ya_aplicado';
    else if (fila?.estado === 'PENDIENTE') {
      await client.query(`UPDATE liquidaciones SET estado='PAGADA', pagada_en=NOW(), pagada_con=$2 WHERE id=$1`, [payment.liquidacion_id, payment.id]);
      resultado = 'pagada';
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }

  if (resultado === 'pagada') {
    await registrarAuditoria(clienteId, 'liquidacion.pagar', 'liquidacion', payment.liquidacion_id, { monto, buyOrder: payment.buy_order, via: 'webpay' });
    await reactivarSiCorresponde(clienteId);
  }
  if (resultado !== 'duplicado') return { aprobado: true, monto };
  const reembolsado = await reembolsar(tx, payment);
  return { aprobado: true, monto, reembolsado };
}

// Barrido de pagos de liquidaciones que quedaron a medio camino:
// 1) APROBADO pero sin aplicar (el servidor cayó entre la confirmación y la marca);
// 2) INICIADO/EXPIRADO recientes cuya confirmación sí llegó a Transbank pero la respuesta se perdió.
// Solo se revisan los de la última hora y media: una respuesta perdida ocurre al volver de Webpay.
export async function conciliarPagosLiquidacion() {
  const sinAplicar = await pool.query(
    `SELECT p.* FROM payments p JOIN liquidaciones l ON l.id = p.liquidacion_id
      WHERE p.tipo='LIQUIDACION' AND p.estado='APROBADO' AND l.pagada_con IS DISTINCT FROM p.id`
  );
  for (const payment of sinAplicar.rows) {
    await aplicarPagoLiquidacion(payment).catch(err =>
      logger.error({ err, paymentId: payment.id, buyOrder: payment.buy_order }, 'No se pudo aplicar un pago de liquidación'));
  }

  const dudosos = await pool.query(
    `SELECT * FROM payments
      WHERE tipo='LIQUIDACION' AND estado IN ('INICIADO','EXPIRADO')
        AND created_at BETWEEN NOW() - interval '90 minutes' AND NOW() - interval '10 minutes'`
  );
  for (const payment of dudosos.rows) {
    const tx = webpayTransaction();
    try {
      let r;
      try { r = await tx.commit(payment.token); }
      catch { r = await tx.status(payment.token); } // ya confirmada antes (o vencida): se consulta su estado
      if (!(r?.response_code === 0 && r?.status === 'AUTHORIZED')) continue;
      const act = await pool.query(
        `UPDATE payments SET estado='APROBADO', response_code=$2, authorization_code=$3
          WHERE id=$1 AND estado IN ('INICIADO','EXPIRADO') RETURNING *`,
        [payment.id, r.response_code, r.authorization_code ?? null]
      );
      if (act.rowCount) await aplicarPagoLiquidacion(act.rows[0], tx);
    } catch (err) {
      logger.error({ err, paymentId: payment.id, buyOrder: payment.buy_order }, 'No se pudo conciliar un pago de liquidación');
    }
  }
}
