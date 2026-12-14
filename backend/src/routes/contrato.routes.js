import { Router } from 'express';
import { auth } from '../middleware/auth.middleware.js';
import { roles } from '../middleware/role.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { authLimiter, ipCliente } from '../middleware/rateLimit.middleware.js';
import { responderErrorNegocio } from '../utils/errores.js';
import { tokenContratoSchema, firmarTokenSchema, firmarSesionSchema } from '../validation/contrato.schema.js';
import { verPorToken, firmarPorToken, verEnSesion, firmarEnSesion } from '../services/contrato.service.js';

const r = Router();
// IP real del firmante (la web pasa por el proxy de Render: ver ipCliente) y su navegador, como prueba. Se guarda exacta, sin agrupar.
const meta = req => ({ ip: ipCliente(req), userAgent: req.get('user-agent') || '' });

// El token viaja en el cuerpo (POST) y no en la URL, para que no quede en los registros de acceso.
r.post('/publico/ver', authLimiter, validateBody(tokenContratoSchema), async (req, res) => {
  try { res.json(await verPorToken(req.body.token)); }
  catch (e) { return responderErrorNegocio(res, e, 404); }
});

r.post('/publico/firmar', authLimiter, validateBody(firmarTokenSchema), async (req, res) => {
  const { token, ...firmante } = req.body;
  try { res.json(await firmarPorToken(token, firmante, meta(req))); }
  catch (e) { return responderErrorNegocio(res, e, 404); }
});

r.get('/mio', auth, roles('CLIENTE'), async (req, res) => {
  res.json(await verEnSesion(req.user));
});

r.post('/mio/firmar', auth, roles('CLIENTE'), validateBody(firmarSesionSchema), async (req, res) => {
  try { res.json(await firmarEnSesion(req.user, req.body, meta(req))); }
  catch (e) { return responderErrorNegocio(res, e, 409); }
});

export default r;
