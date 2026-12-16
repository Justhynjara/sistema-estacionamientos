import { z } from 'zod';

export const crearReporteSchema = z.object({
  categoria: z.enum(['PAGO', 'RESERVA', 'CUENTA', 'ESTACIONAMIENTO', 'OTRO'], { error: 'Elige una categoría' }),
  asunto: z.string().trim().min(5, 'El asunto debe tener al menos 5 caracteres').max(120, 'El asunto puede tener hasta 120 caracteres'),
  detalle: z.string().trim().min(10, 'Cuéntanos un poco más (mínimo 10 caracteres)').max(2000, 'El detalle puede tener hasta 2000 caracteres'),
  referencia: z.string().trim().max(40, 'El código puede tener hasta 40 caracteres').optional().nullable()
    .transform(v => v || null),
  estacionamientoId: z.uuid({ error: 'Estacionamiento no válido' }).optional().nullable()
}).strict();
