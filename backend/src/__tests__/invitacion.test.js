// Alta de usuarios por invitación: el admin ya no inventa (ni conoce) la contraseña de nadie. El
// sistema envía al correo del usuario un enlace de un solo uso para que él defina la suya.
import { test, describe, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { transporteCorreo, datosParaLog, usaSmtpReal } from '../utils/mailer.js';

const PREFIJO = `invitacion_${Date.now()}`;
const adminEmail = `${PREFIJO}_admin@demo.cl`;
let tokenAdmin, tokenNoAdmin;
let n = 0;
const nuevoEmail = () => `${PREFIJO}_${++n}@demo.cl`;

// Captura los correos en vez de enviarlos.
function capturarCorreos() {
  const enviados = [];
  mock.method(transporteCorreo, 'enviar', async msg => { enviados.push(msg); return { messageId: 'test' }; });
  return enviados;
}
const enlaceDe = correo => correo.html.match(/\?reset=([0-9a-f]{64})/)?.[1];

async function crear(datos, token = tokenAdmin) {
  return request(app).post('/api/admin/users').set('Authorization', `Bearer ${token}`).send(datos);
}

describe('alta de usuarios por invitación', () => {
  before(async () => {
    const hash = await bcrypt.hash('clave12345', 4);
    await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Admin Inv',$1,$2,'ADMIN')`, [adminEmail, hash]);
    tokenAdmin = (await request(app).post('/api/auth/login').send({ email: adminEmail, password: 'clave12345' })).body.token;
    const comun = `${PREFIJO}_comun@demo.cl`;
    await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Comun Inv',$1,$2,'USUARIO')`, [comun, hash]);
    tokenNoAdmin = (await request(app).post('/api/auth/login').send({ email: comun, password: 'clave12345' })).body.token;
  });

  afterEach(() => mock.restoreAll());

  after(async () => {
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.end();
  });

  test('crear un usuario envía a su correo un enlace de activación, sin contraseña', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    const res = await crear({ nombre: 'Ana Dueña', email, rol: 'CLIENTE' });

    assert.equal(res.status, 201);
    assert.equal(res.body.invitacion, 'enviada');
    assert.equal(correos.length, 1);
    assert.equal(correos[0].to, email);
    assert.ok(enlaceDe(correos[0]), 'incluye el enlace de activación');
    assert.match(correos[0].html, new RegExp(email.replace(/[.]/g, '\\.')), 'indica el usuario (su correo)');
    assert.doesNotMatch(correos[0].html, /contraseña temporal|clave temporal/i);
  });

  test('antes de activar no se puede entrar; con el enlace define su clave y entra sin cambio pendiente', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    await crear({ nombre: 'Beto', email, rol: 'SOPORTE' });

    const antes = await request(app).post('/api/auth/login').send({ email, password: 'clave12345' });
    assert.equal(antes.status, 401);

    const act = await request(app).post('/api/auth/reset-password').send({ token: enlaceDe(correos[0]), password: 'claveactiva1' });
    assert.equal(act.status, 200);
    const login = await request(app).post('/api/auth/login').send({ email, password: 'claveactiva1' });
    assert.equal(login.status, 200);
    assert.equal(login.body.debeCambiarPassword, false);
  });

  test('el admin puede reenviar la invitación y el enlace anterior deja de servir', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    const creado = await crear({ nombre: 'Carla', email, rol: 'CLIENTE' });
    const primero = enlaceDe(correos[0]);

    const re = await request(app).post(`/api/admin/users/${creado.body.id}/invitacion`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(re.status, 200);
    assert.equal(re.body.invitacion, 'enviada');
    const segundo = enlaceDe(correos[1]);
    assert.notEqual(primero, segundo);

    const viejo = await request(app).post('/api/auth/reset-password').send({ token: primero, password: 'OtraClave123' });
    assert.equal(viejo.status, 400);
    const nuevo = await request(app).post('/api/auth/reset-password').send({ token: segundo, password: 'OtraClave123' });
    assert.equal(nuevo.status, 200);

    const audit = await pool.query(`SELECT 1 FROM audit_log WHERE accion='usuario.invitar' AND entidad_id=$1`, [creado.body.id]);
    assert.equal(audit.rowCount, 1);
  });

  test('no se reenvía la invitación a una cuenta ya activada', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    const creado = await crear({ nombre: 'Dani', email, rol: 'CLIENTE' });
    await request(app).post('/api/auth/reset-password').send({ token: enlaceDe(correos[0]), password: 'ClaveDani123' });

    const re = await request(app).post(`/api/admin/users/${creado.body.id}/invitacion`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(re.status, 409);
  });

  test('si el correo falla, el usuario se crea igual y el admin lo sabe para reenviar', async () => {
    mock.method(transporteCorreo, 'enviar', async () => { throw new Error('SMTP caído en smtp.interno:587'); });
    const res = await crear({ nombre: 'Eva', email: nuevoEmail(), rol: 'CLIENTE' });
    assert.equal(res.status, 201);
    assert.equal(res.body.invitacion, 'fallida');
    assert.equal(JSON.stringify(res.body).includes('smtp.interno'), false);
  });

  test('solo un admin puede reenviar invitaciones', async () => {
    capturarCorreos();
    const creado = await crear({ nombre: 'Fede', email: nuevoEmail(), rol: 'CLIENTE' });
    const re = await request(app).post(`/api/admin/users/${creado.body.id}/invitacion`).set('Authorization', `Bearer ${tokenNoAdmin}`);
    assert.equal(re.status, 403);
  });

  test('el nombre se escapa en el correo (no se puede inyectar HTML)', async () => {
    const correos = capturarCorreos();
    await crear({ nombre: '<img src=x onerror=alert(1)>', email: nuevoEmail(), rol: 'USUARIO' });
    assert.doesNotMatch(correos[0].html, /<img/);
    assert.match(correos[0].html, /&lt;img/);
  });

  // Regresión: si el servidor de correo fallaba, "olvidé mi contraseña" respondía 500 solo para los
  // correos registrados (200 para los demás), lo que permitía averiguar quién tiene cuenta.
  test('si el correo falla, recuperar contraseña responde igual que para un email inexistente', async () => {
    const email = nuevoEmail();
    await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Rec',$1,'x','USUARIO')`, [email]);
    mock.method(transporteCorreo, 'enviar', async () => { throw new Error('SMTP caído'); });
    const existe = await request(app).post('/api/auth/forgot-password').send({ email });
    const noExiste = await request(app).post('/api/auth/forgot-password').send({ email: `${PREFIJO}_nadie@demo.cl` });
    assert.equal(existe.status, 200);
    assert.deepEqual(existe.body, noExiste.body);
  });

  test('el listado indica qué cuentas están pendientes de activar', async () => {
    capturarCorreos();
    const email = nuevoEmail();
    await crear({ nombre: 'Gabi', email, rol: 'CLIENTE' });
    const lista = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(lista.body.find(u => u.email === email).pendiente_activacion, true);
  });
});

describe('correo simulado (sin servidor SMTP)', () => {
  // Regresión: las pruebas corridas con un .env de desarrollo que tenía SMTP real intentaron
  // autenticarse en Gmail. Mientras corre node --test, el envío siempre queda simulado.
  test('durante las pruebas nunca se usa un servidor SMTP real', () => {
    assert.ok(process.env.NODE_TEST_CONTEXT, 'este archivo corre bajo node --test');
    assert.equal(usaSmtpReal(), false);
  });

  test('en producción no se escribe en el log el contenido del correo (trae enlaces de un solo uso)', () => {
    const msg = { to: 'a@b.cl', subject: 'Activa tu cuenta', html: '<a href="https://x/?reset=abc">' };
    assert.equal('html' in datosParaLog(msg, true), false);
    assert.equal(datosParaLog(msg, false).html, msg.html);
  });
});
