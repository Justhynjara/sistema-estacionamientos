import crypto from 'crypto';
import { pool } from '../config/database.js';
import { env, contratoActivo } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../utils/mailer.js';
import { escapeHtml } from '../utils/html.js';
import { ErrorNegocio } from '../utils/errores.js';
import { registrarAuditoria } from './audit.service.js';
import { enviarInvitacion } from './invitacion.service.js';
import { CONTRATO_VERSION, construirContrato, textoPlano, constanciaFirma } from '../legal/contratoOperador.js';

// El enlace de firma dura una semana: el dueño puede querer leerlo con calma o consultarlo.
export const CONTRATO_TTL_DIAS = 7;

const hash = t => crypto.createHash('sha256').update(t).digest('hex');
const ENLACE_INVALIDO = 'El enlace del contrato no es válido o ya venció. Pide uno nuevo a soporte.';

// ¿Este usuario debe firmar antes de usar la plataforma? Solo los dueños (CLIENTE), solo con el
// contrato activo (datos de la empresa configurados) y solo si no firmaron la versión vigente.
export async function contratoPendiente(usuario, db = pool) {
  if (!contratoActivo() || usuario?.rol !== 'CLIENTE') return false;
  const r = await db.query(
    `SELECT 1 FROM contratos WHERE usuario_id=$1 AND version=$2 AND estado='FIRMADO'`,
    [usuario.id, CONTRATO_VERSION]
  );
  return r.rowCount === 0;
}

async function recintosDe(usuarioId, solicitudId, db = pool) {
  const r = await db.query(
    `SELECT nombre, direccion FROM estacionamientos WHERE cliente_id=$1
     UNION
     SELECT nombre_establecimiento, direccion FROM solicitudes_cliente
      WHERE id=$2 AND estado IN ('APROBADA','PROCESADA')
     ORDER BY 1`,
    [usuarioId, solicitudId]
  );
  return r.rows;
}

// Anula los enlaces pendientes anteriores y crea uno nuevo: solo vale el último correo recibido.
async function crearEnlaceContrato(usuarioId, solicitudId) {
  const token = crypto.randomBytes(32).toString('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE contratos SET estado='ANULADO', token_hash=NULL WHERE usuario_id=$1 AND estado='PENDIENTE'`, [usuarioId]);
    await client.query(
      `INSERT INTO contratos(usuario_id,solicitud_id,version,token_hash,token_expira)
       VALUES($1,$2,$3,$4,NOW() + ($5 || ' days')::interval)`,
      [usuarioId, solicitudId, CONTRATO_VERSION, hash(token), CONTRATO_TTL_DIAS]
    );
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
  return `${env.frontendUrl}/?contrato=${token}`;
}

// Envía el enlace para firmar. Devuelve 'enviada', 'simulada' o 'fallida', igual que la invitación.
export async function enviarContrato({ id, nombre, email }, solicitudId = null) {
  try {
    const enlace = await crearEnlaceContrato(id, solicitudId);
    const r = await sendMail({
      to: email,
      subject: 'Firma tu contrato para activar tu cuenta en Estacionados',
      html: `<p>Hola ${escapeHtml(nombre)},</p>
<p>Para activar tu cuenta de dueño de estacionamiento, primero debes leer y firmar el contrato de uso de la plataforma. En él se detallan las condiciones del servicio y tu responsabilidad sobre los vehículos que ingresen a tu recinto.</p>
<p>Léelo y fírmalo en este enlace (válido por ${CONTRATO_TTL_DIAS} días):</p>
<p><a href="${enlace}">${enlace}</a></p>
<p>Apenas lo firmes, te enviaremos una copia y el enlace para crear tu contraseña.</p>
<p>Si no esperabas este mensaje, ignóralo.</p>`
    });
    return r?.simulated ? 'simulada' : 'enviada';
  } catch (err) {
    logger.error({ err, usuarioId: id }, 'No se pudo enviar el contrato');
    return 'fallida';
  }
}

// Punto único para dar acceso a una cuenta nueva: los dueños sin contrato reciben primero el
// contrato (y la invitación llega al firmarlo); el resto recibe la invitación de inmediato.
export async function invitarCuenta(usuario, solicitudId = null) {
  if (await contratoPendiente(usuario)) {
    return { tipoEnvio: 'contrato', invitacion: await enviarContrato(usuario, solicitudId) };
  }
  return { tipoEnvio: 'invitacion', invitacion: await enviarInvitacion(usuario) };
}

async function pendientePorToken(token, db = pool, bloquear = false) {
  const r = await db.query(
    `SELECT c.id, c.usuario_id, c.solicitud_id, u.nombre, u.email, u.rol, u.activo, u.debe_cambiar_password
       FROM contratos c JOIN usuarios u ON u.id = c.usuario_id
      WHERE c.token_hash=$1 AND c.estado='PENDIENTE' AND c.token_expira > NOW()${bloquear ? ' FOR UPDATE OF c' : ''}`,
    [hash(token)]
  );
  const fila = r.rows[0];
  if (!fila || !fila.activo || fila.rol !== 'CLIENTE') throw new ErrorNegocio(ENLACE_INVALIDO);
  // Enlace viejo de alguien que ya firmó la versión vigente (por ejemplo, en su sesión).
  if (!(await contratoPendiente({ id: fila.usuario_id, rol: fila.rol }, db)))
    throw new ErrorNegocio('Ya firmaste la versión vigente del contrato. Puedes iniciar sesión; si aún no creas tu contraseña, pide a soporte que te reenvíe el enlace de activación.');
  return fila;
}

const empresa = () => env.empresa;

// Datos del firmante que ya dio al postular, para que no tenga que escribirlos otra vez.
async function datosPostulacion(usuarioId, solicitudId, db = pool) {
  const r = await db.query(
    `SELECT rut_solicitante, razon_social, rut_empresa FROM solicitudes_cliente
      WHERE (id=$2 OR cliente_id=$1) AND rut_solicitante IS NOT NULL
      ORDER BY (id IS NOT DISTINCT FROM $2) DESC, created_at DESC LIMIT 1`,
    [usuarioId, solicitudId]
  );
  const f = r.rows[0];
  return f ? { rut: f.rut_solicitante, razon_social: f.razon_social || '', rut_empresa: f.rut_empresa || '' } : null;
}

// Vista previa (sin datos del firmante) para quien llega desde el correo.
export async function verPorToken(token) {
  if (!contratoActivo()) throw new ErrorNegocio(ENLACE_INVALIDO);
  const f = await pendientePorToken(token);
  return {
    contrato: construirContrato({ empresa: empresa(), recintos: await recintosDe(f.usuario_id, f.solicitud_id) }),
    nombre: f.nombre,
    email: f.email,
    prellenado: await datosPostulacion(f.usuario_id, f.solicitud_id)
  };
}

// Vista previa para un dueño con sesión iniciada que aún no firma la versión vigente.
export async function verEnSesion(usuario) {
  if (!(await contratoPendiente(usuario))) return { pendiente: false };
  const r = await pool.query('SELECT nombre FROM usuarios WHERE id=$1', [usuario.id]);
  return {
    pendiente: true,
    contrato: construirContrato({ empresa: empresa(), recintos: await recintosDe(usuario.id, null) }),
    nombre: r.rows[0]?.nombre || '',
    prellenado: await datosPostulacion(usuario.id, null)
  };
}

async function guardarFirma(client, { contratoId, usuarioId, solicitudId, firmante, meta }) {
  const operador = { nombre: firmante.nombre, rut: firmante.rut, razonSocial: firmante.razon_social || null, rutEmpresa: firmante.rut_empresa || null };
  const fecha = new Date();
  const contrato = construirContrato({ empresa: empresa(), operador, recintos: await recintosDe(usuarioId, solicitudId, client) });
  const texto = textoPlano(contrato, constanciaFirma({ operador, fecha }));
  const valores = [operador.nombre, operador.rut, operador.razonSocial, operador.rutEmpresa, texto, hash(texto), meta.ip?.slice(0, 64) || null, meta.userAgent?.slice(0, 300) || null, fecha];
  let r;
  if (contratoId) {
    r = await client.query(
      `UPDATE contratos SET estado='FIRMADO', token_hash=NULL, firmante_nombre=$1, firmante_rut=$2, empresa_razon_social=$3,
              empresa_rut=$4, texto=$5, texto_sha256=$6, ip=$7, user_agent=$8, firmado_en=$9
        WHERE id=$10 RETURNING id, version, texto, texto_sha256, firmado_en`,
      [...valores, contratoId]
    );
  } else {
    r = await client.query(
      `INSERT INTO contratos(usuario_id,version,estado,firmante_nombre,firmante_rut,empresa_razon_social,empresa_rut,texto,texto_sha256,ip,user_agent,firmado_en)
       VALUES($10,$11,'FIRMADO',$1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, version, texto, texto_sha256, firmado_en`,
      [...valores, usuarioId, CONTRATO_VERSION]
    );
  }
  await client.query(`UPDATE contratos SET estado='ANULADO', token_hash=NULL WHERE usuario_id=$1 AND estado='PENDIENTE'`, [usuarioId]);
  return r.rows[0];
}

async function enviarCopia({ nombre, email }, firmado) {
  try {
    const parrafos = firmado.texto.trim().split('\n').map(l => l ? `<p>${escapeHtml(l)}</p>` : '').join('');
    const r = await sendMail({
      to: email,
      subject: 'Copia de tu contrato firmado — Estacionados',
      html: `<p>Hola ${escapeHtml(nombre)},</p><p>Esta es la copia del contrato que firmaste. Guárdala como respaldo.</p>
<hr>${parrafos}<hr>
<p>Huella digital del texto (SHA-256): ${escapeHtml(firmado.texto_sha256)}</p>`
    });
    return r?.simulated ? 'simulada' : 'enviada';
  } catch (err) {
    logger.error({ err }, 'No se pudo enviar la copia del contrato');
    return 'fallida';
  }
}

// Firma desde el enlace del correo (sin sesión). Al firmar, se envía la copia y, si la cuenta
// todavía no tiene contraseña, el enlace para crearla.
export async function firmarPorToken(token, firmante, meta) {
  if (!contratoActivo()) throw new ErrorNegocio(ENLACE_INVALIDO);
  const client = await pool.connect();
  let fila, firmado;
  try {
    await client.query('BEGIN');
    fila = await pendientePorToken(token, client, true);
    firmado = await guardarFirma(client, { contratoId: fila.id, usuarioId: fila.usuario_id, solicitudId: fila.solicitud_id, firmante, meta });
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
  await registrarAuditoria(fila.usuario_id, 'contrato.firmar', 'contrato', firmado.id, { version: firmado.version, sha256: firmado.texto_sha256, via: 'enlace' });
  const copia = await enviarCopia(fila, firmado);
  const usuario = { id: fila.usuario_id, nombre: fila.nombre, email: fila.email, rol: fila.rol };
  const invitacion = fila.debe_cambiar_password ? await enviarInvitacion(usuario) : null;
  return { version: firmado.version, copia, invitacion };
}

// Firma de un dueño con sesión iniciada (por ejemplo, uno que ya operaba antes del contrato).
export async function firmarEnSesion(usuario, firmante, meta) {
  if (!(await contratoPendiente(usuario))) throw new ErrorNegocio('No tienes un contrato pendiente de firma.');
  const client = await pool.connect();
  let firmado;
  try {
    await client.query('BEGIN');
    // Serializa dos envíos simultáneos del mismo dueño: el índice único por versión rechazaría el
    // segundo, pero así se responde un mensaje claro en vez de un error de base de datos.
    await client.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE', [usuario.id]);
    if (!(await contratoPendiente(usuario, client))) throw new ErrorNegocio('No tienes un contrato pendiente de firma.');
    firmado = await guardarFirma(client, { contratoId: null, usuarioId: usuario.id, solicitudId: null, firmante, meta });
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
  await registrarAuditoria(usuario.id, 'contrato.firmar', 'contrato', firmado.id, { version: firmado.version, sha256: firmado.texto_sha256, via: 'sesion' });
  const r = await pool.query('SELECT nombre, email FROM usuarios WHERE id=$1', [usuario.id]);
  const copia = await enviarCopia(r.rows[0], firmado);
  return { version: firmado.version, copia };
}
