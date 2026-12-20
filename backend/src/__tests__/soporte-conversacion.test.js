// Contactar con soporte: cada solicitud es un ticket de Jira y el dueño ve la conversación en su panel.
// Las respuestas del equipo se leen de los comentarios de Jira; lo que el dueño responde se sube como
// comentario. Nadie ve los tickets de otra cuenta, y las notas internas («[interno]») no se muestran.
import { test, describe, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { CONTRATO_VERSION } from '../legal/contratoOperador.js';
import { clienteJira, PREFIJO_MENSAJE_WEB } from '../services/jira.service.js';
import { transporteCorreo } from '../utils/mailer.js';
import { actualizarEstados, enviarPendientes } from '../services/reporte.service.js';

const PREFIJO = `soporteconv_${Date.now()}`;
const CORRIDA = Date.now() % 1e9;
let n = 0, keys = 0, comentarios = 0;
const con = token => ({ Authorization: `Bearer ${token}` });

async function crearDueno() {
  const email = `${PREFIJO}_${++n}@demo.cl`;
  const hash = await bcrypt.hash('clave12345', 4);
  const id = (await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño Prueba',$1,$2,'CLIENTE') RETURNING id`, [email, hash])).rows[0].id;
  await pool.query(
    `INSERT INTO contratos(usuario_id,version,estado,firmante_nombre,firmante_rut,texto,texto_sha256,firmado_en)
     VALUES($1,$2,'FIRMADO','Dueño','11111111-1','texto',$3,NOW())`, [id, CONTRATO_VERSION, 'a'.repeat(64)]);
  const token = (await request(app).post('/api/auth/login').send({ email, password: 'clave12345' })).body.token;
  return { id, email, token };
}

const SOLICITUD = { categoria: 'CONSULTA', asunto: `${PREFIJO} Duda con la liquidación`, detalle: 'No entiendo el cobro de comisión de este mes.' };
const jiraCrea = () => mock.method(clienteJira, 'crear', async () => ({ key: `SOP-${CORRIDA}${++keys}` }));
const jiraComenta = () => mock.method(clienteJira, 'comentar', async () => ({ id: `${CORRIDA}${++comentarios}` }));
const respuestas = lista => mock.method(clienteJira, 'comentarios', async () => lista);
const ver = (u, id) => request(app).get(`/api/reportes/${id}`).set(con(u.token));
const responder = (u, id, texto) => request(app).post(`/api/reportes/${id}/mensajes`).set(con(u.token)).send({ texto });

async function nuevaSolicitud(u) {
  jiraCrea();
  const r = await request(app).post('/api/reportes').set(con(u.token)).send(SOLICITUD);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

describe('conversación con soporte', () => {
  let correo;
  before(() => { correo = mock.method(transporteCorreo, 'enviar', async () => ({ simulated: true })); });
  afterEach(() => { mock.restoreAll(); correo = mock.method(transporteCorreo, 'enviar', async () => ({ simulated: true })); });
  after(async () => {
    mock.restoreAll();
    await pool.query(`DELETE FROM reportes_soporte WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM contratos WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.end();
  });

  test('el dueño ve su solicitud con las respuestas del equipo, sin notas internas ni duplicados', async () => {
    const u = await crearDueno();
    const s = await nuevaSolicitud(u);
    respuestas([
      { id: 'c1', texto: 'Hola, revisamos tu liquidación.', creado: '2026-12-20T15:00:00.000Z' },
      { id: 'c2', texto: '[interno] confirmar con contabilidad', creado: '2026-12-20T15:01:00.000Z' },
      { id: 'c3', texto: `${PREFIJO_MENSAJE_WEB} (Dueño):\nGracias`, creado: '2026-12-20T15:02:00.000Z' }
    ]);
    const r = await ver(u, s.id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.body.asunto, SOLICITUD.asunto);
    assert.equal(r.body.detalle, SOLICITUD.detalle);
    assert.equal(r.body.jiraKey, s.jiraKey);
    assert.deepEqual(r.body.mensajes.map(m => [m.autor, m.texto]), [['SOPORTE', 'Hola, revisamos tu liquidación.']]);
    // Volver a abrirla no duplica la respuesta.
    const otra = await ver(u, s.id);
    assert.equal(otra.body.mensajes.length, 1);
  });

  test('nadie ve ni responde la solicitud de otra cuenta; un id inválido no rompe', async () => {
    const u = await crearDueno();
    const ajeno = await crearDueno();
    const s = await nuevaSolicitud(u);
    respuestas([]);
    assert.equal((await ver(ajeno, s.id)).status, 404);
    jiraComenta();
    assert.equal((await responder(ajeno, s.id, 'Intento de responder')).status, 404);
    assert.equal((await ver(u, 'no-es-uuid')).status, 404);
    assert.equal((await request(app).get(`/api/reportes/${s.id}`)).status, 401);
  });

  test('responder sube el mensaje a Jira como comentario y queda en la conversación', async () => {
    const u = await crearDueno();
    const s = await nuevaSolicitud(u);
    const comentar = jiraComenta();
    respuestas([]);
    const r = await responder(u, s.id, '  Gracias, ¿cuándo se corrige?  ');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(comentar.mock.callCount(), 1);
    const [key, cuerpo] = comentar.mock.calls[0].arguments;
    assert.equal(key, s.jiraKey);
    assert.match(JSON.stringify(cuerpo), new RegExp(PREFIJO_MENSAJE_WEB));
    const vista = await ver(u, s.id);
    assert.deepEqual(vista.body.mensajes.map(m => [m.autor, m.texto]), [['USUARIO', 'Gracias, ¿cuándo se corrige?']]);
  });

  test('si Jira falla al responder, el mensaje se guarda y el reintento lo sube una sola vez', async () => {
    const u = await crearDueno();
    const s = await nuevaSolicitud(u);
    mock.method(clienteJira, 'comentar', async () => { throw new Error('Jira respondió 503'); });
    const r = await responder(u, s.id, 'Sigo esperando respuesta');
    assert.equal(r.status, 201);
    mock.restoreAll();
    const comentar = jiraComenta();
    await enviarPendientes();
    await enviarPendientes();
    assert.equal(comentar.mock.callCount(), 1);
  });

  test('los mensajes vacíos o demasiado largos se rechazan', async () => {
    const u = await crearDueno();
    const s = await nuevaSolicitud(u);
    assert.equal((await responder(u, s.id, ' ')).status, 400);
    assert.equal((await responder(u, s.id, 'x'.repeat(2001))).status, 400);
  });

  test('si Jira no responde al abrirla, igual se ve lo guardado', async () => {
    const u = await crearDueno();
    const s = await nuevaSolicitud(u);
    mock.method(clienteJira, 'comentarios', async () => { throw new Error('Jira respondió 503'); });
    const r = await ver(u, s.id);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.mensajes, []);
  });

  test('la revisión periódica trae las respuestas nuevas y avisa por correo una sola vez', async () => {
    const u = await crearDueno();
    const s = await nuevaSolicitud(u);
    correo.mock.resetCalls();
    mock.method(clienteJira, 'estado', async () => ({ nombre: 'En curso', categoria: 'indeterminate' }));
    respuestas([{ id: `r-${s.jiraKey}`, texto: 'Ya lo corregimos.', creado: '2026-12-20T16:00:00.000Z' }]);
    await actualizarEstados();
    await actualizarEstados();
    const avisos = correo.mock.calls.filter(c => JSON.stringify(c.arguments).includes(u.email));
    assert.equal(avisos.length, 1);
    assert.match(JSON.stringify(avisos[0].arguments), new RegExp(s.jiraKey));
    const vista = await ver(u, s.id);
    assert.equal(vista.body.estado, 'EN_CURSO');
    assert.deepEqual(vista.body.mensajes.map(m => m.texto), ['Ya lo corregimos.']);
  });
});
