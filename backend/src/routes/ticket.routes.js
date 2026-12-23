import { responderErrorNegocio } from '../utils/errores.js';
import {Router} from 'express';
import {auth} from '../middleware/auth.middleware.js';
import {roles} from '../middleware/role.middleware.js';
import {validateBody,validateQuery,validateParams} from '../middleware/validate.middleware.js';
import {ticketPublicoLimiter,reservaPublicaLimiter} from '../middleware/rateLimit.middleware.js';
import {ticketsEstadisticas} from '../services/estadisticas.service.js';
import {createTicket,closeTicket,reserveTicket,checkinTicket,ticketsDashboard,quoteTicket,activeTickets,getReservaPublica,getTicketPublico} from '../services/ticket.service.js';
import {createTicketSchema,reserveTicketSchema,closeTicketSchema,closeTicketWithMethodSchema,checkinSchema,dashboardQuerySchema,estadisticasQuerySchema,activeQuerySchema,codigoParamSchema} from '../validation/ticket.schema.js';

const r=Router();

r.post('/',auth,roles('CLIENTE'),validateBody(createTicketSchema),async(req,res)=>{
  try{res.status(201).json(await createTicket(req.body.estacionamiento_id,req.body.patente,req.user.id));}
  catch(e){responderErrorNegocio(res,e);}
});

r.post('/close',auth,roles('CLIENTE'),validateBody(closeTicketWithMethodSchema),async(req,res)=>{
  try{res.json(await closeTicket(req.body.codigo_qr,req.user.id,req.body.metodo_pago,req.body.cotizacion,req.body.estacionamiento_id));}
  catch(e){responderErrorNegocio(res,e);}
});

r.post('/quote',auth,roles('CLIENTE'),validateBody(closeTicketSchema),async(req,res)=>{
  try{res.json(await quoteTicket(req.body.codigo_qr,req.user.id,req.body.estacionamiento_id));}
  catch(e){responderErrorNegocio(res,e);}
});

r.get('/active',auth,roles('CLIENTE'),validateQuery(activeQuerySchema),async(req,res)=>{
  res.json(await activeTickets(req.user.id, req.query.estacionamiento_id || null));
});

// Reserva manual (sin micropago): solo el dueño/personal del estacionamiento, ej. reservas telefónicas.
// El público en general reserva vía POST /payments/webpay/reserve-start (con micropago anti-reservas-falsas).
r.post('/reserve',auth,roles('CLIENTE'),validateBody(reserveTicketSchema),async(req,res)=>{
  try{res.status(201).json(await reserveTicket(req.body.estacionamiento_id,req.body.patente,req.user.id));}
  catch(e){responderErrorNegocio(res,e);}
});

// Consulta pública de una reserva por su código (usado tras volver del pago Webpay).
r.get('/reserva/:codigo_qr',reservaPublicaLimiter,validateParams(codigoParamSchema),async(req,res)=>{
  try{res.json(await getReservaPublica(req.params.codigo_qr));}
  catch(e){responderErrorNegocio(res,e,404);}
});

// Vista pública de un ticket (lo que ve el conductor al escanear su QR con la cámara): tiempo
// transcurrido y monto a pagar hasta ahora. No requiere sesión; cambia con el tiempo, no se cachea.
r.get('/publico/:codigo_qr',ticketPublicoLimiter,validateParams(codigoParamSchema),async(req,res)=>{
  try{res.set('Cache-Control','no-store').json(await getTicketPublico(req.params.codigo_qr));}
  catch(e){responderErrorNegocio(res,e,404);}
});

// Check-in de una reserva al llegar al estacionamiento: lo hace el dueño (o su personal).
r.post('/checkin',auth,roles('CLIENTE'),validateBody(checkinSchema),async(req,res)=>{
  try{res.json(await checkinTicket(req.body.codigo_qr,req.user.id,req.body.estacionamiento_id));}
  catch(e){responderErrorNegocio(res,e);}
});

r.get('/dashboard',auth,roles('CLIENTE'),validateQuery(dashboardQuerySchema),async(req,res)=>{
  res.json(await ticketsDashboard(req.user.id, req.query.estacionamiento_id || null, req.query.fecha || null));
});

r.get('/estadisticas',auth,roles('CLIENTE'),validateQuery(estadisticasQuerySchema),async(req,res)=>{
  res.json(await ticketsEstadisticas(req.user.id, req.query.estacionamiento_id || null, req.query.dias));
});

export default r;
