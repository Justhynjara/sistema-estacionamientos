import { responderErrorNegocio } from '../utils/errores.js';
import { Router } from 'express';
import { auth } from '../middleware/auth.middleware.js';
import { roles } from '../middleware/role.middleware.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.middleware.js';
import { solicitudLimiter } from '../middleware/rateLimit.middleware.js';
import { logger } from '../config/logger.js';
import { crearSolicitud, listSolicitudes, getSolicitud, revisarSolicitud, marcarProcesada, habilitarEstacionamiento } from '../services/solicitud.service.js';
import { notificarRevision } from '../services/notificacionSolicitud.service.js';
import { invitarCuenta } from '../services/contrato.service.js';
import { crearSolicitudSchema, revisarSolicitudSchema, listSolicitudesQuerySchema, habilitarEstacionamientoSchema } from '../validation/solicitud.schema.js';
import { idParamSchema } from '../validation/common.schema.js';

const r = Router();

// Pública: cualquier interesado en ser cliente (dueño de estacionamiento) puede postular.
r.post('/', solicitudLimiter, validateBody(crearSolicitudSchema), async (req, res) => {
  // Señuelo antibot (ver solicitud.schema.js): si vino lleno, se responde como si hubiera
  // funcionado, sin crear la solicitud ni delatar que fue detectado como bot.
  if (req.body.sitio_web) return res.status(201).json({ id: null, estado: 'PENDIENTE', created_at: new Date().toISOString() });
  try { res.status(201).json(await crearSolicitud(req.body)); }
  catch (e) {
    // El error de la base (tipos, rangos) no se le muestra al público: solo queda en el log.
    logger.error({ err: e }, 'No se pudo registrar una solicitud');
    res.status(500).json({ error: 'No se pudo registrar la solicitud. Intenta nuevamente.' });
  }
});

r.get('/', auth, roles('SOPORTE', 'ADMIN'), validateQuery(listSolicitudesQuerySchema), async (req, res) => {
  res.json(await listSolicitudes(req.query.estado));
});

r.get('/:id', auth, roles('SOPORTE', 'ADMIN'), validateParams(idParamSchema), async (req, res) => {
  try { res.json(await getSolicitud(req.params.id)); }
  catch(e){responderErrorNegocio(res,e,404);}
});

// Soporte valida los requisitos y aprueba o rechaza la postulación. Al aprobar puede crear o asignar
// la cuenta del dueño. Después se avisa por correo: primero el resultado y luego, si corresponde, el enlace para
// activar la cuenta. Los correos van después de guardar: si fallan, la revisión no se pierde y la
// respuesta lo informa para que soporte avise por otro medio.
r.patch('/:id/revision', auth, roles('SOPORTE'), validateParams(idParamSchema), validateBody(revisarSolicitudSchema), async (req, res) => {
  let resultado;
  try {
    const { cuenta } = req.body;
    // Sin indicación, la cuenta se crea con los datos del postulante (getSolicitud valida que exista).
    const destino = req.body.estado !== 'APROBADA' || cuenta === false ? null
      : cuenta ?? await getSolicitud(req.params.id).then(s => ({ nombre: s.nombre_solicitante, email: s.email }));
    resultado = await revisarSolicitud(req.params.id, req.body.estado, req.body.comentario, req.user.id, destino);
  }
  catch(e){ return responderErrorNegocio(res,e); }
  const { solicitud, cuenta, usuario } = resultado;
  const notificacion = await notificarRevision(solicitud, solicitud.estado, solicitud.comentario_soporte, cuenta);
  // Dueño sin contrato firmado: primero recibe el contrato; el enlace de activación llega al firmarlo.
  const envio = usuario && (cuenta === 'creada' || cuenta === 'pendiente') ? await invitarCuenta(usuario, solicitud.id) : { tipoEnvio: null, invitacion: null };
  res.json({ id: solicitud.id, estado: solicitud.estado, comentario_soporte: solicitud.comentario_soporte, cuenta, notificacion, ...envio });
});

// Admin registra el estacionamiento de una postulación aprobada y la deja procesada.
r.post('/:id/estacionamiento', auth, roles('ADMIN'), validateParams(idParamSchema), validateBody(habilitarEstacionamientoSchema), async (req, res) => {
  try { res.status(201).json(await habilitarEstacionamiento(req.params.id, req.body, req.user.id)); }
  catch(e){responderErrorNegocio(res,e);}
});

// Admin marca la solicitud como procesada una vez creó el usuario/estacionamiento correspondiente.
r.patch('/:id/procesar', auth, roles('ADMIN'), validateParams(idParamSchema), async (req, res) => {
  try { res.json(await marcarProcesada(req.params.id, req.user.id)); }
  catch(e){responderErrorNegocio(res,e);}
});

export default r;
