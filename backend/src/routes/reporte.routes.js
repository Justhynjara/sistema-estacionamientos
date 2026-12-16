import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { auth } from '../middleware/auth.middleware.js';
import { roles } from '../middleware/role.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { responderErrorNegocio } from '../utils/errores.js';
import { crearReporteSchema } from '../validation/reporte.schema.js';
import { crearReporte, misReportes } from '../services/reporte.service.js';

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

r.get('/mios', auth, roles('USUARIO', 'CLIENTE'), async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await misReportes(req.user.id));
});

export default r;
