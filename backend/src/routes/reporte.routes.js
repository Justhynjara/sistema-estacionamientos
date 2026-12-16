import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { auth } from '../middleware/auth.middleware.js';
import { roles } from '../middleware/role.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { responderErrorNegocio } from '../utils/errores.js';
import { crearReporteSchema, crearReportePublicoSchema } from '../validation/reporte.schema.js';
import { crearReporte, crearReportePublico, misReportes } from '../services/reporte.service.js';
import { realIp } from '../middleware/rateLimit.middleware.js';

const r = Router();

// 5 reportes por usuario por hora: suficiente para reportar varios problemas reales y corta a quien
// quiera llenar Jira de tickets. Va después de auth, así que la clave es la cuenta y no la IP.
const reporteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: req => `usuario:${req.user.id}`,
  message: { error: 'Ya enviaste varios reportes en la última hora. Intenta nuevamente más tarde.' }
});

r.post('/', auth, roles('USUARIO', 'CLIENTE'), reporteLimiter, validateBody(crearReporteSchema), async (req, res) => {
  try { res.status(201).json(await crearReporte({ id: req.user.id, rol: req.user.rol }, req.body)); }
  catch (e) { responderErrorNegocio(res, e, 400); }
});

// Sin sesión (conductores): 3 por IP por hora, más estricto que con cuenta porque no hay identidad.
const reportePublicoLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: realIp,
  message: { error: 'Ya se enviaron varios reportes desde esta conexión en la última hora. Intenta nuevamente más tarde.' }
});

r.post('/publico', reportePublicoLimiter, validateBody(crearReportePublicoSchema), async (req, res) => {
  // Campo trampa lleno: se responde como si todo saliera bien, para no enseñarle al bot qué falló.
  if (req.body.sitio) return res.status(201).json({ jiraKey: null, estado: 'RECIBIDO' });
  res.status(201).json(await crearReportePublico(req.body));
});

r.get('/mios', auth, roles('USUARIO', 'CLIENTE'), async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await misReportes(req.user.id));
});

export default r;
