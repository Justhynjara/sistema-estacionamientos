import { z } from 'zod';
import { normalizarRut, rutValido } from '../utils/rut.js';

const rut = z.string().trim().max(15)
  .refine(rutValido, 'RUT inválido: revisa el número y el dígito verificador')
  .transform(normalizarRut);

export const tokenContratoSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/, 'Enlace inválido')
});

const datosFirma = {
  nombre: z.string().trim().min(5, 'Escribe tu nombre completo').max(120),
  rut,
  // Si firma en representación de una empresa, ambos datos van juntos.
  razon_social: z.string().trim().max(150).optional().default(''),
  rut_empresa: z.string().trim().max(15).optional().default(''),
  acepto: z.literal(true, { error: 'Debes aceptar el contrato para firmarlo' })
};

function empresaCompleta(d, ctx) {
  if (!d.razon_social && !d.rut_empresa) return;
  if (d.razon_social.length < 2) ctx.addIssue({ code: 'custom', path: ['razon_social'], message: 'Escribe la razón social de la empresa' });
  if (!rutValido(d.rut_empresa)) ctx.addIssue({ code: 'custom', path: ['rut_empresa'], message: 'RUT de la empresa inválido' });
}
const normalizarEmpresa = d => ({ ...d, rut_empresa: d.rut_empresa ? normalizarRut(d.rut_empresa) : '' });

export const firmarSesionSchema = z.object(datosFirma).strict().superRefine(empresaCompleta).transform(normalizarEmpresa);
export const firmarTokenSchema = z.object({ ...tokenContratoSchema.shape, ...datosFirma }).strict().superRefine(empresaCompleta).transform(normalizarEmpresa);
