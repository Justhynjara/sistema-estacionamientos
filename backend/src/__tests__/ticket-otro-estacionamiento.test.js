import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';

// Un mismo dueño con dos estacionamientos: un ticket de uno no se cobra ni se valida desde el otro.
const sufijo = Date.now();
const dueno = { email: `dos_recintos_${sufijo}@demo.cl`, password: 'clave12345' };
let token, centro, norte;

async function emitir(estacionamiento_id, patente) {
  const r = await request(app).post('/api/tickets').set('Authorization', `Bearer ${token}`).send({ estacionamiento_id, patente });
  assert.equal(r.status, 201);
  return r.body.codigo_qr;
}

describe('tickets: el QR debe ser del estacionamiento abierto', () => {
  before(async () => {
    const hash = await bcrypt.hash(dueno.password, 10);
    const u = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño dos recintos',$1,$2,'CLIENTE') RETURNING id`, [dueno.email, hash]);
    const crear = nombre => pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,$2,'Calle 1',-33.45,-70.66,20,500,10,10) RETURNING id`, [u.rows[0].id, nombre]);
    centro = (await crear(`Recinto Centro ${sufijo}`)).rows[0].id;
    norte = (await crear(`Recinto Norte ${sufijo}`)).rows[0].id;
    token = (await request(app).post('/api/auth/login').send(dueno)).body.token;
  });

  after(async () => {
    await pool.query('DELETE FROM payments WHERE ticket_id IN (SELECT id FROM tickets WHERE estacionamiento_id=ANY($1)) OR estacionamiento_id=ANY($1)', [[centro, norte]]);
    await pool.query('DELETE FROM tickets WHERE estacionamiento_id=ANY($1)', [[centro, norte]]);
    await pool.query('DELETE FROM estacionamientos WHERE id=ANY($1)', [[centro, norte]]);
    await pool.query('DELETE FROM usuarios WHERE email=$1', [dueno.email]);
    await pool.end();
  });

  test('cotizar desde otro estacionamiento avisa a cuál corresponde', async () => {
    const qr = await emitir(centro, 'BBCC11');
    const r = await request(app).post('/api/tickets/quote').set('Authorization', `Bearer ${token}`).send({ codigo_qr: qr, estacionamiento_id: norte });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /no corresponde/i);
    assert.match(r.body.error, new RegExp(`Recinto Centro ${sufijo}`));
  });

  test('cobrar desde otro estacionamiento se rechaza y el ticket sigue activo', async () => {
    const qr = await emitir(centro, 'BBCC22');
    const r = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${token}`).send({ codigo_qr: qr, metodo_pago: 'EFECTIVO', estacionamiento_id: norte });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /no corresponde/i);
    const t = await pool.query('SELECT estado FROM tickets WHERE codigo_qr=$1', [qr]);
    assert.equal(t.rows[0].estado, 'ACTIVO');
  });

  test('desde su propio estacionamiento se cotiza y se cobra normal', async () => {
    const qr = await emitir(centro, 'BBCC33');
    const q = await request(app).post('/api/tickets/quote').set('Authorization', `Bearer ${token}`).send({ codigo_qr: qr, estacionamiento_id: centro });
    assert.equal(q.status, 200);
    const c = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${token}`).send({ codigo_qr: qr, metodo_pago: 'DEBITO', estacionamiento_id: centro });
    assert.equal(c.status, 200);
    assert.equal(c.body.estado, 'CERRADO');
  });

  test('sin estacionamiento indicado (QR abierto desde la cámara del teléfono) sigue funcionando', async () => {
    const qr = await emitir(centro, 'BBCC44');
    const c = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${token}`).send({ codigo_qr: qr, metodo_pago: 'CREDITO' });
    assert.equal(c.status, 200);
  });

  test('validar una reserva desde otro estacionamiento se rechaza', async () => {
    const res = await request(app).post('/api/tickets/reserve').set('Authorization', `Bearer ${token}`).send({ estacionamiento_id: centro });
    assert.equal(res.status, 201);
    const mal = await request(app).post('/api/tickets/checkin').set('Authorization', `Bearer ${token}`).send({ codigo_qr: res.body.codigo_qr, estacionamiento_id: norte });
    assert.equal(mal.status, 400);
    assert.match(mal.body.error, /no corresponde/i);
    const bien = await request(app).post('/api/tickets/checkin').set('Authorization', `Bearer ${token}`).send({ codigo_qr: res.body.codigo_qr, estacionamiento_id: centro });
    assert.equal(bien.status, 200);
  });

  test('un estacionamiento_id con formato inválido responde 400', async () => {
    const qr = await emitir(centro, 'BBCC55');
    const r = await request(app).post('/api/tickets/quote').set('Authorization', `Bearer ${token}`).send({ codigo_qr: qr, estacionamiento_id: 'abc' });
    assert.equal(r.status, 400);
  });
});
