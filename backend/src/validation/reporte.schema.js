import { z } from 'zod';

const comunes = {
  categoria: z.enum(['PAGO', 'RESERVA', 'CUENTA', 'ESTACIONAMIENTO', 'CONSULTA', 'OTRO'], { error: 'Elige una categoría' }),
  asunto: z.string().trim().min(5, 'El asunto debe tener al menos 5 caracteres').max(120, 'El asunto puede tener hasta 120 caracteres'),
  detalle: z.string().trim().min(10, 'Cuéntanos un poco más (mínimo 10 caracteres)').max(2000, 'El detalle puede tener hasta 2000 caracteres'),
  referencia: z.string().trim().max(40, 'El código puede tener hasta 40 caracteres').optional().nullable()
    .transform(v => v || null)
};

export const crearReporteSchema = z.object({
  ...comunes,
  estacionamientoId: z.uuid({ error: 'Estacionamiento no válido' }).optional().nullable()
}).strict();

// Formulario público (conductores sin cuenta): nombre y correo para responder. `sitio` es un campo
// trampa oculto: una persona lo deja vacío; los bots que rellenan todo lo llenan.
export const crearReportePublicoSchema = z.object({
  ...comunes,
  nombre: z.string().trim().min(2, 'Escribe tu nombre').max(120, 'Nombre demasiado largo'),
  email: z.string().trim().toLowerCase().max(180, 'Correo demasiado largo').email('Correo inválido'),
  sitio: z.string().max(200).optional()
}).strict();

// Respuesta del dueño o conductor dentro de la conversación de su solicitud.
export const mensajeReporteSchema = z.object({
  texto: z.string().trim().min(1, 'Escribe tu mensaje').max(2000, 'El mensaje puede tener hasta 2000 caracteres')
}).strict();
