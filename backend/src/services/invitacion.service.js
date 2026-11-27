import crypto from 'crypto';
import { pool } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../utils/mailer.js';
import { escapeHtml } from '../utils/html.js';

// Las invitaciones duran más que una recuperación (30 min): la persona puede ver el correo al día
// siguiente. Usan la misma tabla y la misma pantalla que "olvidé mi contraseña".
export const INVITACION_TTL_HORAS = 72;

const ROL_LABEL = { USUARIO: 'usuario', CLIENTE: 'dueño de estacionamiento', SOPORTE: 'soporte', ADMIN: 'administrador' };

// Crea un enlace de un solo uso para definir la contraseña. Solo se guarda el hash del token: con
// una copia de la base nadie puede usar los enlaces vigentes. Los enlaces anteriores sin usar del
// mismo usuario se invalidan, para que solo valga el último correo recibido.
export async function crearEnlaceClave(usuarioId, minutos) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE password_resets SET used_at=NOW() WHERE usuario_id=$1 AND used_at IS NULL', [usuarioId]);
    await client.query(
      `INSERT INTO password_resets(usuario_id,token_hash,expires_at) VALUES($1,$2,NOW() + ($3 || ' minutes')::interval)`,
      [usuarioId, tokenHash, minutos]
    );
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
  return `${env.frontendUrl}/?reset=${token}`;
}

// Envía la invitación. Devuelve 'enviada', 'simulada' (sin SMTP configurado) o 'fallida': un correo
// caído no debe impedir crear la cuenta; el admin ve el estado y puede reenviarla.
export async function enviarInvitacion({ id, nombre, email, rol }) {
  try {
    const enlace = await crearEnlaceClave(id, INVITACION_TTL_HORAS * 60);
    const r = await sendMail({
      to: email,
      subject: 'Activa tu cuenta en Estacionados',
      html: `<p>Hola ${escapeHtml(nombre)},</p>
<p>Se creó tu cuenta de <strong>${escapeHtml(ROL_LABEL[rol] || rol)}</strong> en Estacionados.</p>
<p>Tu usuario es: <strong>${escapeHtml(email)}</strong></p>
<p>Para activarla, define tu contraseña en este enlace (válido por ${INVITACION_TTL_HORAS} horas y de un solo uso):</p>
<p><a href="${enlace}">${enlace}</a></p>
<p>Nunca te pediremos tu contraseña por correo ni por teléfono. Si no esperabas este mensaje, ignóralo.</p>`
    });
    return r?.simulated ? 'simulada' : 'enviada';
  } catch (err) {
    logger.error({ err, usuarioId: id }, 'No se pudo enviar la invitación');
    return 'fallida';
  }
}
