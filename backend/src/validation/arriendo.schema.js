import { z } from 'zod';
import { normalizarPatente, esPatenteValida, MENSAJE_PATENTE } from './common.schema.js';

const patente = z.preprocess(normalizarPatente, z.string({ message: 'Ingresa la patente' }).refine(esPatenteValida, MENSAJE_PATENTE));
const metodo_pago = z.enum(['EFECTIVO', 'DEBITO', 'CREDITO', 'TRANSFERENCIA'], { message: 'Selecciona el medio de pago' });

export const crearArriendoSchema = z.object({
  estacionamiento_id: z.string().uuid('Id inválido'),
  cliente_nombre: z.string().trim().min(2, 'Ingresa el nombre del cliente').max(120),
  cliente_email: z.preprocess(v => (v === '' ? null : v), z.string().trim().email('Correo inválido').max(180).nullable().optional()),
  patente,
  patente2: z.preprocess(v => (v === '' || v == null ? null : normalizarPatente(v)),
    z.string().refine(esPatenteValida, MENSAJE_PATENTE).nullable().optional()),
  valor_mensual: z.coerce.number().int('El valor debe ser un número entero').min(1000, 'El valor mínimo es $1.000').max(5_000_000),
  metodo_pago
}).refine(d => !d.patente2 || d.patente2 !== d.patente, { message: 'La segunda patente debe ser distinta', path: ['patente2'] });

export const pagarArriendoSchema = z.object({ metodo_pago });
export const listarArriendosSchema = z.object({ estacionamiento_id: z.string().uuid().optional() });
