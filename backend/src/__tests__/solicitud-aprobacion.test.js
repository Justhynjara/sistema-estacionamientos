// Al aprobar una postulación, el sistema crea solo la cuenta del dueño (con el nombre y el correo que
// dio el postulante) y le avisa por correo. El admin ya no crea el usuario: solo registra el
// estacionamiento, con el cupo máximo que él aprueba.
import { test, describe, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { transporteCorreo } from '../utils/mailer.js';

const PREFIJO = `aprobacion_${Date.now()}`;
let tokenSoporte, tokenAdmin;
let n = 0;
const nuevoEmail = () => `${PREFIJO}_${++n}@demo.cl`;

function capturarCorreos() {
  const enviados = [];
  mock.method(transporteCorreo, 'enviar', async msg => { enviados.push(msg); return { messageId: 'test' }; });
  return enviados;
}

async function postular(email, extra = {}) {
  const r = await pool.query(
    `INSERT INTO solicitudes_cliente(nombre_solicitante,email,nombre_establecimiento,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_estimado)
     VALUES($1,$2,$3,'Calle Prat 123, Curicó',$4,$5,25,500,30) RETURNING id`,
    [extra.nombre || 'Ana Dueña', email, `${PREFIJO} Parking`, extra.latitud === undefined ? -34.98 : extra.latitud, extra.longitud === undefined ? -71.24 : extra.longitud]
  );
  return r.rows[0].id;
}
const revisar = (id, body) => request(app).patch(`/api/solicitudes/${id}/revision`).set('Authorization', `Bearer ${tokenSoporte}`).send(body);
const habilitar = (id, body, token = tokenAdmin) => request(app).post(`/api/solicitudes/${id}/estacionamiento`).set('Authorization', `Bearer ${token}`).send(body);
const usuarioPorEmail = async email => (await pool.query('SELECT * FROM usuarios WHERE email=$1', [email])).rows[0];

describe('aprobación de postulaciones', () => {
  before(async () => {
    const hash = await bcrypt.hash('clave12345', 4);
    for (const [rol, sufijo] of [['SOPORTE', 'soporte'], ['ADMIN', 'admin']]) {
      await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES($1,$2,$3,$4)`, [rol, `${PREFIJO}_${sufijo}@demo.cl`, hash, rol]);
    }
    tokenSoporte = (await request(app).post('/api/auth/login').send({ email: `${PREFIJO}_soporte@demo.cl`, password: 'clave12345' })).body.token;
    tokenAdmin = (await request(app).post('/api/auth/login').send({ email: `${PREFIJO}_admin@demo.cl`, password: 'clave12345' })).body.token;
  });

  afterEach(() => mock.restoreAll());

  after(async () => {
    const usuarios = `SELECT id FROM usuarios WHERE email LIKE $1`;
    await pool.query(`DELETE FROM estacionamientos WHERE cliente_id IN (${usuarios})`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM solicitudes_cliente WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (${usuarios}) OR detalle->>'email' LIKE $1`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM password_resets WHERE usuario_id IN (${usuarios})`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.end();
  });

  test('aprobar crea la cuenta del dueño y le envía el aviso y el enlace de activación', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    const id = await postular(email, { nombre: 'Ana Dueña' });

    const res = await revisar(id, { estado: 'APROBADA' });

    assert.equal(res.status, 200);
    assert.equal(res.body.cuenta, 'creada');
    assert.equal(res.body.notificacion, 'enviada');
    assert.equal(res.body.invitacion, 'enviada');
    const u = await usuarioPorEmail(email);
    assert.equal(u.nombre, 'Ana Dueña');
    assert.equal(u.rol, 'CLIENTE');
    assert.equal(u.debe_cambiar_password, true, 'queda pendiente de activar: nadie conoce su clave');
    assert.equal(correos.length, 2);
    assert.ok(correos.every(c => c.to === email));
    assert.match(correos[0].subject, /aprobada/i);
    assert.match(correos[1].html, /\?reset=[0-9a-f]{64}/, 'el segundo correo trae el enlace de activación');
  });

  test('rechazar no crea ninguna cuenta y avisa el motivo', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    const id = await postular(email);

    const res = await revisar(id, { estado: 'RECHAZADA', comentario: 'Faltan fotos del acceso' });

    assert.equal(res.status, 200);
    assert.equal(res.body.cuenta, null);
    assert.equal(await usuarioPorEmail(email), undefined);
    assert.equal(correos.length, 1);
    assert.match(correos[0].html, /Faltan fotos del acceso/);
  });

  test('si el correo ya es de un conductor o del personal, no se le cambia el rol', async () => {
    capturarCorreos();
    const email = nuevoEmail();
    await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Conductor',$1,'x','USUARIO')`, [email]);
    const id = await postular(email);

    const res = await revisar(id, { estado: 'APROBADA' });

    assert.equal(res.status, 200);
    assert.equal(res.body.cuenta, 'conflicto');
    assert.equal((await usuarioPorEmail(email)).rol, 'USUARIO');
  });

  test('si ya es dueño con cuenta activada, se reutiliza sin enviar otra activación', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño antiguo',$1,'x','CLIENTE')`, [email]);
    const id = await postular(email);

    const res = await revisar(id, { estado: 'APROBADA' });

    assert.equal(res.body.cuenta, 'existente');
    assert.equal(res.body.invitacion, null);
    assert.equal(correos.length, 1, 'solo el aviso de aprobación');
  });

  test('soporte puede aprobar sin crear cuenta', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    const id = await postular(email);

    const res = await revisar(id, { estado: 'APROBADA', cuenta: false });

    assert.equal(res.status, 200);
    assert.equal(res.body.cuenta, null);
    assert.equal(await usuarioPorEmail(email), undefined);
    assert.equal(correos.length, 1, 'solo el aviso de aprobación');
  });

  test('soporte puede designar otro nombre y correo para la cuenta', async () => {
    const correos = capturarCorreos();
    const postulante = nuevoEmail();
    const designado = nuevoEmail();
    const id = await postular(postulante);

    const res = await revisar(id, { estado: 'APROBADA', cuenta: { nombre: 'Encargada Real', email: designado.toUpperCase() } });

    assert.equal(res.body.cuenta, 'creada');
    assert.equal(await usuarioPorEmail(postulante), undefined);
    const u = await usuarioPorEmail(designado);
    assert.equal(u.nombre, 'Encargada Real');
    assert.equal(correos[0].to, postulante, 'el resultado se le avisa a quien postuló');
    assert.equal(correos[1].to, designado, 'la activación va a la cuenta designada');
    const s = (await pool.query('SELECT cliente_id FROM solicitudes_cliente WHERE id=$1', [id])).rows[0];
    assert.equal(s.cliente_id, u.id);
  });

  test('soporte puede asignar la solicitud a un dueño que ya tiene cuenta', async () => {
    capturarCorreos();
    const existente = nuevoEmail();
    await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño con 2 locales',$1,'x','CLIENTE')`, [existente]);
    const id = await postular(nuevoEmail());

    const res = await revisar(id, { estado: 'APROBADA', cuenta: { nombre: 'Se ignora', email: existente } });
    assert.equal(res.body.cuenta, 'existente');
    assert.equal((await usuarioPorEmail(existente)).nombre, 'Dueño con 2 locales', 'no se cambian los datos de una cuenta existente');

    const est = await habilitar(id, { cupo_maximo: 12 });
    assert.equal(est.status, 201);
    assert.equal(est.body.cliente_id, (await usuarioPorEmail(existente)).id);
  });

  test('el admin habilita el estacionamiento con el cupo que aprueba, y la solicitud queda procesada', async () => {
    capturarCorreos();
    const email = nuevoEmail();
    const id = await postular(email);
    await revisar(id, { estado: 'APROBADA' });

    const res = await habilitar(id, { cupo_maximo: 25 });

    assert.equal(res.status, 201);
    const dueño = await usuarioPorEmail(email);
    assert.equal(res.body.cliente_id, dueño.id);
    assert.equal(res.body.cupo_maximo, 25);
    assert.equal(res.body.cupos_disponibles, 25);
    assert.equal(res.body.direccion, 'Calle Prat 123, Curicó');
    const s = (await pool.query('SELECT estado FROM solicitudes_cliente WHERE id=$1', [id])).rows[0];
    assert.equal(s.estado, 'PROCESADA');

    const otraVez = await habilitar(id, { cupo_maximo: 25 });
    assert.equal(otraVez.status, 400, 'no se puede crear dos veces el mismo estacionamiento');
  });

  test('sin ubicación en la postulación, el admin debe indicarla', async () => {
    capturarCorreos();
    const id = await postular(nuevoEmail(), { latitud: null, longitud: null });
    await revisar(id, { estado: 'APROBADA' });

    const sin = await habilitar(id, { cupo_maximo: 10 });
    assert.equal(sin.status, 400);
    assert.match(sin.body.error, /ubicación/i);

    const con = await habilitar(id, { cupo_maximo: 10, latitud: -34.98, longitud: -71.24 });
    assert.equal(con.status, 201);
  });

  test('solo el admin puede habilitar, y nunca sin aprobación de soporte', async () => {
    capturarCorreos();
    const id = await postular(nuevoEmail());
    assert.equal((await habilitar(id, { cupo_maximo: 10 })).status, 400, 'sigue pendiente de soporte');

    await revisar(id, { estado: 'APROBADA' });
    assert.equal((await habilitar(id, { cupo_maximo: 10 }, tokenSoporte)).status, 403);
    assert.equal((await habilitar(id, { cupo_maximo: 0 })).status, 400);
  });

  test('el listado del admin indica la cuenta del dueño', async () => {
    capturarCorreos();
    const email = nuevoEmail();
    const id = await postular(email);
    await revisar(id, { estado: 'APROBADA' });

    const res = await request(app).get('/api/solicitudes').query({ estado: 'APROBADA' }).set('Authorization', `Bearer ${tokenAdmin}`);
    const fila = res.body.find(s => s.id === id);
    assert.equal(fila.cliente_id, (await usuarioPorEmail(email)).id);
    assert.equal(fila.cliente_email, email);
    assert.equal(fila.cuenta_activada, false);
  });
});
