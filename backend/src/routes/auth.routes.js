import {Router} from 'express';
import {login,logout,register,me,forgotPassword,resetPassword,changePassword,verificarMfa,configurarMfa,activarMfaCuenta,desactivarMfaCuenta} from '../controllers/auth.controller.js';
import {auth} from '../middleware/auth.middleware.js';
import {validateBody} from '../middleware/validate.middleware.js';
import {authLimiter,cambioClaveLimiter} from '../middleware/rateLimit.middleware.js';
import {loginSchema,registerSchema,forgotPasswordSchema,resetPasswordSchema,changePasswordSchema,verificarMfaSchema,activarMfaSchema,desactivarMfaSchema} from '../validation/auth.schema.js';
const r=Router();
r.post('/login',authLimiter,validateBody(loginSchema),login);
r.post('/register',authLimiter,validateBody(registerSchema),register);
r.get('/me',auth,me);
// Cambio de la propia contraseña (sesión iniciada). Permitido aunque la cuenta esté marcada para
// cambio obligatorio: es justamente el endpoint que levanta esa marca (ver auth.middleware.js).
r.post('/change-password',auth,cambioClaveLimiter,validateBody(changePasswordSchema),changePassword);
// Sin auth ni límite: da igual si ya expiró o nunca existió, solo borra la cookie del navegador.
r.post('/logout',logout);
r.post('/forgot-password',authLimiter,validateBody(forgotPasswordSchema),forgotPassword);
r.post('/reset-password',authLimiter,validateBody(resetPasswordSchema),resetPassword);
// Verificación en dos pasos. /mfa/verificar es el segundo paso del login (sin sesión todavía): lleva
// el mismo límite por IP que el login, además del bloqueo por cuenta.
r.post('/mfa/verificar',authLimiter,validateBody(verificarMfaSchema),verificarMfa);
r.post('/mfa/configurar',auth,configurarMfa);
r.post('/mfa/activar',auth,validateBody(activarMfaSchema),activarMfaCuenta);
r.post('/mfa/desactivar',auth,validateBody(desactivarMfaSchema),desactivarMfaCuenta);
export default r;
