// Arriendos mensuales (docs/superpowers/specs/2026-12-19-arriendos-mensuales-design.md).
// Un arriendo ACTIVO reserva un cupo del recinto todo el mes. Está vigente mientras hoy (hora de
// Chile) sea anterior o igual a `pagado_hasta`; cada pago extiende la cobertura un mes.
import { pool } from '../config/database.js';
import { ErrorNegocio } from '../utils/errores.js';
import { emitCupos } from './ticket.service.js';
import { registrarAuditoria } from './audit.service.js';

const HOY = `(NOW() AT TIME ZONE 'America/Santiago')::date`;
const COLUMNAS = `a.id, a.estacionamiento_id, e.nombre AS estacionamiento_nombre, a.cliente_nombre, a.cliente_email,
  a.patente, a.patente2, a.valor_mensual::float8 AS valor_mensual, to_char(a.inicio,'YYYY-MM-DD') AS inicio,
  to_char(a.pagado_hasta,'YYYY-MM-DD') AS pagado_hasta, a.estado, a.terminado_en, a.created_at,
  (a.estado='ACTIVO' AND a.pagado_hasta >= ${HOY}) AS vigente,
  (a.pagado_hasta - ${HOY})::int AS dias_restantes`;

async function leer(db, id) {
  const r = await db.query(`SELECT ${COLUMNAS} FROM arriendos_mensuales a JOIN estacionamientos e ON e.id=a.estacionamiento_id WHERE a.id=$1`, [id]);
  return r.rows[0];
}

// Registra un pago de un mes. Si el arriendo estaba al día, cubre desde el día siguiente a su
// vencimiento; si estaba vencido (o es el primero), desde hoy: no se cobran días pasados.
async function registrarPago(db, arriendoId, monto, metodoPago) {
  const r = await db.query(
    `WITH base AS (
       SELECT CASE WHEN pagado_hasta IS NOT NULL AND pagado_hasta >= ${HOY} THEN pagado_hasta + 1 ELSE ${HOY} END AS desde
         FROM arriendos_mensuales WHERE id=$1
     ), pago AS (
       INSERT INTO arriendo_pagos(arriendo_id,monto,metodo_pago,cubre_desde,cubre_hasta)
       SELECT $1, $2, $3, desde, (desde + interval '1 month' - interval '1 day')::date FROM base
       RETURNING cubre_hasta
     )
     UPDATE arriendos_mensuales SET pagado_hasta=(SELECT cubre_hasta FROM pago) WHERE id=$1`,
    [arriendoId, monto, metodoPago]
  );
  if (!r.rowCount) throw new ErrorNegocio('Arriendo no encontrado', 404);
}

export async function listarArriendos(clienteId, estacionamientoId = null) {
  const r = await pool.query(
    `SELECT ${COLUMNAS} FROM arriendos_mensuales a JOIN estacionamientos e ON e.id=a.estacionamiento_id
      WHERE e.cliente_id=$1 AND ($2::uuid IS NULL OR a.estacionamiento_id=$2)
      ORDER BY (a.estado='ACTIVO') DESC, a.pagado_hasta ASC NULLS FIRST, a.created_at DESC`,
    [clienteId, estacionamientoId]
  );
  return r.rows;
}

export async function crearArriendo(clienteId, d) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const p = await client.query('SELECT cliente_id, cupos_disponibles FROM estacionamientos WHERE id=$1 AND estado=true FOR UPDATE', [d.estacionamiento_id]);
    if (!p.rowCount) throw new ErrorNegocio('Estacionamiento no encontrado', 404);
    if (p.rows[0].cliente_id !== clienteId) throw new ErrorNegocio('Este estacionamiento no te pertenece', 403);
    if (p.rows[0].cupos_disponibles <= 0) throw new ErrorNegocio('No quedan cupos libres para asegurar un espacio mensual', 409);
    const patentes = [d.patente, d.patente2].filter(Boolean);
    const dup = await client.query(
      `SELECT 1 FROM arriendos_mensuales WHERE estacionamiento_id=$1 AND estado='ACTIVO'
        AND (patente=ANY($2) OR patente2=ANY($2)) LIMIT 1`, [d.estacionamiento_id, patentes]);
    if (dup.rowCount) throw new ErrorNegocio('Esa patente ya tiene un arriendo mensual activo en este estacionamiento', 409);
    const a = await client.query(
      `INSERT INTO arriendos_mensuales(estacionamiento_id,cliente_nombre,cliente_email,patente,patente2,valor_mensual,inicio)
       VALUES($1,$2,$3,$4,$5,$6,${HOY}) RETURNING id`,
      [d.estacionamiento_id, d.cliente_nombre, d.cliente_email || null, d.patente, d.patente2 || null, d.valor_mensual]
    );
    const id = a.rows[0].id;
    await registrarPago(client, id, d.valor_mensual, d.metodo_pago);
    const upd = await client.query('UPDATE estacionamientos SET cupos_disponibles=cupos_disponibles-1 WHERE id=$1 RETURNING cupos_disponibles,cupo_maximo', [d.estacionamiento_id]);
    await client.query('COMMIT');
    emitCupos(d.estacionamiento_id, upd.rows[0].cupos_disponibles, upd.rows[0].cupo_maximo);
    await registrarAuditoria(clienteId, 'ARRIENDO_CREADO', 'arriendo', id, { estacionamiento_id: d.estacionamiento_id, valor_mensual: d.valor_mensual });
    return leer(pool, id);
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

async function propioActivo(db, clienteId, arriendoId) {
  const r = await db.query(
    `SELECT a.*, a.valor_mensual::float8 AS valor FROM arriendos_mensuales a JOIN estacionamientos e ON e.id=a.estacionamiento_id
      WHERE a.id=$1 AND e.cliente_id=$2 FOR UPDATE OF a`, [arriendoId, clienteId]);
  if (!r.rowCount) throw new ErrorNegocio('Arriendo no encontrado', 404);
  if (r.rows[0].estado !== 'ACTIVO') throw new ErrorNegocio('El arriendo ya está terminado', 409);
  return r.rows[0];
}

export async function pagarArriendo(clienteId, arriendoId, metodoPago) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const a = await propioActivo(client, clienteId, arriendoId);
    await registrarPago(client, arriendoId, a.valor, metodoPago);
    await client.query('COMMIT');
    await registrarAuditoria(clienteId, 'ARRIENDO_PAGADO', 'arriendo', arriendoId, { monto: a.valor, metodo_pago: metodoPago });
    return leer(pool, arriendoId);
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

// Devuelve el cupo al público. Si un auto del arriendo está dentro, su ticket queda como uno normal
// de $0 y el cupo vuelve cuando salga (closeTicket lo devuelve porque el arriendo ya no está activo).
export async function terminarArriendo(clienteId, arriendoId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const a = await propioActivo(client, clienteId, arriendoId);
    await client.query(`UPDATE arriendos_mensuales SET estado='TERMINADO', terminado_en=NOW() WHERE id=$1`, [arriendoId]);
    const dentro = await client.query(`SELECT 1 FROM tickets WHERE arriendo_id=$1 AND estado='ACTIVO' LIMIT 1`, [arriendoId]);
    let upd = null;
    if (!dentro.rowCount) {
      upd = await client.query('UPDATE estacionamientos SET cupos_disponibles=LEAST(cupo_maximo,cupos_disponibles+1) WHERE id=$1 RETURNING cupos_disponibles,cupo_maximo', [a.estacionamiento_id]);
    }
    await client.query('COMMIT');
    if (upd) emitCupos(a.estacionamiento_id, upd.rows[0].cupos_disponibles, upd.rows[0].cupo_maximo);
    await registrarAuditoria(clienteId, 'ARRIENDO_TERMINADO', 'arriendo', arriendoId, null);
    return leer(pool, arriendoId);
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

// Para la entrada: el arriendo ACTIVO del recinto que incluye esta patente, si existe.
export async function arriendoDePatente(db, estacionamientoId, patente) {
  if (!patente) return null;
  const r = await db.query(
    `SELECT id, cliente_nombre, patente, patente2, to_char(pagado_hasta,'YYYY-MM-DD') AS pagado_hasta,
            (pagado_hasta >= ${HOY}) AS vigente
       FROM arriendos_mensuales
      WHERE estacionamiento_id=$1 AND estado='ACTIVO' AND (patente=$2 OR patente2=$2)
      LIMIT 1`, [estacionamientoId, patente]);
  return r.rows[0] || null;
}
