import { env, contratoActivo } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../utils/mailer.js';
import { escapeHtml } from '../utils/html.js';

// Asuntos fijos: nunca llevan texto escrito por el postulante (un salto de línea en el asunto podría
// intentar agregar encabezados al correo).
const ASUNTO = {
  APROBADA: 'Tu postulación a Estacionados fue aprobada',
  RECHAZADA: 'Tu postulación a Estacionados no fue aprobada'
};

// Qué sigue para el postulante según lo que pasó con su cuenta al aprobar (ver revisarSolicitud).
const SIGUIENTE_PASO = {
  creada: 'Creamos tu cuenta de dueño. En un correo aparte te llegará el enlace para activarla y definir tu contraseña.',
  pendiente: 'Ya tienes una cuenta de dueño sin activar. En un correo aparte te llegará un nuevo enlace para activarla.',
  existente: 'Ya tienes una cuenta de dueño activa: ingresa con tu correo. Verás el estacionamiento en tu panel cuando lo habilitemos.',
  conflicto: 'Este correo ya está registrado con otro tipo de cuenta. Nuestro equipo te contactará para habilitar tu acceso.'
};

// Con el contrato de dueños activo, la activación llega después de firmarlo.
const SIGUIENTE_PASO_CONTRATO = {
  creada: 'Creamos tu cuenta de dueño. En un correo aparte te llegará el contrato de uso de la plataforma: apenas lo firmes, recibirás el enlace para activar tu cuenta y definir tu contraseña.',
  pendiente: 'Ya tienes una cuenta de dueño sin activar. En un correo aparte te llegará el contrato de uso de la plataforma: apenas lo firmes, recibirás el enlace para activarla.',
  existente: 'Ya tienes una cuenta de dueño activa: ingresa con tu correo. Si aún no firmas el contrato de uso de la plataforma, lo verás al iniciar sesión. Verás el estacionamiento en tu panel cuando lo habilitemos.'
};
const siguientePaso = cuenta => (contratoActivo() && SIGUIENTE_PASO_CONTRATO[cuenta]) || SIGUIENTE_PASO[cuenta] || SIGUIENTE_PASO.creada;

function cuerpo({ nombre_solicitante, nombre_establecimiento }, estado, comentario, cuenta) {
  const nombre = escapeHtml(nombre_solicitante);
  const recinto = escapeHtml(nombre_establecimiento);
  const nota = comentario ? escapeHtml(comentario) : '';
  if (estado === 'APROBADA') {
    return `<p>Hola ${nombre},</p>
<p>Revisamos la postulación de <strong>${recinto}</strong> y fue <strong>aprobada</strong>.</p>
${nota ? `<p>Comentario de nuestro equipo: ${nota}</p>` : ''}
<p>${siguientePaso(cuenta)}</p>
<p>Nunca te pediremos tu contraseña por correo ni por teléfono.</p>`;
  }
  return `<p>Hola ${nombre},</p>
<p>Revisamos la postulación de <strong>${recinto}</strong> y por ahora <strong>no fue aprobada</strong>.</p>
<p>Motivo: ${nota}</p>
<p>Puedes corregir lo indicado y volver a postular en <a href="${env.frontendUrl}">${escapeHtml(env.frontendUrl)}</a>.</p>`;
}

// Avisa al postulante el resultado de la revisión. Devuelve 'enviada', 'simulada' (sin SMTP) o
// 'fallida'. Nunca lanza: la revisión ya quedó guardada y un correo caído no debe deshacerla;
// soporte ve el resultado y puede avisar por teléfono.
export async function notificarRevision(solicitud, estado, comentario, cuenta = 'creada') {
  try {
    const r = await sendMail({ to: solicitud.email, subject: ASUNTO[estado], html: cuerpo(solicitud, estado, comentario, cuenta) });
    return r?.simulated ? 'simulada' : 'enviada';
  } catch (err) {
    logger.error({ err, estado }, 'No se pudo avisar al postulante el resultado de la revisión');
    return 'fallida';
  }
}
