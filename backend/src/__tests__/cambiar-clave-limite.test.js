// Cambio voluntario de contraseña: tres intentos con la contraseña actual (o el código) incorrectos
// bloquean el cambio por 15 minutos para esa cuenta. Así, quien encuentra una sesión abierta no
// puede adivinar la contraseña probando sin fin. El límite es por cuenta, no por IP.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';

const PREFIJO = `limclave_${Date.now()}`;
const CLAVE = 'clave12345';
let n = 0;

async function crearUsuario() {
  const email = `${PREFIJO}_${++n}@demo.cl`;
  const hash = await bcrypt.hash(CLAVE, 4);
  await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Lim',$1,$2,'CLIENTE')`, [email, hash]);
  return (await request(app).post('/api/auth/login').send({ email, password: CLAVE })).body.token;
}
const cambiar = (token, body) => request(app).post('/api/auth/change-password').set({ Authorization: `Bearer ${token}` }).send(body);

describe('límite de intentos al cambiar la contraseña', () => {
  after(async () => {
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.end();
  });

  test('tras 3 contraseñas actuales incorrectas, el 4.º intento se bloquea aunque traiga la correcta', async () => {
    const token = await crearUsuario();
    for (let i = 0; i < 3; i++) {
      const r = await cambiar(token, { passwordActual: `mala${i}xyz`, passwordNueva: 'nuevaClave123' });
      assert.equal(r.status, 400);
    }
    const bloqueado = await cambiar(token, { passwordActual: CLAVE, passwordNueva: 'nuevaClave123' });
    assert.equal(bloqueado.status, 429);
    assert.match(bloqueado.body.error, /15 minutos/);
  });

  test('el bloqueo es por cuenta: otra cuenta desde el mismo equipo puede cambiar la suya', async () => {
    const otra = await crearUsuario();
    const r = await cambiar(otra, { passwordActual: CLAVE, passwordNueva: 'nuevaClave123' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  test('los errores de formato (nueva muy corta o igual a la actual) no gastan intentos', async () => {
    const token = await crearUsuario();
    for (let i = 0; i < 3; i++) assert.equal((await cambiar(token, { passwordActual: CLAVE, passwordNueva: 'corta' })).status, 400);
    for (let i = 0; i < 2; i++) assert.equal((await cambiar(token, { passwordActual: CLAVE, passwordNueva: CLAVE })).status, 400);
    const ok = await cambiar(token, { passwordActual: CLAVE, passwordNueva: 'nuevaClave123' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });
});
