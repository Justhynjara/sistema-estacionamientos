import { Router } from 'express';
import { auth } from '../middleware/auth.middleware.js';
import { roles } from '../middleware/role.middleware.js';
import { validateParams } from '../middleware/validate.middleware.js';
import { idParamSchema } from '../validation/common.schema.js';
import { responderErrorNegocio } from '../utils/errores.js';
import { liquidacionesDelDueno, iniciarPagoLiquidacion } from '../services/liquidacion.service.js';

const r = Router();

// Dueño: sus liquidaciones mensuales y el mes en curso estimado.
r.get('/', auth, roles('CLIENTE'), async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await liquidacionesDelDueno(req.user.id));
});

// Dueño: inicia el pago con Webpay de una liquidación pendiente (el monto sale de la base).
r.post('/:id/pagar', auth, roles('CLIENTE'), validateParams(idParamSchema), async (req, res) => {
  try { res.json(await iniciarPagoLiquidacion(req.user.id, req.params.id)); }
  catch (e) { responderErrorNegocio(res, e, e.status || 400); }
});

export default r;
