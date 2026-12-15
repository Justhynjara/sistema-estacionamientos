import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';

const suffix = Date.now();
const clienteA = { email: `cliente_a_${suffix}@demo.cl`, password: 'clave12345' };
const clienteB = { email: `cliente_b_${suffix}@demo.cl`, password: 'clave12345' };
let tokenA, tokenB, parkingA, parkingB;

describe('tickets: propiedad y flujo', () => {
  before(async () => {
    const hash = await bcrypt.hash('clave12345', 10);
    const uA = await pool.query(
      `INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Cliente A',$1,$2,'CLIENTE') RETURNING id`,
      [clienteA.email, hash]
    );
    const uB = await pool.query(
      `INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Cliente B',$1,$2,'CLIENTE') RETURNING id`,
      [clienteB.email, hash]
    );
    const pA = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Test Parking A','Calle A',-33.45,-70.66,20,500,10,10) RETURNING id`,
      [uA.rows[0].id]
    );
    const pB = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Test Parking B','Calle B',-33.46,-70.67,40,800,10,10) RETURNING id`,
      [uB.rows[0].id]
    );
    parkingA = pA.rows[0].id;
    parkingB = pB.rows[0].id;

    const loginA = await request(app).post('/api/auth/login').send(clienteA);
    const loginB = await request(app).post('/api/auth/login').send(clienteB);
    tokenA = loginA.body.token;
    tokenB = loginB.body.token;
  });

  after(async () => {
    await pool.query('DELETE FROM payments WHERE ticket_id IN (SELECT id FROM tickets WHERE estacionamiento_id=ANY($1)) OR estacionamiento_id=ANY($1)', [[parkingA, parkingB]]);
    await pool.query('DELETE FROM tickets WHERE estacionamiento_id=ANY($1)', [[parkingA, parkingB]]);
    await pool.query('DELETE FROM estacionamientos WHERE id=ANY($1)', [[parkingA, parkingB]]);
    await pool.query('DELETE FROM usuarios WHERE email=ANY($1)', [[clienteA.email, clienteB.email]]);
    await pool.end();
  });

  test('un cliente no puede emitir tickets en el estacionamiento de otro', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingB });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /no te pertenece/i);
  });

  test('un cliente sí puede emitir tickets en su propio estacionamiento', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'AA1111' });
    assert.equal(res.status, 201);
    assert.equal(res.body.estado, 'ACTIVO');
  });

  test('el dueño puede reservar manualmente un cupo en su estacionamiento (ej. reserva telefónica)', async () => {
    const before = await pool.query('SELECT cupos_disponibles FROM estacionamientos WHERE id=$1', [parkingA]);
    const res = await request(app)
      .post('/api/tickets/reserve')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA });
    assert.equal(res.status, 201);
    assert.equal(res.body.estado, 'RESERVADO');
    assert.ok(res.body.codigo_qr);
    const after = await pool.query('SELECT cupos_disponibles FROM estacionamientos WHERE id=$1', [parkingA]);
    assert.equal(after.rows[0].cupos_disponibles, before.rows[0].cupos_disponibles - 1);
  });

  // Regresión IDOR/BOLA: /tickets/reserve no comprobaba de quién era el estacionamiento, así que
  // cualquier dueño podía apartar gratis (sin micropago) los cupos de la competencia.
  test('un dueño no puede reservar cupos en el estacionamiento de otro', async () => {
    const before = await pool.query('SELECT cupos_disponibles FROM estacionamientos WHERE id=$1', [parkingA]);
    const res = await request(app)
      .post('/api/tickets/reserve')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ estacionamiento_id: parkingA, patente: 'IDOR12' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /no te pertenece/i);
    const after = await pool.query('SELECT cupos_disponibles FROM estacionamientos WHERE id=$1', [parkingA]);
    assert.equal(after.rows[0].cupos_disponibles, before.rows[0].cupos_disponibles);
    const creados = await pool.query(`SELECT COUNT(*)::int AS n FROM tickets WHERE patente='IDOR12'`);
    assert.equal(creados.rows[0].n, 0);
  });

  // Regresión (encontrada con la prueba de carga de la demo): closeTicket tenía una conexión tomada
  // en su transacción y pedía otra al pool para calcular el monto. Con 10 cobros simultáneos (el
  // tamaño del pool) todas quedaban esperando una conexión libre que nunca llegaba: la API se colgaba.
  test('muchos cobros simultáneos terminan todos (sin bloquear el pool de conexiones)', async () => {
    const N = 25;
    const p = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       SELECT cliente_id,'Test Concurrencia','Calle C',-33.45,-70.66,20,500,$2,$2 FROM estacionamientos WHERE id=$1 RETURNING id`,
      [parkingA, N]
    );
    const recinto = p.rows[0].id;
    try {
      const codigos = [];
      for (let i = 0; i < N; i++) {
        const t = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
          .send({ estacionamiento_id: recinto, patente: `CC${String(1000 + i)}` });
        codigos.push(t.body.codigo_qr);
      }
      const cobros = Promise.all(codigos.map(c => request(app).post('/api/tickets/close')
        .set('Authorization', `Bearer ${tokenA}`).send({ codigo_qr: c, metodo_pago: 'EFECTIVO' })));
      const limite = new Promise((_, rej) => setTimeout(() => rej(new Error('los cobros quedaron colgados')), 15000));
      const res = await Promise.race([cobros, limite]);
      assert.ok(res.every(r => r.status === 200), res.map(r => r.status).join(','));
      const cupos = await pool.query('SELECT cupos_disponibles FROM estacionamientos WHERE id=$1', [recinto]);
      assert.equal(cupos.rows[0].cupos_disponibles, N);
    } finally {
      await pool.query('DELETE FROM tickets WHERE estacionamiento_id=$1', [recinto]);
      await pool.query('DELETE FROM estacionamientos WHERE id=$1', [recinto]);
    }
  });

  test('el dueño de otro estacionamiento no puede validar una reserva ajena', async () => {
    const reserva = await request(app)
      .post('/api/tickets/reserve')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA });
    const res = await request(app)
      .post('/api/tickets/checkin')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ codigo_qr: reserva.body.codigo_qr });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /no pertenece/i);
  });

  test('el dueño correcto sí puede validar su reserva', async () => {
    const reserva = await request(app)
      .post('/api/tickets/reserve')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA });
    const res = await request(app)
      .post('/api/tickets/checkin')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: reserva.body.codigo_qr });
    assert.equal(res.status, 200);
    assert.equal(res.body.estado, 'ACTIVO');
  });

  test('al validar una reserva, el tiempo se sigue cobrando desde que se reservó', async () => {
    const reserva = await request(app)
      .post('/api/tickets/reserve')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA });
    // La reserva se hizo hace 7 minutos.
    await pool.query(`UPDATE tickets SET fecha_entrada=NOW()-interval '7 minutes' WHERE codigo_qr=$1`, [reserva.body.codigo_qr]);
    const publico = await request(app).get(`/api/tickets/publico/${reserva.body.codigo_qr}`);
    assert.ok(publico.body.minutos >= 7, `la reserva ya muestra el tiempo corrido: ${publico.body.minutos}`);
    const res = await request(app)
      .post('/api/tickets/checkin')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: reserva.body.codigo_qr });
    assert.equal(res.status, 200);
    const minutos = (Date.now() - new Date(res.body.fecha_entrada).getTime()) / 60000;
    assert.ok(minutos >= 6.9, `la entrada sigue siendo la hora de la reserva (${minutos.toFixed(1)} min)`);
    // Se cierra para devolver el cupo y no afectar a las demás pruebas.
    const cierre = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: reserva.body.codigo_qr, metodo_pago: 'EFECTIVO' });
    assert.equal(cierre.status, 200);
  });

  test('cerrar un ticket exige indicar el método de pago', async () => {
    const emitido = await request(app)
      .post('/api/tickets')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'CC3333' });
    const res = await request(app)
      .post('/api/tickets/close')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: emitido.body.codigo_qr });
    assert.equal(res.status, 400);
  });

  test('cerrar un ticket con tarjeta registra el método de pago (sin pasar por Webpay)', async () => {
    const emitido = await request(app)
      .post('/api/tickets')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'DD4444' });
    const res = await request(app)
      .post('/api/tickets/close')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: emitido.body.codigo_qr, metodo_pago: 'DEBITO' });
    assert.equal(res.status, 200);
    assert.equal(res.body.estado, 'CERRADO');
    assert.equal(res.body.metodo_pago, 'DEBITO');
  });

  test('ya no existe el cobro de tickets por Webpay del lado del dueño', async () => {
    const res = await request(app)
      .post('/api/payments/webpay/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: 'lo-que-sea' });
    assert.equal(res.status, 404);
  });

  test('el dashboard solo cuenta tickets del cliente autenticado', async () => {
    const res = await request(app)
      .get('/api/tickets/dashboard')
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(res.status, 200);
    assert.ok(res.body.tickets.every(t => t.estacionamiento_nombre !== 'Test Parking A'));
  });

  test('el dashboard usa "hoy" en hora de Chile, no en UTC del servidor', async () => {
    // Un ticket emitido a las 23:50 hora de Chile: si el "hoy" se calcula en UTC (el servidor en
    // Render/Neon corre en UTC), ese instante ya cae del lado del día siguiente y el ticket
    // desaparecía del dashboard pese a haberse emitido "hoy" para el dueño.
    const emitido = await request(app)
      .post('/api/tickets')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'TZ0001' });
    assert.equal(emitido.status, 201);
    await pool.query(
      `UPDATE tickets SET fecha_entrada =
         ((NOW() AT TIME ZONE 'America/Santiago')::date)::timestamp AT TIME ZONE 'America/Santiago' + INTERVAL '23 hours 50 minutes'
       WHERE codigo_qr=$1`,
      [emitido.body.codigo_qr]
    );

    const res = await request(app)
      .get('/api/tickets/dashboard')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(res.status, 200);
    assert.ok(
      res.body.tickets.some(t => t.codigo_qr === emitido.body.codigo_qr),
      'un ticket de las 23:50 hora de Chile debe contar como "hoy" en el dashboard'
    );

    // Este ticket queda ACTIVO a propósito (para no alterar su fecha_entrada antes de leerla en
    // el dashboard); se libera el cupo a mano para no afectar la capacidad que usan otros tests.
    await pool.query(`UPDATE estacionamientos SET cupos_disponibles = cupos_disponibles + 1 WHERE id=$1`, [parkingA]);
  });

  test('un cobro de hoy aparece en el dashboard de hoy aunque el auto haya entrado ayer', async () => {
    const emitido = await request(app)
      .post('/api/tickets')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'AY0001' });
    assert.equal(emitido.status, 201);
    await pool.query(`UPDATE tickets SET fecha_entrada = NOW() - interval '1 day' WHERE codigo_qr=$1`, [emitido.body.codigo_qr]);

    const antes = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    const cierra = await request(app)
      .post('/api/tickets/close')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: emitido.body.codigo_qr, metodo_pago: 'EFECTIVO' });
    assert.equal(cierra.status, 200);
    const despues = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);

    assert.equal(despues.body.totalCobrado - antes.body.totalCobrado, Number(cierra.body.monto),
      'lo cobrado hoy debe sumarse al total de hoy, sin importar cuándo entró el vehículo');
    assert.equal(despues.body.totalTickets, antes.body.totalTickets,
      'un ticket emitido ayer no cuenta como emitido hoy');
    assert.ok(despues.body.tickets.some(t => t.codigo_qr === emitido.body.codigo_qr),
      'el ticket cobrado hoy debe aparecer en el detalle de hoy');
  });

  test('el total cobrado no incluye tickets aún activos (sin cobrar)', async () => {
    const antes = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    const emitido = await request(app)
      .post('/api/tickets')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'AY0002' });
    const despues = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    assert.equal(despues.body.totalTickets, antes.body.totalTickets + 1);
    assert.equal(despues.body.totalCobrado, antes.body.totalCobrado);
    await pool.query(`UPDATE tickets SET estado='CANCELADO' WHERE codigo_qr=$1`, [emitido.body.codigo_qr]);
    await pool.query(`UPDATE estacionamientos SET cupos_disponibles = cupos_disponibles + 1 WHERE id=$1`, [parkingA]);
  });

  test('una reserva que no llegó no cuenta como vehículo ingresado ni en el flujo por hora', async () => {
    const antes = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    const reserva = await request(app)
      .post('/api/tickets/reserve')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA });
    assert.equal(reserva.status, 201);
    const pendiente = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    await pool.query(`UPDATE tickets SET estado='CANCELADO' WHERE codigo_qr=$1`, [reserva.body.codigo_qr]);
    await pool.query(`UPDATE estacionamientos SET cupos_disponibles = cupos_disponibles + 1 WHERE id=$1`, [parkingA]);
    const cancelada = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);

    const sumaFlujo = d => d.flujoPorHora.reduce((s, h) => s + h.entradas, 0);
    for (const d of [pendiente.body, cancelada.body]) {
      assert.equal(d.totalTickets, antes.body.totalTickets);
      assert.equal(sumaFlujo(d), sumaFlujo(antes.body));
    }
  });

  test('el dashboard desglosa lo cobrado por medio de pago y calcula ticket y permanencia promedio', async () => {
    const antes = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    const cobrados = [];
    for (const [patente, metodo] of [['MP0001', 'EFECTIVO'], ['MP0002', 'DEBITO'], ['MP0003', 'CREDITO']]) {
      const t = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
        .send({ estacionamiento_id: parkingA, patente });
      await pool.query(`UPDATE tickets SET fecha_entrada = NOW() - interval '30 minutes' WHERE codigo_qr=$1`, [t.body.codigo_qr]);
      const c = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
        .send({ codigo_qr: t.body.codigo_qr, metodo_pago: metodo });
      assert.equal(c.status, 200);
      cobrados.push([metodo, Number(c.body.monto)]);
    }
    const despues = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    const d = despues.body;

    for (const [metodo, monto] of cobrados) {
      assert.equal(d.cobradoPorMetodo[metodo] - antes.body.cobradoPorMetodo[metodo], monto, `desglose de ${metodo}`);
    }
    const suma = Object.values(d.cobradoPorMetodo).reduce((s, v) => s + v, 0);
    assert.equal(suma, d.totalCobrado, 'el desglose debe sumar el total cobrado');
    assert.equal(d.cobros, antes.body.cobros + 3);
    assert.equal(d.ticketPromedio, Math.round(d.totalCobrado / d.cobros));
    assert.ok(Number.isInteger(d.permanenciaPromedioMin) && d.permanenciaPromedioMin >= 0);
  });

  test('el dashboard informa aparte los abonos de reserva pagados online', async () => {
    const antes = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    await pool.query(
      `INSERT INTO payments(tipo,estacionamiento_id,patente,buy_order,token,monto,estado)
       VALUES('RESERVA',$1,'AB1234',$2,$3,100,'APROBADO'), ('RESERVA',$1,'AB1235',$4,$5,100,'RECHAZADO')`,
      [parkingA, `RT${suffix}a`.slice(0, 26), `tok-${suffix}-a`, `RT${suffix}b`.slice(0, 26), `tok-${suffix}-b`]
    );
    const despues = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    assert.equal(despues.body.abonosReservas.cantidad, antes.body.abonosReservas.cantidad + 1);
    assert.equal(despues.body.abonosReservas.monto, antes.body.abonosReservas.monto + 100);
    assert.equal(despues.body.totalCobrado, antes.body.totalCobrado, 'el abono online no se suma al cobrado en caja');

    const otro = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenB}`);
    assert.equal(otro.body.abonosReservas.cantidad, 0, 'otro dueño no ve los abonos de este estacionamiento');
  });

  test('el dashboard cuenta los vehículos que están dentro ahora', async () => {
    const antes = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    const t = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'VD0001' });
    const despues = await request(app).get('/api/tickets/dashboard').set('Authorization', `Bearer ${tokenA}`);
    assert.equal(despues.body.vehiculosDentro, antes.body.vehiculosDentro + 1);
    await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: t.body.codigo_qr, metodo_pago: 'EFECTIVO' });
  });

  test('sin token, el dashboard responde 401', async () => {
    const res = await request(app).get('/api/tickets/dashboard');
    assert.equal(res.status, 401);
  });

  test('el micropago de reserva pública exige patente', async () => {
    const res = await request(app)
      .post('/api/payments/webpay/reserve-start')
      .send({ estacionamiento_id: parkingA });
    assert.equal(res.status, 400);
  });

  test('el micropago de reserva pública rechaza una patente con formato inválido', async () => {
    const res = await request(app)
      .post('/api/payments/webpay/reserve-start')
      .send({ estacionamiento_id: parkingA, patente: 'A' });
    assert.equal(res.status, 400);
  });

  test('el micropago de reserva pública rechaza un estacionamiento inexistente', async () => {
    const res = await request(app)
      .post('/api/payments/webpay/reserve-start')
      .send({ estacionamiento_id: '11111111-1111-4111-8111-111111111111', patente: 'ZZ9999' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /no encontrado/i);
  });

  test('el cobro usa precio por minuto con valor base mínimo', async () => {
    const corto = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'MM0001' });
    const cierraCorto = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: corto.body.codigo_qr, metodo_pago: 'EFECTIVO' });
    assert.equal(cierraCorto.status, 200);
    assert.equal(Number(cierraCorto.body.monto), 500);

    const largo = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'MM0002' });
    await pool.query(`UPDATE tickets SET fecha_entrada = NOW() - interval '90 minutes' WHERE codigo_qr=$1`, [largo.body.codigo_qr]);
    const cierraLargo = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: largo.body.codigo_qr, metodo_pago: 'EFECTIVO' });
    assert.equal(cierraLargo.status, 200);
    const monto = Number(cierraLargo.body.monto);
    assert.ok(monto === 1800 || monto === 1820, `esperaba 90 o 91 min a $20/min, obtuve ${monto}`);
  });

  test('quien escanea el QR sin sesión ve el tiempo y el monto a pagar hasta ahora', async () => {
    const emitido = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'PU0001' });
    await pool.query(`UPDATE tickets SET fecha_entrada = NOW() - interval '60 minutes' WHERE codigo_qr=$1`, [emitido.body.codigo_qr]);

    const res = await request(app).get(`/api/tickets/publico/${emitido.body.codigo_qr}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.estado, 'ACTIVO');
    assert.equal(res.body.patente, 'PU0001');
    assert.equal(res.body.estacionamiento_nombre, 'Test Parking A');
    assert.equal(res.body.precio_minuto, 20);
    assert.equal(res.body.tarifa_minima, 500);
    assert.ok(res.body.minutos === 60 || res.body.minutos === 61);
    assert.equal(res.body.monto, res.body.minutos * 20);
    assert.ok(res.body.ahora);
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  test('la vista pública no expone datos internos (ids ni el dueño)', async () => {
    const emitido = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'PU0002' });
    const res = await request(app).get(`/api/tickets/publico/${emitido.body.codigo_qr}`);
    assert.equal(res.status, 200);
    for (const campo of ['id', 'cliente_id', 'estacionamiento_id']) {
      assert.equal(campo in res.body, false, `no debe exponer ${campo}`);
    }
  });

  test('la vista pública de una reserva muestra cuándo vence y el cobro que ya corre', async () => {
    const reserva = await request(app).post('/api/tickets/reserve').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA });
    const res = await request(app).get(`/api/tickets/publico/${reserva.body.codigo_qr}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.estado, 'RESERVADO');
    assert.ok(res.body.reserva_expira);
    // El tiempo corre desde que se pagó la reserva: ya muestra minutos y monto.
    assert.ok(res.body.minutos >= 1);
    assert.ok('monto' in res.body);
  });

  test('la vista pública de un ticket cerrado muestra lo que se pagó', async () => {
    const emitido = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'PU0003' });
    await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: emitido.body.codigo_qr, metodo_pago: 'CREDITO' });
    const res = await request(app).get(`/api/tickets/publico/${emitido.body.codigo_qr}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.estado, 'CERRADO');
    assert.equal(res.body.monto, 500);
  });

  test('la vista pública responde 404 para un código inexistente y 400 para uno absurdo', async () => {
    const inexistente = await request(app).get('/api/tickets/publico/' + 'a'.repeat(36));
    assert.equal(inexistente.status, 404);
    const corto = await request(app).get('/api/tickets/publico/ab');
    assert.equal(corto.status, 400);
  });
  test('el monto cotizado se mantiene al cobrar aunque pasen minutos', async () => {
    const emitido = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'QT0001' });
    await pool.query(`UPDATE tickets SET fecha_entrada = NOW() - interval '60 minutes' WHERE codigo_qr=$1`, [emitido.body.codigo_qr]);

    const quote = await request(app).post('/api/tickets/quote').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: emitido.body.codigo_qr });
    assert.equal(quote.status, 200);
    assert.ok(quote.body.cotizacion && quote.body.cotizacion_expira);
    const cotizado = Number(quote.body.monto);

    // Pasan 5 minutos entre que el dueño le dice el monto al cliente y confirma el cobro.
    await pool.query(`UPDATE tickets SET fecha_entrada = fecha_entrada - interval '5 minutes' WHERE codigo_qr=$1`, [emitido.body.codigo_qr]);
    const cierra = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: emitido.body.codigo_qr, metodo_pago: 'EFECTIVO', cotizacion: quote.body.cotizacion });
    assert.equal(cierra.status, 200);
    assert.equal(Number(cierra.body.monto), cotizado);
  });

  test('sin cotización vigente el cobro se recalcula con la hora actual', async () => {
    const emitido = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`)
      .send({ estacionamiento_id: parkingA, patente: 'QT0002' });
    await pool.query(`UPDATE tickets SET fecha_entrada = NOW() - interval '60 minutes' WHERE codigo_qr=$1`, [emitido.body.codigo_qr]);
    const quote = await request(app).post('/api/tickets/quote').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: emitido.body.codigo_qr });
    await pool.query(`UPDATE tickets SET fecha_entrada = fecha_entrada - interval '5 minutes' WHERE codigo_qr=$1`, [emitido.body.codigo_qr]);

    const cierra = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: emitido.body.codigo_qr, metodo_pago: 'EFECTIVO' });
    assert.equal(cierra.status, 200);
    assert.ok(Number(cierra.body.monto) > Number(quote.body.monto));
  });

  test('una cotización alterada o de otro ticket no se honra', async () => {
    const t1 = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`).send({ estacionamiento_id: parkingA, patente: 'QT0003' });
    const t2 = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenA}`).send({ estacionamiento_id: parkingA, patente: 'QT0004' });
    await pool.query(`UPDATE tickets SET fecha_entrada = NOW() - interval '120 minutes' WHERE codigo_qr=$1`, [t2.body.codigo_qr]);
    const cotizacionBarata = (await request(app).post('/api/tickets/quote').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: t1.body.codigo_qr })).body.cotizacion;

    // La cotización barata del ticket 1 usada en el ticket 2 (2 horas dentro): no debe aplicarse.
    const cruzada = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: t2.body.codigo_qr, metodo_pago: 'EFECTIVO', cotizacion: cotizacionBarata });
    assert.equal(cruzada.status, 200, JSON.stringify(cruzada.body));
    assert.ok(Number(cruzada.body.monto) >= 2400, `cobró ${cruzada.body.monto} con una cotización ajena`);

    const [cuerpo] = cotizacionBarata.split('.');
    const alterada = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenA}`)
      .send({ codigo_qr: t1.body.codigo_qr, metodo_pago: 'EFECTIVO', cotizacion: `${cuerpo}.firmafalsa` });
    assert.equal(alterada.status, 200);
    assert.equal(Number(alterada.body.monto), 500);
  });
});
