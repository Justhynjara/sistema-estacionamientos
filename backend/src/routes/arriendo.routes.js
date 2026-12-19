import { Router } from 'express';
import { auth } from '../middleware/auth.middleware.js';
import { roles } from '../middleware/role.middleware.js';
import { validateBody, validateQuery, validateParams } from '../middleware/validate.middleware.js';
import { responderErrorNegocio } from '../utils/errores.js';
import { idParamSchema } from '../validation/common.schema.js';
import { crearArriendoSchema, pagarArriendoSchema, listarArriendosSchema } from '../validation/arriendo.schema.js';
import { listarArriendos, crearArriendo, pagarArriendo, terminarArriendo } from '../services/arriendo.service.js';

// Arriendos mensuales del dueño: solo sobre sus propios estacionamientos.
const r = Router();
r.use(auth, roles('CLIENTE'));

r.get('/', validateQuery(listarArriendosSchema), async (req, res) => {
  res.json(await listarArriendos(req.user.id, req.query.estacionamiento_id || null));
});

r.post('/', validateBody(crearArriendoSchema), async (req, res) => {
  try { res.status(201).json(await crearArriendo(req.user.id, req.body)); }
  catch (e) { responderErrorNegocio(res, e); }
});

r.post('/:id/pagos', validateParams(idParamSchema), validateBody(pagarArriendoSchema), async (req, res) => {
  try { res.status(201).json(await pagarArriendo(req.user.id, req.params.id, req.body.metodo_pago)); }
  catch (e) { responderErrorNegocio(res, e); }
});

r.post('/:id/terminar', validateParams(idParamSchema), async (req, res) => {
  try { res.json(await terminarArriendo(req.user.id, req.params.id)); }
  catch (e) { responderErrorNegocio(res, e); }
});

export default r;
