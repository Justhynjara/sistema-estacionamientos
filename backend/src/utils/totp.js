import crypto from 'crypto';

// TOTP (RFC 6238) con HMAC-SHA1, 6 dígitos y pasos de 30 s: el estándar que usan GitHub, Google
// Authenticator, Microsoft Authenticator, Authy y 1Password. Implementado con el crypto de Node
// para no sumar una dependencia por ~60 líneas (verificado contra los vectores del RFC).

const ALFABETO_B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PASO_S = 30;
const DIGITOS = 6;
const VENTANA = 1; // acepta el código anterior y el siguiente: tolera ±30 s de desfase de reloj

export function base32Encode(buf) {
  let bits = 0, valor = 0, out = '';
  for (const byte of buf) {
    valor = (valor << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALFABETO_B32[(valor >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALFABETO_B32[(valor << (5 - bits)) & 31];
  return out;
}

export function base32Decode(texto) {
  const limpio = String(texto).toUpperCase().replace(/[\s=]/g, '');
  let bits = 0, valor = 0;
  const out = [];
  for (const c of limpio) {
    const i = ALFABETO_B32.indexOf(c);
    if (i < 0) throw new Error('Secreto base32 inválido');
    valor = (valor << 5) | i; bits += 5;
    if (bits >= 8) { out.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function generarSecreto() {
  return crypto.randomBytes(20); // 160 bits, lo que recomienda el RFC 4226 para SHA-1
}

export function codigoTotp(secreto, paso) {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(paso));
  const hmac = crypto.createHmac('sha1', secreto).update(contador).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binario = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binario % 10 ** DIGITOS).padStart(DIGITOS, '0');
}

// Devuelve el paso (contador de 30 s) del código si es válido, o null. El paso sirve para impedir
// reutilizar un mismo código: quien lo vea por encima del hombro no puede usarlo de nuevo.
export function verificarTotp(secreto, codigo, ahoraMs = Date.now()) {
  const limpio = typeof codigo === 'string' ? codigo.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(limpio)) return null;
  const actual = Math.floor(ahoraMs / 1000 / PASO_S);
  const recibido = Buffer.from(limpio);
  for (let d = -VENTANA; d <= VENTANA; d++) {
    const esperado = Buffer.from(codigoTotp(secreto, actual + d));
    if (crypto.timingSafeEqual(esperado, recibido)) return actual + d;
  }
  return null;
}

// Enlace que se muestra como QR para que la app de autenticación agregue la cuenta.
export function uriOtpauth(secreto, email, emisor = 'Estacionados') {
  const etiqueta = `${encodeURIComponent(emisor)}:${encodeURIComponent(email)}`;
  return `otpauth://totp/${etiqueta}?secret=${base32Encode(secreto)}&issuer=${encodeURIComponent(emisor)}&algorithm=SHA1&digits=${DIGITOS}&period=${PASO_S}`;
}

// Códigos de respaldo: 8 caracteres sin los que se confunden al leerlos (0/O, 1/I/L), mostrados
// como XXXX-XXXX. 32^8 ≈ 10^12 combinaciones, y además cada uno sirve una sola vez.
const ALFABETO_RESPALDO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generarCodigosRespaldo(cantidad = 10) {
  return Array.from({ length: cantidad }, () => {
    const bytes = crypto.randomBytes(8);
    const c = Array.from(bytes, b => ALFABETO_RESPALDO[b % ALFABETO_RESPALDO.length]).join('');
    return `${c.slice(0, 4)}-${c.slice(4)}`;
  });
}

export function normalizarCodigoRespaldo(codigo) {
  const limpio = String(codigo ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return limpio.length === 8 ? limpio : null;
}

export function hashCodigoRespaldo(codigo) {
  return crypto.createHash('sha256').update(normalizarCodigoRespaldo(codigo) || '').digest('hex');
}
