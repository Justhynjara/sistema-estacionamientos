// Contrato de los dueños: al aprobar una postulación llega primero el contrato; recién al firmarlo
// llega el enlace de activación. Los dueños que ya operaban deben firmarlo al iniciar sesión, y el
// servidor les bloquea todo lo demás mientras tanto.
import { test, describe, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { env, contratoActivo } from '../config/env.js';
import { transporteCorreo } from '../utils/mailer.js';
import { CONTRATO_VERSION } from '../legal/contratoOperador.js';

const PREFIJO = `contrato_${Date.now()}`;
const EMPRESA = { nombre: 'Estacionados SpA', rut: '76.086.428-5', domicilio: 'Calle Prat 1, Curicó', comuna: 'Curicó' };
const empresaOriginal = { ...env.empresa };
let tokenSoporte, tokenAdmin;
let n = 0;
const nuevoEmail = () => `${PREFIJO}_${++n}@demo.cl`;
const RUT_OK = '11.111.111-1';

function capturarCorreos() {
  const enviados = [];
  mock.method(transporteCorreo, 'enviar', async msg => { enviados.push(msg); return { messageId: 'test' }; });
  return enviados;
}
const tokenDe = (correo, param) => correo.html.match(new RegExp(`\\?${param}=([0-9a-f]{64})`))?.[1];
const login = async (email, password = 'clave12345') => (await request(app).post('/api/auth/login').send({ email, password })).body;
const con = token => ({ Authorization: `Bearer ${token}` });

async function postularYAprobar(email, rut = null) {
  const s = await pool.query(
    `INSERT INTO solicitudes_cliente(nombre_solicitante,email,nombre_establecimiento,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_estimado,rut_solicitante)
     VALUES('Ana Dueña',$1,$2,'Calle Prat 123, Curicó',-34.98,-71.24,25,500,30,$3) RETURNING id`,
    [email, `${PREFIJO} Parking`, rut]
  );
  return request(app).patch(`/api/solicitudes/${s.rows[0].id}/revision`).set(con(tokenSoporte)).send({ estado: 'APROBADA' });
}

async function duenoActivo(email) {
  const hash = await bcrypt.hash('clave12345', 4);
  const r = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño Antiguo',$1,$2,'CLIENTE') RETURNING id`, [email, hash]);
  return r.rows[0].id;
}

describe('contrato de los dueños', () => {
  before(async () => {
    const hash = await bcrypt.hash('clave12345', 4);
    for (const rol of ['SOPORTE', 'ADMIN']) {
      await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES($1,$2,$3,$4)`, [rol, `${PREFIJO}_${rol.toLowerCase()}@demo.cl`, hash, rol]);
    }
    tokenSoporte = (await login(`${PREFIJO}_soporte@demo.cl`)).token;
    tokenAdmin = (await login(`${PREFIJO}_admin@demo.cl`)).token;
    Object.assign(env.empresa, EMPRESA);
  });

  afterEach(() => mock.restoreAll());

  after(async () => {
    Object.assign(env.empresa, empresaOriginal);
    const usuarios = `SELECT id FROM usuarios WHERE email LIKE $1`;
    await pool.query(`DELETE FROM contratos WHERE usuario_id IN (${usuarios})`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM estacionamientos WHERE cliente_id IN (${usuarios})`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM solicitudes_cliente WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (${usuarios}) OR detalle->>'email' LIKE $1`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM password_resets WHERE usuario_id IN (${usuarios})`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.end();
  });

  test('sin los datos de la empresa el contrato está apagado y se envía la invitación como antes', async () => {
    Object.assign(env.empresa, { nombre: '' });
    try {
      assert.equal(contratoActivo(), false);
      const correos = capturarCorreos();
      const email = nuevoEmail();
      const res = await postularYAprobar(email);
      assert.equal(res.body.tipoEnvio, 'invitacion');
      assert.ok(tokenDe(correos[1], 'reset'), 'llega el enlace de activación directo');
    } finally { Object.assign(env.empresa, EMPRESA); }
  });

  test('al aprobar llega el contrato y no el enlace de activación', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    const res = await postularYAprobar(email);
    assert.equal(res.status, 200);
    assert.equal(res.body.tipoEnvio, 'contrato');
    assert.equal(res.body.invitacion, 'enviada');
    assert.equal(correos.length, 2);
    assert.match(correos[0].html, /contrato de uso de la plataforma/i, 'el aviso de aprobación anuncia el contrato');
    assert.ok(tokenDe(correos[1], 'contrato'), 'el segundo correo trae el enlace del contrato');
    assert.equal(tokenDe(correos[1], 'reset'), undefined, 'todavía no hay enlace de activación');
  });

  test('el contrato llega con el RUT que el dueño dio al postular', async () => {
    const correos = capturarCorreos();
    await postularYAprobar(nuevoEmail(), '11111111-1');
    const res = await request(app).post('/api/contratos/publico/ver').send({ token: tokenDe(correos[1], 'contrato') });
    assert.equal(res.status, 200);
    assert.equal(res.body.prellenado.rut, '11111111-1');
  });

  test('el enlace muestra el contrato con el recinto aprobado y los datos de la empresa', async () => {
    const correos = capturarCorreos();
    await postularYAprobar(nuevoEmail());
    const res = await request(app).post('/api/contratos/publico/ver').send({ token: tokenDe(correos[1], 'contrato') });
    assert.equal(res.status, 200);
    assert.equal(res.body.contrato.version, CONTRATO_VERSION);
    assert.equal(res.body.nombre, 'Ana Dueña');
    const texto = JSON.stringify(res.body.contrato);
    assert.match(texto, /Estacionados SpA/);
    assert.match(texto, new RegExp(`${PREFIJO} Parking`));
    assert.match(texto, /único responsable de la guarda y custodia/);
  });

  test('firmar exige nombre, RUT válido y aceptación expresa', async () => {
    const correos = capturarCorreos();
    await postularYAprobar(nuevoEmail());
    const token = tokenDe(correos[1], 'contrato');
    const firmar = body => request(app).post('/api/contratos/publico/firmar').send({ token, nombre: 'Ana Dueña Pérez', rut: RUT_OK, acepto: true, ...body });
    assert.equal((await firmar({ rut: '12.345.678-K' })).status, 400, 'dígito verificador incorrecto');
    assert.equal((await firmar({ acepto: false })).status, 400);
    assert.equal((await firmar({ nombre: 'Ana' })).status, 400);
    assert.equal((await firmar({ razon_social: 'Parking Ltda.' })).status, 400, 'razón social sin RUT de empresa');
  });

  test('al firmar se guarda la prueba y llegan la copia y el enlace de activación', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    await postularYAprobar(email);
    const token = tokenDe(correos[1], 'contrato');

    const res = await request(app).post('/api/contratos/publico/firmar').set('User-Agent', 'Navegador de prueba')
      .send({ token, nombre: 'Ana Dueña Pérez', rut: '11111111-1', razon_social: 'Parking Centro SpA', rut_empresa: '76.086.428-5', acepto: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.copia, 'enviada');
    assert.equal(res.body.invitacion, 'enviada');

    const c = (await pool.query(`SELECT c.* FROM contratos c JOIN usuarios u ON u.id=c.usuario_id WHERE u.email=$1 AND c.estado='FIRMADO'`, [email])).rows[0];
    assert.equal(c.firmante_rut, '11111111-1');
    assert.equal(c.empresa_rut, '76086428-5');
    assert.equal(c.user_agent, 'Navegador de prueba');
    assert.ok(c.ip && !c.ip.includes('/'), `se guarda la IP exacta, no un bloque: ${c.ip}`);
    assert.equal(c.token_hash, null, 'el enlace no se puede volver a usar');
    assert.equal(c.texto_sha256, crypto.createHash('sha256').update(c.texto).digest('hex'), 'la huella corresponde al texto guardado');
    assert.match(c.texto, /Firmado electrónicamente por Ana Dueña Pérez, RUT 11111111-1, en representación de Parking Centro SpA/);

    const copia = correos.find(m => /Copia de tu contrato/.test(m.subject));
    assert.ok(copia && copia.to === email);
    assert.ok(copia.html.includes(c.texto_sha256));
    const activacion = correos.find(m => tokenDe(m, 'reset'));
    assert.ok(activacion && activacion.to === email, 'recién ahora llega el enlace para crear la contraseña');

    const otra = await request(app).post('/api/contratos/publico/firmar').send({ token, nombre: 'Ana Dueña Pérez', rut: RUT_OK, acepto: true });
    assert.equal(otra.status, 404, 'un enlace ya firmado no sirve de nuevo');
  });

  test('un enlace pendiente de alguien que ya firmó avisa que ya está firmado', async () => {
    const correos = capturarCorreos();
    const email = nuevoEmail();
    await postularYAprobar(email);
    const token = tokenDe(correos[1], 'contrato');
    const u = (await pool.query('SELECT id FROM usuarios WHERE email=$1', [email])).rows[0];
    await pool.query(
      `INSERT INTO contratos(usuario_id,version,estado,firmante_nombre,firmante_rut,texto,texto_sha256,firmado_en) VALUES($1,$2,'FIRMADO','X','11111111-1','t',$3,NOW())`,
      [u.id, CONTRATO_VERSION, 'b'.repeat(64)]
    );
    const res = await request(app).post('/api/contratos/publico/firmar').send({ token, nombre: 'Ana Dueña Pérez', rut: RUT_OK, acepto: true });
    assert.equal(res.status, 404);
    assert.match(res.body.error, /Ya firmaste/);
  });

  test('un enlace inventado o vencido no muestra nada', async () => {
    const inventado = await request(app).post('/api/contratos/publico/ver').send({ token: 'a'.repeat(64) });
    assert.equal(inventado.status, 404);

    const correos = capturarCorreos();
    await postularYAprobar(nuevoEmail());
    const token = tokenDe(correos[1], 'contrato');
    await pool.query(`UPDATE contratos SET token_expira=NOW() - interval '1 minute' WHERE token_hash=$1`, [crypto.createHash('sha256').update(token).digest('hex')]);
    assert.equal((await request(app).post('/api/contratos/publico/ver').send({ token })).status, 404);
  });

  test('un dueño que ya operaba queda bloqueado hasta firmar en su sesión', async () => {
    capturarCorreos();
    const email = nuevoEmail();
    await duenoActivo(email);
    const sesion = await login(email);
    assert.equal(sesion.contratoPendiente, true);

    const bloqueado = await request(app).get('/api/parking/mine').set(con(sesion.token));
    assert.equal(bloqueado.status, 403);
    assert.equal(bloqueado.body.code, 'CONTRACT_REQUIRED');
    assert.equal((await request(app).get('/api/auth/me').set(con(sesion.token))).body.contratoPendiente, true);

    const pendiente = await request(app).get('/api/contratos/mio').set(con(sesion.token));
    assert.equal(pendiente.body.pendiente, true);

    const firma = await request(app).post('/api/contratos/mio/firmar').set(con(sesion.token)).send({ nombre: 'Dueño Antiguo Soto', rut: RUT_OK, acepto: true });
    assert.equal(firma.status, 200);
    assert.equal(firma.body.copia, 'enviada');

    assert.equal((await request(app).get('/api/parking/mine').set(con(sesion.token))).status, 200);
    assert.equal((await request(app).get('/api/auth/me').set(con(sesion.token))).body.contratoPendiente, false);
    const doble = await request(app).post('/api/contratos/mio/firmar').set(con(sesion.token)).send({ nombre: 'Dueño Antiguo Soto', rut: RUT_OK, acepto: true });
    assert.equal(doble.status, 409);
  });

  test('una versión nueva del contrato vuelve a pedir la firma', async () => {
    const email = nuevoEmail();
    const id = await duenoActivo(email);
    await pool.query(
      `INSERT INTO contratos(usuario_id,version,estado,firmante_nombre,firmante_rut,texto,texto_sha256,firmado_en) VALUES($1,'0.9','FIRMADO','X','11111111-1','t',$2,NOW())`,
      [id, 'a'.repeat(64)]
    );
    assert.equal((await login(email)).contratoPendiente, true);
  });

  test('el contrato y el bloqueo son solo para dueños', async () => {
    assert.equal((await login(`${PREFIJO}_soporte@demo.cl`)).contratoPendiente, false);
    assert.equal((await request(app).get('/api/contratos/mio').set(con(tokenSoporte))).status, 403);
  });

  test('el admin al crear un dueño envía el contrato; a otros roles, la invitación', async () => {
    const correos = capturarCorreos();
    const crear = (email, rol) => request(app).post('/api/admin/users').set(con(tokenAdmin)).send({ nombre: 'Creado por admin', email, rol });
    const dueno = await crear(nuevoEmail(), 'CLIENTE');
    assert.equal(dueno.body.tipoEnvio, 'contrato');
    assert.ok(tokenDe(correos.at(-1), 'contrato'));
    const soporte = await crear(nuevoEmail(), 'SOPORTE');
    assert.equal(soporte.body.tipoEnvio, 'invitacion');
    assert.ok(tokenDe(correos.at(-1), 'reset'));

    const reenvio = await request(app).post(`/api/admin/users/${dueno.body.id}/invitacion`).set(con(tokenAdmin));
    assert.equal(reenvio.body.tipoEnvio, 'contrato', 'reenviar a un dueño sin firmar vuelve a mandar el contrato');
  });
});
