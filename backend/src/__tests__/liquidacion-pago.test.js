import { test, describe, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import TransbankSDK from 'transbank-sdk';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { env } from '../config/env.js';
import { CONTRATO_VERSION } from '../legal/contratoOperador.js';
import { conciliarPagosLiquidacion } from '../services/payment.service.js';

// No se llama a Transbank: se reemplazan los métodos que usa webpay.service.js (como en payments.test.js).
const Tx = TransbankSDK.WebpayPlus.Transaction.prototype;
const COMMIT_OK = { response_code: 0, status: 'AUTHORIZED', authorization_code: '1213' };
const COMMIT_RECHAZO = { response_code: -1, status: 'FAILED' };

const PREFIJO = `liqpago_${Date.now()}`;
const empresaOriginal = { ...env.empresa };
let n = 0;
const con = token => ({ Authorization: `Bearer ${token}` });

async function crearUsuario(rol, { firmar = rol === 'CLIENTE' } = {}) {
  const email = `${PREFIJO}_${++n}@demo.cl`;
  const hash = await bcrypt.hash('clave12345', 4);
  const u = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Usuario Prueba',$1,$2,$3) RETURNING id`, [email, hash, rol]);
  const id = u.rows[0].id;
  if (firmar) {
    await pool.query(
      `INSERT INTO contratos(usuario_id,version,estado,firmante_nombre,firmante_rut,texto,texto_sha256,firmado_en)
       VALUES($1,$2,'FIRMADO','Dueño','11111111-1','texto',$3,'2026-10-01 10:00-03')`,
      [id, CONTRATO_VERSION, 'a'.repeat(64)]
    );
  }
  if (rol === 'CLIENTE') {
    await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,cupo_maximo,cupos_disponibles)
       VALUES($1,$2,'Calle 1, Curicó',-34.98,-71.24,20,10,10)`, [id, `${PREFIJO} Recinto ${n}`]
    );
  }
  const login = await request(app).post('/api/auth/login').send({ email, password: 'clave12345' });
  return { id, token: login.body.token };
}

async function crearLiquidacion(clienteId, { saldo = 2760, estado = 'PENDIENTE', periodo = '2026-11-01' } = {}) {
  const r = await pool.query(
    `INSERT INTO liquidaciones(cliente_id,periodo,desde,hasta,cobrado_tickets,cantidad_tickets,cobrado_reservas,cantidad_reservas,ingresos,porcentaje,comision,saldo,estado)
     VALUES($1,$2,'2026-11-01 00:00-03','2026-12-01 00:00-03',15000,2,300,3,15300,20,3060,$3,$4) RETURNING id`,
    [clienteId, periodo, saldo, estado]
  );
  return r.rows[0].id;
}

const liquidacion = async id => (await pool.query('SELECT * FROM liquidaciones WHERE id=$1', [id])).rows[0];
const pagosDe = async id => (await pool.query('SELECT * FROM payments WHERE liquidacion_id=$1 ORDER BY created_at', [id])).rows;
const volverDeWebpay = token => request(app).post('/api/payments/webpay/return').type('form').send({ token_ws: token });
const paramsRedirect = res => new URL(res.headers.location).searchParams;

// Inicia el pago con Webpay simulado y devuelve el token que entregaría Transbank.
async function iniciarPago(sesion, liquidacionId, cuerpo = {}) {
  const token = `tok-liq-${crypto.randomUUID()}`;
  let montoEnviado;
  mock.method(Tx, 'create', async (_orden, _sesion, monto) => { montoEnviado = monto; return { token, url: 'https://webpay.test/pagar' }; });
  const res = await request(app).post(`/api/liquidaciones/${liquidacionId}/pagar`).set(con(sesion.token)).send(cuerpo);
  return { res, token, montoEnviado };
}

describe('liquidaciones: vista del dueño y pago con Webpay', () => {
  let dueno, otro, admin, soporte;
  before(async () => {
    Object.assign(env.empresa, { nombre: 'Estacionados SpA', rut: '76.086.428-5', domicilio: 'Calle 1, Curicó', comuna: 'Curicó' });
    dueno = await crearUsuario('CLIENTE');
    otro = await crearUsuario('CLIENTE');
    admin = await crearUsuario('ADMIN');
    soporte = await crearUsuario('SOPORTE');
  });
  afterEach(() => mock.restoreAll());
  after(async () => {
    Object.assign(env.empresa, empresaOriginal);
    const usuarios = `SELECT id FROM usuarios WHERE email LIKE '${PREFIJO}%'`;
    await pool.query(`DELETE FROM payments WHERE liquidacion_id IN (SELECT id FROM liquidaciones WHERE cliente_id IN (${usuarios}))`);
    await pool.query(`DELETE FROM liquidaciones WHERE cliente_id IN (${usuarios})`);
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (${usuarios})`);
    await pool.query(`DELETE FROM contratos WHERE usuario_id IN (${usuarios})`);
    await pool.query(`DELETE FROM estacionamientos WHERE cliente_id IN (${usuarios})`);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE '${PREFIJO}%'`);
    await pool.end();
  });

  test('el dueño ve sus liquidaciones y el mes en curso', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2026-09-01' });
    const res = await request(app).get('/api/liquidaciones').set(con(dueno.token));
    assert.equal(res.status, 200);
    assert.ok(res.body.liquidaciones.some(l => l.id === id));
    assert.ok(res.body.enCurso);
    assert.equal(typeof res.body.enCurso.comision_estimada, 'number');
  });

  test('un dueño no ve ni puede pagar la liquidación de otro', async () => {
    const ajena = await crearLiquidacion(otro.id, { periodo: '2026-09-01' });
    const lista = await request(app).get('/api/liquidaciones').set(con(dueno.token));
    assert.equal(lista.body.liquidaciones.some(l => l.id === ajena), false);
    const { res } = await iniciarPago(dueno, ajena);
    assert.equal(res.status, 404);
  });

  test('pagar crea la transacción por el saldo guardado', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2026-08-01', saldo: 4321 });
    const { res, montoEnviado } = await iniciarPago(dueno, id, { monto: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.body.url, 'https://webpay.test/pagar');
    assert.equal(montoEnviado, 4321);
    const [p] = await pagosDe(id);
    assert.equal(p.tipo, 'LIQUIDACION');
    assert.equal(Number(p.monto), 4321);
    assert.match(p.buy_order, /^L/);
  });

  test('al volver aprobado la liquidación queda PAGADA y redirige con liquidacion=pagada', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2026-07-01' });
    const { token } = await iniciarPago(dueno, id);
    mock.method(Tx, 'commit', async () => COMMIT_OK);
    const res = await volverDeWebpay(token);
    assert.equal(paramsRedirect(res).get('liquidacion'), 'pagada');
    const l = await liquidacion(id);
    assert.equal(l.estado, 'PAGADA');
    assert.ok(l.pagada_en);
  });

  test('volver dos veces con el mismo token no cobra dos veces', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2026-06-01' });
    const { token } = await iniciarPago(dueno, id);
    const commit = mock.method(Tx, 'commit', async () => COMMIT_OK);
    const refund = mock.method(Tx, 'refund', async () => ({ type: 'REVERSED' }));
    await volverDeWebpay(token);
    const segunda = await volverDeWebpay(token);
    assert.equal(paramsRedirect(segunda).get('liquidacion'), 'pagada');
    assert.equal(commit.mock.callCount(), 1);
    assert.equal(refund.mock.callCount(), 0);
  });

  test('si dos pagos de la misma liquidación se aprueban, el segundo se anula en Webpay', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2026-05-01' });
    const a = await iniciarPago(dueno, id);
    const b = await iniciarPago(dueno, id);
    mock.method(Tx, 'commit', async () => COMMIT_OK);
    const refund = mock.method(Tx, 'refund', async () => ({ type: 'REVERSED' }));
    await volverDeWebpay(a.token);
    await volverDeWebpay(b.token);
    assert.equal(refund.mock.callCount(), 1);
    const pagos = await pagosDe(id);
    assert.deepEqual(pagos.map(p => p.estado).sort(), ['APROBADO', 'REEMBOLSADO']);
    assert.equal((await liquidacion(id)).estado, 'PAGADA');
  });

  test('si el servidor falló tras aprobar, volver de Webpay marca la liquidación sin cobrar de nuevo', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2025-05-01' });
    const { token } = await iniciarPago(dueno, id);
    // Estado que deja una caída entre la confirmación en Transbank y la marca de la liquidación.
    await pool.query(`UPDATE payments SET estado='APROBADO' WHERE token=$1`, [token]);
    const commit = mock.method(Tx, 'commit', async () => COMMIT_OK);
    const refund = mock.method(Tx, 'refund', async () => ({ type: 'REVERSED' }));
    const res = await volverDeWebpay(token);
    assert.equal(paramsRedirect(res).get('liquidacion'), 'pagada');
    const l = await liquidacion(id);
    assert.equal(l.estado, 'PAGADA');
    assert.equal(l.pagada_con, (await pagosDe(id))[0].id);
    assert.equal(commit.mock.callCount(), 0);
    assert.equal(refund.mock.callCount(), 0);
  });

  test('el barrido marca pagada una liquidación con pago aprobado que quedó sin marcar', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2025-04-01' });
    const { token } = await iniciarPago(dueno, id);
    await pool.query(`UPDATE payments SET estado='APROBADO' WHERE token=$1`, [token]);
    const refund = mock.method(Tx, 'refund', async () => ({ type: 'REVERSED' }));
    await conciliarPagosLiquidacion();
    assert.equal((await liquidacion(id)).estado, 'PAGADA');
    await conciliarPagosLiquidacion();
    assert.equal(refund.mock.callCount(), 0, 'una segunda pasada no anula el pago que la pagó');
  });

  test('el barrido rescata un pago confirmado en Transbank cuya respuesta se perdió', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2025-03-01' });
    const { token } = await iniciarPago(dueno, id);
    await pool.query(`UPDATE payments SET estado='EXPIRADO', created_at=NOW() - interval '40 minutes' WHERE token=$1`, [token]);
    mock.method(Tx, 'commit', async () => { throw new Error('Invalid status 2 for transaction while authorizing. Commit already done'); });
    mock.method(Tx, 'status', async () => ({ ...COMMIT_OK, amount: 2760 }));
    await conciliarPagosLiquidacion();
    const [p] = await pagosDe(id);
    assert.equal(p.estado, 'APROBADO');
    assert.equal((await liquidacion(id)).estado, 'PAGADA');
  });

  test('el barrido no toca un pago abandonado que Transbank no autorizó', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2025-02-01' });
    const { token } = await iniciarPago(dueno, id);
    await pool.query(`UPDATE payments SET estado='EXPIRADO', created_at=NOW() - interval '40 minutes' WHERE token=$1`, [token]);
    mock.method(Tx, 'commit', async () => { throw new Error('Transaction expired'); });
    mock.method(Tx, 'status', async () => ({ response_code: -1, status: 'FAILED' }));
    await conciliarPagosLiquidacion();
    assert.equal((await pagosDe(id))[0].estado, 'EXPIRADO');
    assert.equal((await liquidacion(id)).estado, 'PENDIENTE');
  });

  test('una liquidación PAGADA o A_FAVOR_DUENO no se puede pagar', async () => {
    for (const [estado, periodo] of [['PAGADA', '2026-04-01'], ['A_FAVOR_DUENO', '2026-03-01']]) {
      const id = await crearLiquidacion(dueno.id, { estado, periodo, saldo: estado === 'PAGADA' ? 100 : -100 });
      const { res } = await iniciarPago(dueno, id);
      assert.equal(res.status, 409, estado);
    }
  });

  test('un rechazo deja la liquidación PENDIENTE', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2026-02-01' });
    const { token } = await iniciarPago(dueno, id);
    mock.method(Tx, 'commit', async () => COMMIT_RECHAZO);
    const res = await volverDeWebpay(token);
    assert.equal(paramsRedirect(res).get('liquidacion'), 'rechazada');
    assert.equal((await liquidacion(id)).estado, 'PENDIENTE');
  });

  test('cancelar en Webpay vuelve con liquidacion=cancelada', async () => {
    const res = await request(app).post('/api/payments/webpay/return').type('form')
      .send({ TBK_TOKEN: 'x', TBK_ORDEN_COMPRA: 'L1234567890', TBK_ID_SESION: 's' });
    assert.equal(paramsRedirect(res).get('liquidacion'), 'cancelada');
  });

  test('el administrador lista y marca una liquidación como pagada', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2026-01-01' });
    const lista = await request(app).get('/api/liquidaciones/admin?periodo=2026-01').set(con(admin.token));
    assert.equal(lista.status, 200);
    const fila = lista.body.find(l => l.id === id);
    assert.ok(fila.cliente_email.startsWith(PREFIJO));
    assert.equal(fila.saldo, 2760);
    const res = await request(app).patch(`/api/liquidaciones/admin/${id}`).set(con(admin.token)).send({ estado: 'PAGADA' });
    assert.equal(res.status, 200);
    const l = await liquidacion(id);
    assert.equal(l.estado, 'PAGADA');
    assert.equal(l.marcada_por, admin.id);
    const audit = await pool.query(`SELECT 1 FROM audit_log WHERE accion='liquidacion.marcar' AND entidad_id=$1`, [id]);
    assert.equal(audit.rowCount, 1);
  });

  test('el administrador marca transferida una liquidación a favor del dueño', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2025-12-01', estado: 'A_FAVOR_DUENO', saldo: -400 });
    const res = await request(app).patch(`/api/liquidaciones/admin/${id}`).set(con(admin.token)).send({ estado: 'TRANSFERIDA' });
    assert.equal(res.status, 200);
    assert.equal((await liquidacion(id)).estado, 'TRANSFERIDA');
  });

  test('no se puede marcar TRANSFERIDA una PENDIENTE ni enviar otros estados', async () => {
    const id = await crearLiquidacion(dueno.id, { periodo: '2025-11-01' });
    const mal = await request(app).patch(`/api/liquidaciones/admin/${id}`).set(con(admin.token)).send({ estado: 'TRANSFERIDA' });
    assert.equal(mal.status, 409);
    const raro = await request(app).patch(`/api/liquidaciones/admin/${id}`).set(con(admin.token)).send({ estado: 'PENDIENTE' });
    assert.equal(raro.status, 400);
    const extra = await request(app).patch(`/api/liquidaciones/admin/${id}`).set(con(admin.token)).send({ estado: 'PAGADA', saldo: 0 });
    assert.equal(extra.status, 400);
  });

  test('soporte y dueños no acceden a la vista del administrador', async () => {
    for (const s of [soporte, dueno]) {
      assert.equal((await request(app).get('/api/liquidaciones/admin').set(con(s.token))).status, 403);
    }
    const id = await crearLiquidacion(dueno.id, { periodo: '2025-10-01' });
    assert.equal((await request(app).patch(`/api/liquidaciones/admin/${id}`).set(con(dueno.token)).send({ estado: 'PAGADA' })).status, 403);
  });

  test('un id que no es UUID se rechaza', async () => {
    const res = await request(app).post('/api/liquidaciones/123/pagar').set(con(dueno.token));
    assert.equal(res.status, 400);
  });
});
