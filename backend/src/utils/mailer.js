import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const transporter = env.smtp.host
  ? nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      // En 587 la conexión empieza en claro y se cifra con STARTTLS. requireTLS hace que, si el
      // servidor no ofrece cifrado, el envío falle en vez de mandar la contraseña del correo en claro.
      requireTLS: env.smtp.port !== 465,
      auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined
    })
  : null;

// Qué se registra de un correo cuando no hay SMTP configurado. En desarrollo se incluye el cuerpo
// (así se puede copiar el enlace de activación o de recuperación desde el log). En producción no:
// esos enlaces son de un solo uso y equivalen a una contraseña, no pueden quedar en los logs.
export function datosParaLog({ to, subject, html }, produccion = env.isProduction) {
  return produccion ? { to, subject } : { to, subject, html };
}

// Objeto (y no función suelta) para que las pruebas puedan reemplazar el envío con mock.method.
export const transporteCorreo = {
  async enviar({ to, subject, html }) {
    if (!transporter) {
      logger.info(datosParaLog({ to, subject, html }), 'SMTP no configurado: correo simulado');
      return { simulated: true };
    }
    return transporter.sendMail({ from: env.smtp.from, to, subject, html });
  }
};

export async function sendMail(msg) {
  return transporteCorreo.enviar(msg);
}
