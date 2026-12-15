import { Router } from 'express';
import { auth } from '../middleware/auth.middleware.js';
import { roles } from '../middleware/role.middleware.js';
import { z } from 'zod';
import { validateParams, validateQuery, validateBody } from '../middleware/validate.middleware.js';
import { idParamSchema } from '../validation/common.schema.js';
import { responderErrorNegocio } from '../utils/errores.js';
import { liquidacionesDelDueno, iniciarPagoLiquidacion, liquidacionesAdmin, marcarLiquidacion } from '../services/liquidacion.service.js';

const r = Router();

const periodoQuerySchema = z.object({ periodo: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: 'Periodo inválido (AAAA-MM)' }).optional() });
const marcarSchema = z.object({ estado: z.enum(['PAGADA', 'TRANSFERIDA'], { error: 'El estado debe ser PAGADA o TRANSFERIDA' }) }).strict();

// Administrador: todas las liquidaciones, o las de un mes.
r.get('/admin', auth, roles('ADMIN'), validateQuery(periodoQuerySchema), async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await liquidacionesAdmin(req.query.periodo || null));
});

// Administrador: registra un pago fuera de Webpay o la transferencia de un saldo a favor del dueño.
r.patch('/admin/:id', auth, roles('ADMIN'), validateParams(idParamSchema), validateBody(marcarSchema), async (req, res) => {
  try { res.json(await marcarLiquidacion(req.params.id, req.body.estado, req.user.id)); }
  catch (e) { responderErrorNegocio(res, e, e.status || 400); }
});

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
