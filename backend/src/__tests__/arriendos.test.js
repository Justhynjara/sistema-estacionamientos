// Arriendos mensuales: el auto con arriendo vigente entra y sale sin cobro y sin ocupar otro cupo;
// el arriendo reserva su cupo todo el mes y sus pagos suman a la liquidación del dueño.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { env } from '../config/env.js';
import { calcularLiquidacion, periodoActual } from '../services/liquidacion.service.js';

const suffix = Date.now();
const ids = {}, tokens = {};
let recinto, recintoAjeno, recintoChico;
const auth = rol => ({ Authorization: `Bearer ${tokens[rol]}` });
const hoy = async () => (await pool.query(`SELECT to_char((NOW() AT TIME ZONE 'America/Santiago')::date,'YYYY-MM-DD') AS d`)).rows[0].d;
const sumarDias = async (d, n) => (await pool.query(`SELECT to_char($1::date + $2::int,'YYYY-MM-DD') AS d`, [d, n])).rows[0].d;
const finDeMes = async d => (await pool.query(`SELECT to_char($1::date + interval '1 month' - interval '1 day','YYYY-MM-DD') AS d`, [d])).rows[0].d;
const cupos = async id => (await pool.query('SELECT cupos_disponibles FROM estacionamientos WHERE id=$1', [id])).rows[0].cupos_disponibles;
const crearArriendo = (body, rol = 'dueno') => request(app).post('/api/arriendos').set(auth(rol)).send(body);

describe('arriendos mensuales', () => {
  before(async () => {
    const hash = await bcrypt.hash('clave12345', 4);
    for (const clave of ['dueno', 'otro']) {
      const email = `arriendo_${clave}_${suffix}@demo.cl`;
      ids[clave] = (await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES($1,$2,$3,'CLIENTE') RETURNING id`, [`Arriendo ${clave}`, email, hash])).rows[0].id;
      tokens[clave] = jwt.sign({ id: ids[clave], email, rol: 'CLIENTE' }, env.jwtSecret, { expiresIn: '1h' });
    }
    const crear = async (cliente, cupo, nombre) => (await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,$2,'Calle Test 1',-33.4,-70.6,20,500,$3,$3) RETURNING id`, [cliente, `${nombre} ${suffix}`, cupo])).rows[0].id;
    recinto = await crear(ids.dueno, 5, 'Arriendo');
    recintoAjeno = await crear(ids.otro, 5, 'Ajeno');
    recintoChico = await crear(ids.dueno, 1, 'Chico');
  });

  after(async () => {
    const r = [recinto, recintoAjeno, recintoChico];
    await pool.query('DELETE FROM tickets WHERE estacionamiento_id=ANY($1)', [r]);
    await pool.query('DELETE FROM arriendos_mensuales WHERE estacionamiento_id=ANY($1)', [r]);
    await pool.query('DELETE FROM estacionamientos WHERE id=ANY($1)', [r]);
    await pool.query('DELETE FROM audit_log WHERE usuario_id=ANY($1)', [Object.values(ids)]);
    await pool.query('DELETE FROM usuarios WHERE id=ANY($1)', [Object.values(ids)]);
    await pool.end();
  });

  let arriendo;

  test('crear un arriendo reserva un cupo y registra el primer mes pagado', async () => {
    const antes = await cupos(recinto);
    const r = await crearArriendo({ estacionamiento_id: recinto, cliente_nombre: 'Ana Pérez', patente: 'ab-1234', patente2: 'BCD12', valor_mensual: 45000, metodo_pago: 'TRANSFERENCIA' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    arriendo = r.body;
    assert.equal(arriendo.patente, 'AB1234');
    assert.equal(arriendo.pagado_hasta, await finDeMes(await hoy()));
    assert.equal(arriendo.vigente, true);
    assert.equal(await cupos(recinto), antes - 1);
    const pagos = await pool.query('SELECT monto, metodo_pago FROM arriendo_pagos WHERE arriendo_id=$1', [arriendo.id]);
    assert.deepEqual(pagos.rows.map(p => [Number(p.monto), p.metodo_pago]), [[45000, 'TRANSFERENCIA']]);
  });

  test('no se puede arrendar un recinto ajeno, con patente inválida, repetida o sin cupos', async () => {
    assert.equal((await crearArriendo({ estacionamiento_id: recintoAjeno, cliente_nombre: 'Xavier Soto', patente: 'XY1234', valor_mensual: 1000, metodo_pago: 'EFECTIVO' })).status, 403);
    assert.equal((await crearArriendo({ estacionamiento_id: recinto, cliente_nombre: 'Xavier Soto', patente: 'ABC123', valor_mensual: 1000, metodo_pago: 'EFECTIVO' })).status, 400);
    assert.equal((await crearArriendo({ estacionamiento_id: recinto, cliente_nombre: 'Xavier Soto', patente: 'BCD12', valor_mensual: 1000, metodo_pago: 'EFECTIVO' })).status, 409);
    await pool.query('UPDATE estacionamientos SET cupos_disponibles=0 WHERE id=$1', [recintoChico]);
    assert.equal((await crearArriendo({ estacionamiento_id: recintoChico, cliente_nombre: 'Xavier Soto', patente: 'XY1234', valor_mensual: 1000, metodo_pago: 'EFECTIVO' })).status, 409);
  });

  test('con arriendo vigente el auto entra sin ocupar otro cupo y sale con $0 (Mensual)', async () => {
    const antes = await cupos(recinto);
    const e = await request(app).post('/api/tickets').set(auth('dueno')).send({ estacionamiento_id: recinto, patente: 'AB1234' });
    assert.equal(e.status, 201, JSON.stringify(e.body));
    assert.equal(e.body.arriendo.estado, 'VIGENTE');
    assert.equal(e.body.arriendo.cliente_nombre, 'Ana Pérez');
    assert.equal(await cupos(recinto), antes);

    const otro = await request(app).post('/api/tickets').set(auth('dueno')).send({ estacionamiento_id: recinto, patente: 'BCD12' });
    assert.equal(otro.status, 400, 'el segundo vehículo del arriendo no entra mientras el primero está dentro');

    const q = await request(app).post('/api/tickets/quote').set(auth('dueno')).send({ codigo_qr: e.body.codigo_qr });
    assert.equal(q.body.monto, 0);
    assert.equal(q.body.arriendo_id, arriendo.id);
    const c = await request(app).post('/api/tickets/close').set(auth('dueno')).send({ codigo_qr: e.body.codigo_qr, metodo_pago: 'MENSUAL' });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.monto, 0);
    assert.equal(c.body.metodo_pago, 'MENSUAL');
    assert.equal(await cupos(recinto), antes, 'el cupo sigue asegurado para el arrendatario');
  });

  test('un ticket normal no puede cerrarse como Mensual', async () => {
    const e = await request(app).post('/api/tickets').set(auth('dueno')).send({ estacionamiento_id: recinto, patente: 'ZZ9999' });
    const c = await request(app).post('/api/tickets/close').set(auth('dueno')).send({ codigo_qr: e.body.codigo_qr, metodo_pago: 'MENSUAL' });
    assert.equal(c.status, 400);
    await request(app).post('/api/tickets/close').set(auth('dueno')).send({ codigo_qr: e.body.codigo_qr, metodo_pago: 'EFECTIVO' });
  });

  test('con el arriendo vencido el auto entra como uno normal y se cobra', async () => {
    const ayer = await sumarDias(await hoy(), -1);
    await pool.query('UPDATE arriendos_mensuales SET pagado_hasta=$1 WHERE id=$2', [ayer, arriendo.id]);
    const antes = await cupos(recinto);
    const e = await request(app).post('/api/tickets').set(auth('dueno')).send({ estacionamiento_id: recinto, patente: 'AB1234' });
    assert.equal(e.status, 201);
    assert.equal(e.body.arriendo.estado, 'VENCIDO');
    assert.equal(e.body.arriendo.pagado_hasta, ayer);
    assert.equal(await cupos(recinto), antes - 1);
    const c = await request(app).post('/api/tickets/close').set(auth('dueno')).send({ codigo_qr: e.body.codigo_qr, metodo_pago: 'DEBITO' });
    assert.equal(c.status, 200);
    assert.ok(c.body.monto > 0);
  });

  test('pagar un arriendo vencido cubre desde hoy; pagar uno al día extiende desde su vencimiento', async () => {
    const h = await hoy();
    const p1 = await request(app).post(`/api/arriendos/${arriendo.id}/pagos`).set(auth('dueno')).send({ metodo_pago: 'EFECTIVO' });
    assert.equal(p1.status, 201, JSON.stringify(p1.body));
    assert.equal(p1.body.pagado_hasta, await finDeMes(h));
    const p2 = await request(app).post(`/api/arriendos/${arriendo.id}/pagos`).set(auth('dueno')).send({ metodo_pago: 'CREDITO' });
    assert.equal(p2.body.pagado_hasta, await finDeMes(await sumarDias(await finDeMes(h), 1)));
    assert.equal((await request(app).post(`/api/arriendos/${arriendo.id}/pagos`).set(auth('otro')).send({ metodo_pago: 'EFECTIVO' })).status, 404);
  });

  test('la lista muestra solo los arriendos propios', async () => {
    const r = await request(app).get('/api/arriendos').set(auth('dueno'));
    assert.equal(r.status, 200);
    assert.ok(r.body.some(a => a.id === arriendo.id));
    const ajena = await request(app).get('/api/arriendos').set(auth('otro'));
    assert.ok(!ajena.body.some(a => a.id === arriendo.id));
  });

  test('los pagos de arriendos suman a la liquidación y a la comisión', async () => {
    const l = await calcularLiquidacion(ids.dueno, periodoActual());
    assert.equal(l.cantidad_arriendos, 3);
    assert.equal(l.cobrado_arriendos, 135000);
    assert.equal(l.ingresos, l.cobrado_tickets + l.cobrado_reservas + 135000);
    assert.equal(l.comision, Math.round(l.ingresos * 0.2));
  });

  test('terminar el arriendo devuelve el cupo y la patente vuelve a pagar', async () => {
    assert.equal((await request(app).post(`/api/arriendos/${arriendo.id}/terminar`).set(auth('otro'))).status, 404);
    const antes = await cupos(recinto);
    const t = await request(app).post(`/api/arriendos/${arriendo.id}/terminar`).set(auth('dueno'));
    assert.equal(t.status, 200);
    assert.equal(t.body.estado, 'TERMINADO');
    assert.equal(await cupos(recinto), antes + 1);
    const e = await request(app).post('/api/tickets').set(auth('dueno')).send({ estacionamiento_id: recinto, patente: 'AB1234' });
    assert.equal(e.body.arriendo, undefined);
    await request(app).post('/api/tickets/close').set(auth('dueno')).send({ codigo_qr: e.body.codigo_qr, metodo_pago: 'EFECTIVO' });
  });
});
