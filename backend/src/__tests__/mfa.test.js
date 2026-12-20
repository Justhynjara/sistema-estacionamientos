// Verificación en dos pasos (TOTP, como GitHub): con la contraseña sola ya no basta para entrar a
// una cuenta que la activó.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { base32Decode, codigoTotp } from '../utils/totp.js';

const PREFIJO = `mfa_${Date.now()}`;
const CLAVE = 'clave12345';
let n = 0;

// Código actual, o el de un paso de 30 s distinto (para no reutilizar el mismo en la misma prueba).
const codigo = (secreto, desfase = 0) => codigoTotp(base32Decode(secreto), Math.floor(Date.now() / 30000) + desfase);
const bearer = t => ({ Authorization: `Bearer ${t}` });

async function crearUsuario(rol = 'CLIENTE') {
  const email = `${PREFIJO}_${++n}@demo.cl`;
  const hash = await bcrypt.hash(CLAVE, 4);
  const id = (await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('MFA',$1,$2,$3) RETURNING id`, [email, hash, rol])).rows[0].id;
  const token = (await request(app).post('/api/auth/login').send({ email, password: CLAVE })).body.token;
  return { id, email, token };
}

// Activa la verificación en dos pasos y devuelve el secreto y los códigos de respaldo.
async function activar(u) {
  const conf = await request(app).post('/api/auth/mfa/configurar').set(bearer(u.token));
  const act = await request(app).post('/api/auth/mfa/activar').set(bearer(u.token)).send({ codigo: codigo(conf.body.secreto) });
  assert.equal(act.status, 200, JSON.stringify(act.body));
  return { secreto: conf.body.secreto, respaldo: act.body.codigosRespaldo };
}

describe('verificación en dos pasos (TOTP)', () => {
  after(async () => {
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.end();
  });

  test('configurar entrega el secreto y el enlace del QR; no queda activa hasta confirmar un código', async () => {
    const u = await crearUsuario();
    const conf = await request(app).post('/api/auth/mfa/configurar').set(bearer(u.token));
    assert.equal(conf.status, 200);
    assert.match(conf.body.secreto, /^[A-Z2-7]{32}$/);
    assert.match(conf.body.otpauth, /^otpauth:\/\/totp\/Estacionados:/);

    const mal = await request(app).post('/api/auth/mfa/activar').set(bearer(u.token)).send({ codigo: '000000' });
    assert.equal(mal.status, 400);
    const me = await request(app).get('/api/auth/me').set(bearer(u.token));
    assert.equal(me.body.mfaActivo, false);
    // El secreto se guarda cifrado, nunca en claro.
    const fila = await pool.query('SELECT mfa_secreto_pendiente FROM usuarios WHERE id=$1', [u.id]);
    assert.equal(fila.rows[0].mfa_secreto_pendiente.includes(conf.body.secreto), false);
  });

  test('activar entrega 10 códigos de respaldo y el login pasa a pedir el código', async () => {
    const u = await crearUsuario();
    const { secreto, respaldo } = await activar(u);
    assert.equal(respaldo.length, 10);
    assert.match(respaldo[0], /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    assert.equal(login.status, 200);
    assert.equal(login.body.mfaRequerido, true);
    assert.ok(login.body.mfaToken);
    assert.equal(login.body.token, undefined, 'sin el código no hay sesión');
    assert.equal(login.headers['set-cookie'], undefined);

    const ok = await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: login.body.mfaToken, codigo: codigo(secreto, 1) });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.token);
    assert.match(String(ok.headers['set-cookie']), /token=/);
    const panel = await request(app).get('/api/parking/mine').set(bearer(ok.body.token));
    assert.equal(panel.status, 200);
  });

  test('el token intermedio no sirve como sesión', async () => {
    const u = await crearUsuario();
    await activar(u);
    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    const r = await request(app).get('/api/parking/mine').set(bearer(login.body.mfaToken));
    assert.equal(r.status, 401);
  });

  test('un código incorrecto no entra y un mismo código no se puede usar dos veces', async () => {
    const u = await crearUsuario();
    const { secreto } = await activar(u);
    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    const mal = await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: login.body.mfaToken, codigo: '123456' === codigo(secreto, 1) ? '654321' : '123456' });
    assert.equal(mal.status, 401);

    const c = codigo(secreto, 1);
    const primera = await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: login.body.mfaToken, codigo: c });
    assert.equal(primera.status, 200);
    const login2 = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    const repetida = await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: login2.body.mfaToken, codigo: c });
    assert.equal(repetida.status, 401);
  });

  test('un código de respaldo sirve una sola vez', async () => {
    const u = await crearUsuario();
    const { respaldo } = await activar(u);
    const l1 = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    const r1 = await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: l1.body.mfaToken, codigo: respaldo[0].toLowerCase() });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.codigosRespaldoRestantes, 9);
    const l2 = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    const r2 = await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: l2.body.mfaToken, codigo: respaldo[0] });
    assert.equal(r2.status, 401);
  });

  test('cinco códigos incorrectos bloquean la cuenta como con la contraseña', async () => {
    const u = await crearUsuario();
    const { secreto } = await activar(u);
    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    for (let i = 0; i < 5; i++) {
      await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: login.body.mfaToken, codigo: 'AAAA-AAAA' });
    }
    const bloqueada = await pool.query('SELECT bloqueado_hasta FROM usuarios WHERE id=$1', [u.id]);
    assert.ok(bloqueada.rows[0].bloqueado_hasta);
    const conCodigoBueno = await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: login.body.mfaToken, codigo: codigo(secreto, 1) });
    assert.equal(conCodigoBueno.status, 401);
  });

  test('desactivar exige la contraseña y un código; después el login vuelve a ser solo con contraseña', async () => {
    const u = await crearUsuario();
    const { secreto } = await activar(u);
    const sinClave = await request(app).post('/api/auth/mfa/desactivar').set(bearer(u.token)).send({ password: 'otra', codigo: codigo(secreto, 1) });
    assert.equal(sinClave.status, 400);
    const ok = await request(app).post('/api/auth/mfa/desactivar').set(bearer(u.token)).send({ password: CLAVE, codigo: codigo(secreto, 1) });
    assert.equal(ok.status, 200);
    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    assert.ok(login.body.token);
    assert.equal(login.body.mfaRequerido, undefined);
    const restos = await pool.query('SELECT mfa_secreto, (SELECT count(*) FROM mfa_codigos_respaldo WHERE usuario_id=$1)::int AS n FROM usuarios WHERE id=$1', [u.id]);
    assert.equal(restos.rows[0].mfa_secreto, null);
    assert.equal(restos.rows[0].n, 0);
  });

  test('con la verificación activa, cambiar la contraseña exige también un código de la app', async () => {
    const u = await crearUsuario();
    const { secreto } = await activar(u);
    // Sesión ya abierta (por ejemplo, un teléfono olvidado desbloqueado): saber la clave no basta.
    const cambiar = body => request(app).post('/api/auth/change-password').set(bearer(u.token)).send(body);

    const sinCodigo = await cambiar({ passwordActual: CLAVE, passwordNueva: 'nuevaClave123' });
    assert.equal(sinCodigo.status, 400);
    assert.equal(sinCodigo.body.code, 'MFA_REQUIRED');
    const malCodigo = await cambiar({ passwordActual: CLAVE, passwordNueva: 'nuevaClave123', codigo: '000000' });
    assert.equal(malCodigo.status, 400);
    // La contraseña no cambió con ninguno de los dos intentos.
    const fila = await pool.query('SELECT password_hash FROM usuarios WHERE id=$1', [u.id]);
    assert.ok(await bcrypt.compare(CLAVE, fila.rows[0].password_hash));

    const ok = await cambiar({ passwordActual: CLAVE, passwordNueva: 'nuevaClave123', codigo: codigo(secreto, 1) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const nueva = await pool.query('SELECT password_hash FROM usuarios WHERE id=$1', [u.id]);
    assert.ok(await bcrypt.compare('nuevaClave123', nueva.rows[0].password_hash));
    const audit = await pool.query(`SELECT 1 FROM audit_log WHERE usuario_id=$1 AND accion='usuario.cambiar_password'`, [u.id]);
    assert.equal(audit.rowCount, 1);
  });

  test('sin la verificación activa, cambiar la contraseña pide solo la actual y queda auditado', async () => {
    const u = await crearUsuario();
    const ok = await request(app).post('/api/auth/change-password').set(bearer(u.token)).send({ passwordActual: CLAVE, passwordNueva: 'otraClave456' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const audit = await pool.query(`SELECT 1 FROM audit_log WHERE usuario_id=$1 AND accion='usuario.cambiar_password'`, [u.id]);
    assert.equal(audit.rowCount, 1);
  });

  test('no se puede configurar de nuevo si ya está activa', async () => {
    const u = await crearUsuario();
    await activar(u);
    const r = await request(app).post('/api/auth/mfa/configurar').set(bearer(u.token));
    assert.equal(r.status, 409);
  });

  test('un admin puede restablecerla (teléfono perdido) y queda auditado; no la suya ni sin ser admin', async () => {
    const admin = await crearUsuario('ADMIN');
    const u = await crearUsuario();
    await activar(u);
    const lista = await request(app).get('/api/admin/users').set(bearer(admin.token));
    assert.equal(lista.body.find(x => x.id === u.id).mfa_activo, true);

    const noAdmin = await request(app).post(`/api/admin/users/${u.id}/mfa/restablecer`).set(bearer(u.token));
    assert.equal(noAdmin.status, 403);
    const propia = await request(app).post(`/api/admin/users/${admin.id}/mfa/restablecer`).set(bearer(admin.token));
    assert.equal(propia.status, 400);

    const r = await request(app).post(`/api/admin/users/${u.id}/mfa/restablecer`).set(bearer(admin.token));
    assert.equal(r.status, 200);
    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: CLAVE });
    assert.ok(login.body.token);
    const audit = await pool.query(`SELECT 1 FROM audit_log WHERE accion='usuario.mfa_restablecer' AND entidad_id=$1`, [u.id]);
    assert.equal(audit.rowCount, 1);
  });

  test('verificar con un token intermedio vencido o falso no entra', async () => {
    const r = await request(app).post('/api/auth/mfa/verificar').send({ mfaToken: 'no.es.valido', codigo: '123456' });
    assert.equal(r.status, 401);
  });
});
