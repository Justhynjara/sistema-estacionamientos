import { z } from 'zod';

// Las patentes se escriben de muchas formas ("AB-1234", "ab 12 34", "BB·CD·12"): se guardan sin
// separadores y en mayúsculas. Formatos chilenos: autos de 6 caracteres (AB1234 antigua, BBCD12
// nueva) y motos de 5 (AB123 antigua, BCD12 nueva).
export const normalizarPatente = v => typeof v === 'string' ? v.replace(/[\s.\-·]/g, '').toUpperCase() : v;
const AUTO = /^(?:[A-Z]{2}\d{4}|[A-Z]{4}\d{2})$/;
const MOTO = /^(?:[A-Z]{2}\d{3}|[A-Z]{3}\d{2})$/;
export const tipoVehiculo = v => AUTO.test(v) ? 'AUTO' : MOTO.test(v) ? 'MOTO' : null;
export const esPatenteValida = v => typeof v === 'string' && tipoVehiculo(v) !== null;
export const MENSAJE_PATENTE = 'Patente inválida: autos AB1234 o BBCD12, motos AB123 o BCD12';

export const idParamSchema = z.object({
  id: z.string().uuid('Id inválido').transform(s => s.toLowerCase())
});
