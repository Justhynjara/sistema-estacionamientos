// Inicio de sesión del turno de tráfico (scripts/demo/lib.mjs) con y sin verificación en dos pasos.
// La API es simulada: no toca la base ni la red.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { iniciarSesion, destinoTurno } from '../../scripts/demo/lib.mjs';
import { base32Encode, verificarTotp } from '../utils/totp.js';

const SECRETO = Buffer.from('12345678901234567890');
const cuenta = { email: 'ana@ejemplo.cl', password: 'clave12345', totpSecreto: base32Encode(SECRETO) };
const rechazo = status => Object.assign(new Error(`→ ${status}`), { status });

// API con la verificación activa: como la real, acepta cada código una sola vez.
function apiDosPasos({ reloj, ultimoPaso = 0, estado = 401 }) {
  const api = { verificaciones: 0 };
  api.http = async (metodo, ruta, { body }) => {
    if (ruta === '/auth/login') return { mfaRequerido: true, mfaToken: 'intermedio' };
    assert.equal(ruta, '/auth/mfa/verificar');
    assert.equal(body.mfaToken, 'intermedio');
    api.verificaciones++;
    const paso = verificarTotp(SECRETO, body.codigo, reloj.ms);
    if (paso === null || paso <= ultimoPaso) throw rechazo(estado);
    return { token: 'sesion' };
  };
  return api;
}
function relojFalso(ms) {
  const reloj = { ms, esperas: [] };
  reloj.opciones = { ahora: () => reloj.ms, esperar: async d => { reloj.esperas.push(d); reloj.ms += d; } };
  return reloj;
}

describe('inicio de sesión del turno de tráfico', () => {
  test('sin dos pasos usa el token del login', async () => {
    assert.equal(await iniciarSesion(async () => ({ token: 'directo' }), { email: 'a', password: 'b' }), 'directo');
  });

  test('con dos pasos completa el segundo con el código de la app', async () => {
    const reloj = relojFalso(1_800_000_010_000);
    const api = apiDosPasos({ reloj });
    assert.equal(await iniciarSesion(api.http, cuenta, reloj.opciones), 'sesion');
    assert.equal(api.verificaciones, 1);
    assert.deepEqual(reloj.esperas, []);
  });

  test('si ese código ya se usó, espera al siguiente y entra', async () => {
    const reloj = relojFalso(1_800_000_010_000);
    const api = apiDosPasos({ reloj, ultimoPaso: Math.floor(reloj.ms / 30_000) });
    assert.equal(await iniciarSesion(api.http, cuenta, reloj.opciones), 'sesion');
    assert.equal(api.verificaciones, 2);
    assert.deepEqual(reloj.esperas, [21_000]);
  });

  test('con una clave equivocada prueba solo dos veces, para no bloquear la cuenta', async () => {
    const reloj = relojFalso(1_800_000_010_000);
    const api = apiDosPasos({ reloj, ultimoPaso: Infinity });
    await assert.rejects(iniciarSesion(api.http, cuenta, reloj.opciones), /401/);
    assert.equal(api.verificaciones, 2);
  });

  test('un fallo que no es del código (por ejemplo 429) no se reintenta', async () => {
    const reloj = relojFalso(1_800_000_010_000);
    const api = apiDosPasos({ reloj, ultimoPaso: Infinity, estado: 429 });
    await assert.rejects(iniciarSesion(api.http, cuenta, reloj.opciones), /429/);
    assert.equal(api.verificaciones, 1);
  });

  test('sin la clave, con una inválida o sin token, falla con un error claro que no la muestra', async () => {
    const { http } = apiDosPasos({ reloj: relojFalso(0) });
    await assert.rejects(iniciarSesion(http, { ...cuenta, totpSecreto: undefined }), /falta TRAFICO_TOTP_SECRETO/);
    await assert.rejects(iniciarSesion(http, { ...cuenta, totpSecreto: 'mala-189' }),
      e => /no es una clave válida/.test(e.message) && !e.message.includes('mala-189'));
    await assert.rejects(iniciarSesion(async () => ({}), cuenta), /no entregó un token/);
  });

  test('destinoTurno incluye la clave de dos pasos cuando está configurada', () => {
    const env = { TRAFICO_EMAIL: 'ana@ejemplo.cl', TRAFICO_PASSWORD: 'x', TRAFICO_TOTP_SECRETO: 'ABC' };
    assert.equal(destinoTurno(env).cuentas[0].totpSecreto, 'ABC');
    assert.equal('totpSecreto' in destinoTurno({ ...env, TRAFICO_TOTP_SECRETO: '' }).cuentas[0], false);
  });
});
