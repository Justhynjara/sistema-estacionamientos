import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { base32Encode, base32Decode, codigoTotp, verificarTotp, generarSecreto, uriOtpauth, normalizarCodigoRespaldo } from '../utils/totp.js';
import { cifrar, descifrar } from '../utils/cifrado.js';

// Vectores del RFC 6238 (apéndice B, SHA-1, secreto ASCII "12345678901234567890"), en 6 dígitos:
// los mismos que calcula Google Authenticator / Microsoft Authenticator.
const SECRETO_RFC = Buffer.from('12345678901234567890');

describe('TOTP (RFC 6238)', () => {
  test('coincide con los vectores oficiales', () => {
    const casos = [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']];
    for (const [t, esperado] of casos) assert.equal(codigoTotp(SECRETO_RFC, Math.floor(t / 30)), esperado, `t=${t}`);
  });

  test('base32 ida y vuelta (formato que leen las apps de autenticación)', () => {
    assert.equal(base32Encode(Buffer.from('12345678901234567890')), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    assert.deepEqual(base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq'), SECRETO_RFC);
  });

  test('acepta el código actual y el de ±30 s (desfase de reloj), no más', () => {
    const ahora = 1234567890 * 1000;
    const paso = Math.floor(1234567890 / 30);
    assert.equal(verificarTotp(SECRETO_RFC, codigoTotp(SECRETO_RFC, paso), ahora), paso);
    assert.equal(verificarTotp(SECRETO_RFC, codigoTotp(SECRETO_RFC, paso - 1), ahora), paso - 1);
    assert.equal(verificarTotp(SECRETO_RFC, codigoTotp(SECRETO_RFC, paso + 1), ahora), paso + 1);
    assert.equal(verificarTotp(SECRETO_RFC, codigoTotp(SECRETO_RFC, paso - 3), ahora), null);
  });

  test('rechaza formatos inválidos sin lanzar error', () => {
    for (const c of ['', '12345', '1234567', 'abcdef', null, undefined, '12 34 56 78']) {
      assert.equal(verificarTotp(SECRETO_RFC, c, Date.now()), null);
    }
    assert.notEqual(verificarTotp(SECRETO_RFC, ` ${codigoTotp(SECRETO_RFC, Math.floor(Date.now() / 30000))} `, Date.now()), null);
  });

  test('genera secretos de 160 bits distintos y un enlace otpauth para el QR', () => {
    const a = generarSecreto(), b = generarSecreto();
    assert.equal(a.length, 20);
    assert.notDeepEqual(a, b);
    const uri = uriOtpauth(a, 'ana@demo.cl');
    assert.match(uri, /^otpauth:\/\/totp\/Estacionados:ana%40demo\.cl\?secret=[A-Z2-7]+&issuer=Estacionados&algorithm=SHA1&digits=6&period=30$/);
  });

  test('normaliza los códigos de respaldo (mayúsculas, sin guiones ni espacios)', () => {
    assert.equal(normalizarCodigoRespaldo(' abcd-ef23 '), 'ABCDEF23');
    assert.equal(normalizarCodigoRespaldo('123'), null);
  });
});

describe('cifrado del secreto (AES-256-GCM)', () => {
  test('cifra y descifra; cada cifrado es distinto (IV aleatorio)', () => {
    const x = cifrar('secreto');
    assert.notEqual(x, cifrar('secreto'));
    assert.equal(descifrar(x), 'secreto');
    assert.equal(x.includes('secreto'), false);
  });

  // Regresión (Semgrep gcm-no-tag-length): sin fijar el largo, GCM acepta etiquetas truncadas (p. ej.
  // de 4 bytes), que un atacante puede adivinar por fuerza bruta para hacer pasar datos alterados.
  test('una etiqueta de autenticación truncada se rechaza', () => {
    const partes = cifrar('secreto').split('.');
    partes[3] = Buffer.from(partes[3], 'base64url').subarray(0, 4).toString('base64url');
    assert.throws(() => descifrar(partes.join('.')));
  });

  test('un texto cifrado alterado se rechaza (integridad)', () => {
    const x = cifrar('secreto');
    const partes = x.split('.');
    const dato = Buffer.from(partes[2], 'base64url');
    dato[0] ^= 1;
    partes[2] = dato.toString('base64url');
    assert.throws(() => descifrar(partes.join('.')));
  });
});
