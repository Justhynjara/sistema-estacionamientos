import crypto from 'crypto';
import { env } from '../config/env.js';

// Cifrado autenticado (AES-256-GCM) para datos que el servidor necesita leer de vuelta, como el
// secreto de la verificación en dos pasos: a diferencia de una contraseña no se puede guardar como
// hash, pero tampoco en claro. Con una copia de la base (un respaldo filtrado) no se pueden generar
// códigos sin además tener la clave, que vive solo en las variables de entorno.
//
// Clave: MFA_SECRET_KEY si está definida (recomendado en producción: permite rotar JWT_SECRET sin
// perder los secretos ya guardados); si no, se deriva de JWT_SECRET con HKDF para un uso distinto.
function clave() {
  if (env.mfaSecretKey) return crypto.createHash('sha256').update(env.mfaSecretKey).digest();
  return Buffer.from(crypto.hkdfSync('sha256', env.jwtSecret, 'estacionados', 'mfa-totp-v1', 32));
}

// Etiqueta de autenticación de 16 bytes, fijada también al descifrar: sin esto, GCM acepta etiquetas
// truncadas (p. ej. 4 bytes), que se pueden adivinar por fuerza bruta para colar datos alterados.
const LARGO_TAG = 16;

// Formato: v1.<iv>.<datos>.<tag>, en base64url.
export function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', clave(), iv, { authTagLength: LARGO_TAG });
  const datos = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return ['v1', iv, datos, c.getAuthTag()].map(x => (typeof x === 'string' ? x : x.toString('base64url'))).join('.');
}

export function descifrar(cifrado) {
  const [version, iv, datos, tag] = String(cifrado).split('.');
  if (version !== 'v1' || !iv || !datos || !tag) throw new Error('Formato cifrado inválido');
  const etiqueta = Buffer.from(tag, 'base64url');
  if (etiqueta.length !== LARGO_TAG) throw new Error('Etiqueta de autenticación inválida');
  const d = crypto.createDecipheriv('aes-256-gcm', clave(), Buffer.from(iv, 'base64url'), { authTagLength: LARGO_TAG });
  d.setAuthTag(etiqueta);
  return Buffer.concat([d.update(Buffer.from(datos, 'base64url')), d.final()]).toString('utf8');
}
