import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { ErrorNegocio } from '../utils/errores.js';
import { pool } from '../config/database.js';
import { registrarAuditoria } from './audit.service.js';

export async function crearSolicitud(data) {
  const r = await pool.query(
    `INSERT INTO solicitudes_cliente
      (nombre_solicitante,email,telefono,nombre_establecimiento,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_estimado,descripcion,fotos,
       rut_solicitante,razon_social,rut_empresa)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15)
     RETURNING id,estado,created_at`,
    [
      data.nombre_solicitante, data.email, data.telefono || null, data.nombre_establecimiento, data.direccion,
      data.latitud ?? null, data.longitud ?? null, data.precio_minuto, data.tarifa_minima ?? 0, data.cupo_estimado, data.descripcion || null,
      JSON.stringify(data.fotos || []),
      data.rut_solicitante || null, data.razon_social || null, data.rut_empresa || null
    ]
  );
  return r.rows[0];
}

// Para el admin: cliente_id es la cuenta de dueño que soporte designó al aprobar, y cuenta_activada
// dice si esa persona ya definió su contraseña.
export async function listSolicitudes(estado) {
  const r = await pool.query(
    `SELECT s.id,s.nombre_solicitante,s.email,s.telefono,s.rut_solicitante,s.razon_social,s.rut_empresa,s.nombre_establecimiento,s.direccion,s.latitud,s.longitud,
            s.precio_minuto,s.tarifa_minima,s.cupo_estimado,s.descripcion,s.estado,s.comentario_soporte,s.created_at,s.updated_at,
            jsonb_array_length(s.fotos) AS cantidad_fotos,
            s.cliente_id, u.email AS cliente_email, (u.id IS NOT NULL AND NOT u.debe_cambiar_password) AS cuenta_activada
     FROM solicitudes_cliente s
     LEFT JOIN usuarios u ON u.id = s.cliente_id
     WHERE ($1::text IS NULL OR s.estado=$1)
     ORDER BY s.created_at DESC`,
    [estado || null]
  );
  return r.rows;
}

export async function getSolicitud(id) {
  const r = await pool.query(`SELECT * FROM solicitudes_cliente WHERE id=$1`, [id]);
  if (!r.rowCount) throw new ErrorNegocio('Solicitud no encontrada');
  return r.rows[0];
}

// Al aprobar, soporte designa la cuenta del dueño: por defecto, una nueva con el nombre y el correo
// del postulante; también puede corregirlos o indicar el correo de un dueño que ya tiene cuenta.
// Nadie conoce la clave de una cuenta nueva: es aleatoria y la persona define la suya con el enlace.
// - 'creada': cuenta nueva, pendiente de activar.
// - 'pendiente': ya era dueño pero nunca activó su cuenta; se le reenvía el enlace.
// - 'existente': ya era dueño con cuenta activa; se reutiliza.
// - 'conflicto': el correo es de un conductor o del personal. No se le cambia el rol en silencio:
//   el admin decide.
async function asegurarCuentaDuenio(client, { nombre, email }) {
  const r = await client.query('SELECT id,nombre,email,rol,activo,debe_cambiar_password FROM usuarios WHERE email=$1 FOR UPDATE', [email]);
  if (r.rowCount) {
    const u = r.rows[0];
    if (u.rol !== 'CLIENTE') return { cuenta: 'conflicto', usuario: null };
    return { cuenta: u.debe_cambiar_password && u.activo ? 'pendiente' : 'existente', usuario: u };
  }
  const hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  const n = await client.query(
    `INSERT INTO usuarios(nombre,email,password_hash,rol,debe_cambiar_password) VALUES($1,$2,$3,'CLIENTE',TRUE)
     RETURNING id,nombre,email,rol,activo,debe_cambiar_password`,
    [nombre, email, hash]
  );
  return { cuenta: 'creada', usuario: n.rows[0] };
}

// cuentaDestino: { nombre, email } designados por soporte, o null para aprobar sin crear cuenta.
export async function revisarSolicitud(id, estado, comentario, revisorId, cuentaDestino = null) {
  const client = await pool.connect();
  let solicitud, cuenta = null, usuario = null;
  try {
    await client.query('BEGIN');
    const r = await client.query(
      `UPDATE solicitudes_cliente SET estado=$1,comentario_soporte=$2,revisado_por=$3,updated_at=NOW()
       WHERE id=$4 AND estado='PENDIENTE'
       RETURNING id,estado,comentario_soporte,email,nombre_solicitante,nombre_establecimiento`,
      [estado, comentario || null, revisorId, id]
    );
    if (!r.rowCount) throw new ErrorNegocio('La solicitud ya fue revisada o no existe');
    solicitud = r.rows[0];
    if (estado === 'APROBADA' && cuentaDestino) {
      ({ cuenta, usuario } = await asegurarCuentaDuenio(client, cuentaDestino));
      if (usuario) await client.query('UPDATE solicitudes_cliente SET cliente_id=$1 WHERE id=$2', [usuario.id, id]);
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }

  await registrarAuditoria(revisorId, 'solicitud.revisar', 'solicitud', id, { estado, comentario: comentario || null, cuenta });
  if (cuenta === 'creada') await registrarAuditoria(revisorId, 'usuario.crear', 'usuario', usuario.id, { email: usuario.email, rol: 'CLIENTE', origen: 'solicitud' });
  return { solicitud, cuenta, usuario };
}

// El admin registra el estacionamiento de una postulación aprobada: toma los datos de la solicitud,
// lo asigna a la cuenta del dueño y fija el cupo máximo que él aprueba (no el que declaró el dueño).
// Todo en una transacción, para no dejar un estacionamiento creado con la solicitud sin cerrar.
export async function habilitarEstacionamiento(id, { cupo_maximo, latitud, longitud }, adminId) {
  const client = await pool.connect();
  let est;
  try {
    await client.query('BEGIN');
    const s = await client.query(`SELECT * FROM solicitudes_cliente WHERE id=$1 FOR UPDATE`, [id]);
    if (!s.rowCount || s.rows[0].estado !== 'APROBADA') throw new ErrorNegocio('La solicitud no está aprobada por soporte o ya fue procesada');
    const sol = s.rows[0];
    // Sin cuenta designada por soporte, se usa la del correo del postulante si ya es dueño.
    const u = sol.cliente_id
      ? await client.query(`SELECT id FROM usuarios WHERE id=$1 AND rol='CLIENTE' AND activo`, [sol.cliente_id])
      : await client.query(`SELECT id FROM usuarios WHERE email=$1 AND rol='CLIENTE' AND activo`, [sol.email]);
    if (!u.rowCount) throw new ErrorNegocio('La postulación no tiene una cuenta de dueño activa. Créala o actívala en la pestaña Usuarios.');
    const lat = latitud ?? sol.latitud, lng = longitud ?? sol.longitud;
    if (lat == null || lng == null) throw new ErrorNegocio('La postulación no trae ubicación: indícala en el mapa.');
    const e = await client.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING *`,
      [u.rows[0].id, sol.nombre_establecimiento, sol.direccion, lat, lng, sol.precio_minuto, sol.tarifa_minima, cupo_maximo]
    );
    est = e.rows[0];
    await client.query(`UPDATE solicitudes_cliente SET estado='PROCESADA',updated_at=NOW() WHERE id=$1`, [id]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
  await registrarAuditoria(adminId, 'estacionamiento.crear', 'estacionamiento', est.id, { nombre: est.nombre, cliente_id: est.cliente_id, cupo_maximo, solicitud_id: id });
  await registrarAuditoria(adminId, 'solicitud.procesar', 'solicitud', id);
  return est;
}

export async function marcarProcesada(id, adminId) {
  const r = await pool.query(
    `UPDATE solicitudes_cliente SET estado='PROCESADA',updated_at=NOW()
     WHERE id=$1 AND estado='APROBADA'
     RETURNING id,estado`,
    [id]
  );
  if (!r.rowCount) throw new ErrorNegocio('La solicitud no está aprobada o no existe');
  await registrarAuditoria(adminId, 'solicitud.procesar', 'solicitud', id);
  return r.rows[0];
}
