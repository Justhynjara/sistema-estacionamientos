import { test, describe, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { CONTRATO_VERSION } from '../legal/contratoOperador.js';
import { clienteJira } from '../services/jira.service.js';
import { transporteCorreo } from '../utils/mailer.js';
import { enviarReporte, enviarPendientes, actualizarEstados } from '../services/reporte.service.js';

const PREFIJO = `reportes_${Date.now()}`;
let n = 0;
let keys = 0;
// Claves de Jira simuladas únicas por corrida: jira_key es UNIQUE y la base puede tener datos de otras corridas.
const CORRIDA = Date.now() % 1e9;
const con = token => ({ Authorization: `Bearer ${token}` });

async function crearUsuario(rol) {
  const email = `${PREFIJO}_${++n}@demo.cl`;
  const hash = await bcrypt.hash('clave12345', 4);
  const u = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Usuario Prueba',$1,$2,$3) RETURNING id`, [email, hash, rol]);
  const id = u.rows[0].id;
  let estacionamientoId = null;
  if (rol === 'CLIENTE') {
    await pool.query(
      `INSERT INTO contratos(usuario_id,version,estado,firmante_nombre,firmante_rut,texto,texto_sha256,firmado_en)
       VALUES($1,$2,'FIRMADO','Dueño','11111111-1','texto',$3,NOW())`, [id, CONTRATO_VERSION, 'a'.repeat(64)]);
    const e = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,cupo_maximo,cupos_disponibles)
       VALUES($1,$2,'Calle 1, Curicó',-34.98,-71.24,20,10,10) RETURNING id`, [id, `${PREFIJO} Recinto ${n}`]);
    estacionamientoId = e.rows[0].id;
  }
  const login = await request(app).post('/api/auth/login').send({ email, password: 'clave12345' });
  return { id, email, estacionamientoId, token: login.body.token };
}

const reporte = async id => (await pool.query('SELECT * FROM reportes_soporte WHERE id=$1', [id])).rows[0];
const BASE = { categoria: 'PAGO', asunto: 'No me cobró bien', detalle: 'Pagué y el ticket sigue activo.' };
const enviar = (u, cuerpo = BASE) => request(app).post('/api/reportes').set(con(u.token)).send(cuerpo);

function jiraOk() {
  return mock.method(clienteJira, 'crear', async () => ({ key: `SOP-${CORRIDA}${++keys}` }));
}
function jiraFalla() {
  return mock.method(clienteJira, 'crear', async () => { throw new Error('Jira respondió 503'); });
}

describe('reportes de problemas', () => {
  let correo;

  before(() => { correo = mock.method(transporteCorreo, 'enviar', async () => ({ simulated: true })); });
  afterEach(() => { mock.restoreAll(); correo = mock.method(transporteCorreo, 'enviar', async () => ({ simulated: true })); });
  after(async () => {
    mock.restoreAll();
    await pool.query(`DELETE FROM reportes_soporte WHERE asunto LIKE $1 OR usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $2)`, [`${PREFIJO}%`, `${PREFIJO}%`]);
    await pool.query(`DELETE FROM reportes_soporte WHERE usuario_id IS NULL AND detalle LIKE $1`, [`%${PREFIJO}%`]);
    await pool.query(`DELETE FROM reportes_soporte WHERE contacto_email LIKE $1`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM estacionamientos WHERE nombre LIKE $1`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM contratos WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE $1`, [`${PREFIJO}%`]);
  });

  test('conductor reporta: se crea el ticket en Jira y llega un correo con el número', async () => {
    const u = await crearUsuario('USUARIO');
    const crear = jiraOk();
    const res = await enviar(u, { ...BASE, referencia: 'ABC123' });
    assert.equal(res.status, 201);
    assert.match(res.body.jiraKey, /^SOP-\d+$/);
    const r = await reporte(res.body.id);
    assert.equal(r.envio, 'ENVIADO');
    assert.equal(r.jira_key, res.body.jiraKey);
    assert.equal(r.rol, 'USUARIO');
    assert.equal(crear.mock.callCount(), 1);
    const enviado = crear.mock.calls[0].arguments[0];
    assert.match(enviado.fields.summary, /^\[Conductor\] Pago — /);
    assert.equal(correo.mock.callCount(), 1);
    const msg = correo.mock.calls[0].arguments[0];
    assert.equal(msg.to, u.email);
    assert.ok(msg.subject.includes(res.body.jiraKey));
  });

  test('si Jira falla, el reporte queda pendiente sin error para el usuario y el reintento lo envía', async () => {
    const u = await crearUsuario('USUARIO');
    jiraFalla();
    const res = await enviar(u);
    assert.equal(res.status, 201);
    assert.equal(res.body.jiraKey, null);
    let r = await reporte(res.body.id);
    assert.equal(r.envio, 'PENDIENTE');
    assert.equal(r.intentos, 1);
    assert.match(r.ultimo_error, /503/);
    assert.equal(correo.mock.callCount(), 0);

    mock.restoreAll();
    correo = mock.method(transporteCorreo, 'enviar', async () => ({ simulated: true }));
    jiraOk();
    await pool.query(`UPDATE reportes_soporte SET updated_at=NOW()-INTERVAL '1 hour' WHERE id=$1`, [res.body.id]);
    await enviarPendientes();
    r = await reporte(res.body.id);
    assert.equal(r.envio, 'ENVIADO');
    assert.ok(r.jira_key);
    assert.equal(correo.mock.calls.filter(c => c.arguments[0].to === u.email).length, 1);
  });

  test('el reintento espera según los intentos fallidos', async () => {
    const u = await crearUsuario('USUARIO');
    jiraFalla();
    const res = await enviar(u);
    mock.restoreAll();
    const crear = jiraOk();
    await enviarPendientes();
    assert.equal((await reporte(res.body.id)).envio, 'PENDIENTE');
    assert.equal(crear.mock.calls.filter(c => c.arguments[0].fields.description.content.some(p => p.content?.[0]?.text?.includes(res.body.id))).length, 0);
  });

  test('dos envíos simultáneos del mismo reporte crean un solo ticket', async () => {
    const u = await crearUsuario('USUARIO');
    jiraFalla();
    const res = await enviar(u);
    mock.restoreAll();
    const crear = mock.method(clienteJira, 'crear', async () => { await new Promise(r => setTimeout(r, 150)); return { key: `SOP-${CORRIDA}${++keys}` }; });
    const resultados = await Promise.all([enviarReporte(res.body.id), enviarReporte(res.body.id)]);
    assert.equal(crear.mock.callCount(), 1);
    assert.deepEqual(resultados.sort(), [false, true]);
  });

  test('dueño puede indicar su estacionamiento, pero no uno ajeno', async () => {
    const d1 = await crearUsuario('CLIENTE');
    const d2 = await crearUsuario('CLIENTE');
    const crear = jiraOk();
    const ok = await enviar(d1, { ...BASE, categoria: 'ESTACIONAMIENTO', estacionamientoId: d1.estacionamientoId });
    assert.equal(ok.status, 201);
    assert.equal((await reporte(ok.body.id)).estacionamiento_id, d1.estacionamientoId);
    assert.match(crear.mock.calls[0].arguments[0].fields.summary, /^\[Dueño\]/);

    const ajeno = await enviar(d1, { ...BASE, estacionamientoId: d2.estacionamientoId });
    assert.equal(ajeno.status, 400);
    const inexistente = await enviar(d1, { ...BASE, estacionamientoId: '00000000-0000-0000-0000-000000000000' });
    assert.equal(inexistente.status, 400);
  });

  test('conductor no puede indicar un estacionamiento', async () => {
    const u = await crearUsuario('USUARIO');
    const d = await crearUsuario('CLIENTE');
    jiraOk();
    const res = await enviar(u, { ...BASE, estacionamientoId: d.estacionamientoId });
    assert.equal(res.status, 400);
  });

  test('solo conductores y dueños; con sesión; datos válidos', async () => {
    jiraOk();
    for (const rol of ['ADMIN', 'SOPORTE']) {
      const u = await crearUsuario(rol);
      assert.equal((await enviar(u)).status, 403, rol);
      assert.equal((await request(app).get('/api/reportes/mios').set(con(u.token))).status, 403, rol);
    }
    assert.equal((await request(app).post('/api/reportes').send(BASE)).status, 401);
    const u = await crearUsuario('USUARIO');
    assert.equal((await enviar(u, { ...BASE, extra: 1 })).status, 400);
    assert.equal((await enviar(u, { ...BASE, asunto: 'abcd' })).status, 400);
    assert.equal((await enviar(u, { ...BASE, detalle: 'x'.repeat(2001) })).status, 400);
    assert.equal((await enviar(u, { ...BASE, categoria: 'OTRA' })).status, 400);
  });

  test('máximo 5 reportes por usuario por hora', async () => {
    const u = await crearUsuario('USUARIO');
    jiraOk();
    for (let i = 0; i < 5; i++) assert.equal((await enviar(u)).status, 201);
    const sexto = await enviar(u);
    assert.equal(sexto.status, 429);
    assert.ok(sexto.body.error);
  });

  test('si el usuario se borra, el reporte se conserva y el reintento no falla', async () => {
    const u = await crearUsuario('USUARIO');
    jiraFalla();
    const res = await enviar(u, { ...BASE, detalle: `Detalle ${PREFIJO} borrado` });
    await pool.query('DELETE FROM audit_log WHERE usuario_id=$1', [u.id]);
    await pool.query('DELETE FROM usuarios WHERE id=$1', [u.id]);
    mock.restoreAll();
    correo = mock.method(transporteCorreo, 'enviar', async () => ({ simulated: true }));
    const crear = jiraOk();
    await pool.query(`UPDATE reportes_soporte SET updated_at=NOW()-INTERVAL '1 hour' WHERE id=$1`, [res.body.id]);
    await enviarPendientes();
    const r = await reporte(res.body.id);
    assert.equal(r.usuario_id, null);
    assert.equal(r.envio, 'ENVIADO');
    const textos = crear.mock.calls.at(-1).arguments[0].fields.description.content.map(p => p.content[0].text);
    assert.ok(textos.includes('Reportado por: Usuario eliminado'));
    assert.equal(correo.mock.callCount(), 0);
  });

  describe('formulario público (conductores sin cuenta)', () => {
    let ip = 0;
    // Cada prueba usa su propia IP para no compartir el contador del límite por IP.
    const publico = (cuerpo, laIp = `203.0.113.${++ip}`) =>
      request(app).post('/api/reportes/publico').set('CF-Connecting-IP', laIp).send(cuerpo);
    const PUB = () => ({ ...BASE, nombre: 'Pedro Soto', email: `${PREFIJO}_pub${++n}@demo.cl`, asunto: `${PREFIJO} público` });

    test('crea el reporte sin sesión, lo envía a Jira con el contacto y confirma por correo', async () => {
      const crear = jiraOk();
      const datos = { ...PUB(), referencia: 'XYZ9' };
      const res = await publico(datos);
      assert.equal(res.status, 201);
      assert.match(res.body.jiraKey, /^SOP-\d+$/);
      assert.equal(res.body.id, undefined);
      const r = (await pool.query('SELECT * FROM reportes_soporte WHERE contacto_email=$1', [datos.email])).rows[0];
      assert.equal(r.usuario_id, null);
      assert.equal(r.rol, 'USUARIO');
      assert.equal(r.contacto_nombre, 'Pedro Soto');
      assert.equal(r.envio, 'ENVIADO');
      const textos = crear.mock.calls[0].arguments[0].fields.description.content.map(p => p.content[0].text);
      assert.ok(textos.includes('Reportado por: Pedro Soto'));
      assert.ok(textos.includes(`Correo: ${datos.email}`));
      assert.ok(textos.some(t => t.includes('sin cuenta')));
      assert.equal(correo.mock.callCount(), 1);
      assert.equal(correo.mock.calls[0].arguments[0].to, datos.email);
      // Sin cuenta nadie verificó el correo: el mensaje no repite nada escrito en el formulario,
      // para que no sirva para mandar texto propio a un tercero desde nuestro dominio.
      const mail = correo.mock.calls[0].arguments[0];
      assert.doesNotMatch(mail.html, /Pedro Soto/);
      assert.doesNotMatch(mail.subject, /Pedro/);
      assert.doesNotMatch(mail.html, /Mis reportes/);
    });

    test('campo trampa lleno: responde igual pero no guarda nada', async () => {
      const crear = jiraOk();
      const datos = { ...PUB(), sitio: 'http://spam.example' };
      const res = await publico(datos);
      assert.equal(res.status, 201);
      assert.equal((await pool.query('SELECT 1 FROM reportes_soporte WHERE contacto_email=$1', [datos.email])).rowCount, 0);
      assert.equal(crear.mock.callCount(), 0);
    });

    test('valida nombre, correo y campos extra; no acepta estacionamiento', async () => {
      jiraOk();
      assert.equal((await publico({ ...PUB(), email: 'no-es-correo' })).status, 400);
      assert.equal((await publico({ ...PUB(), nombre: 'A' })).status, 400);
      assert.equal((await publico({ ...PUB(), extra: 1 })).status, 400);
      assert.equal((await publico({ ...PUB(), estacionamientoId: '00000000-0000-0000-0000-000000000000' })).status, 400);
    });

    test('máximo 3 reportes públicos por IP por hora', async () => {
      jiraOk();
      for (let i = 0; i < 3; i++) assert.equal((await publico(PUB(), '198.51.100.7')).status, 201);
      const cuarto = await publico(PUB(), '198.51.100.7');
      assert.equal(cuarto.status, 429);
      assert.ok(cuarto.body.error);
    });
  });

  test('Mis reportes: solo los propios, sin datos internos, con estado legible', async () => {
    const u = await crearUsuario('USUARIO');
    const otro = await crearUsuario('USUARIO');
    jiraFalla();
    const pendiente = await enviar(u, { ...BASE, asunto: 'Pendiente de Jira' });
    mock.restoreAll();
    jiraOk();
    const enviado = await enviar(u, { ...BASE, asunto: 'Ya en Jira' });
    await enviar(otro, { ...BASE, asunto: 'Del otro usuario' });

    mock.method(clienteJira, 'estado', async () => ({ nombre: 'En curso', categoria: 'indeterminate' }));
    await actualizarEstados();

    const res = await request(app).get('/api/reportes/mios').set(con(u.token));
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body.length, 2);
    const porId = Object.fromEntries(res.body.map(r => [r.id, r]));
    assert.equal(porId[pendiente.body.id].estado, 'RECIBIDO');
    assert.equal(porId[pendiente.body.id].jiraKey, null);
    assert.equal(porId[enviado.body.id].estado, 'EN_CURSO');
    assert.equal(porId[enviado.body.id].jiraKey, enviado.body.jiraKey);
    for (const r of res.body) {
      assert.equal(r.ultimo_error, undefined);
      assert.equal(r.ultimoError, undefined);
      assert.equal(r.intentos, undefined);
    }
  });
});
