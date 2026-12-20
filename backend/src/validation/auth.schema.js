import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(180, 'Email demasiado largo').email('Email inválido'),
  password: z.string().min(1, 'Contraseña requerida')
});

export const registerSchema = z.object({
  nombre: z.string().trim().min(2, 'Nombre muy corto').max(120),
  email: z.string().trim().toLowerCase().max(180, 'Email demasiado largo').email('Email inválido'),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').refine(v => v.trim().length >= 8, 'La contraseña no puede ser solo espacios')
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().max(180, 'Email demasiado largo').email('Email inválido')
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10, 'Token inválido'),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').refine(v => v.trim().length >= 8, 'La contraseña no puede ser solo espacios')
});

// Código de la app (6 dígitos) o de respaldo (XXXX-XXXX): el formato exacto lo valida el servicio.
const codigoMfa = z.string().trim().min(6, 'Código requerido').max(20, 'Código inválido');

export const changePasswordSchema = z.object({
  passwordActual: z.string().min(1, 'Contraseña actual requerida'),
  passwordNueva: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').refine(v => v.trim().length >= 8, 'La contraseña no puede ser solo espacios'),
  // Solo se exige si la cuenta tiene la verificación en dos pasos activa (lo decide el controlador).
  codigo: codigoMfa.optional()
});

export const verificarMfaSchema = z.object({
  mfaToken: z.string().min(10).max(2000),
  codigo: codigoMfa
});

export const activarMfaSchema = z.object({ codigo: codigoMfa });

export const desactivarMfaSchema = z.object({
  password: z.string().min(1, 'Contraseña requerida'),
  codigo: codigoMfa
});
