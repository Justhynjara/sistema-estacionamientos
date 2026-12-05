// Cuenta del flujo de autos para la presentación (scripts/demo/flujo.mjs): se crea en producción el día
// de la tesis y se borra al terminar. Borrarla no puede tocar nada que no sea suyo.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { crearCuentaFlujo, borrarCuentaFlujo, credencialesFlujo, CUENTA_FLUJO } from '../../scripts/demo/lib.mjs';

const SEMILLA = 'semilla-de-prueba-del-flujo-larga';
const conteo = async () => (await pool.query(
  'SELECT (SELECT count(*) FROM usuarios)::int u, (SELECT count(*) FROM estacionamientos)::int e, (SELECT count(*) FROM tickets)::int t'
)).rows[0];

describe('cuenta del flujo de autos', () => {
  after(async () => {
    await borrarCuentaFlujo(pool); // por si una prueba falló a la mitad
    await pool.end();
  });

  test('crear deja una cuenta de dueño con 5 estacionamientos en Curicó, sin la palabra "demo"', async () => {
    const r = await crearCuentaFlujo(pool, SEMILLA);
    assert.equal(r.estacionamientos, 5);
    const u = await pool.query('SELECT nombre, rol, debe_cambiar_password FROM usuarios WHERE email=$1', [CUENTA_FLUJO.email]);
    assert.equal(u.rows[0].rol, 'CLIENTE');
    assert.equal(u.rows[0].debe_cambiar_password, false);
    const e = await pool.query('SELECT e.nombre FROM estacionamientos e JOIN usuarios u ON u.id=e.cliente_id WHERE u.email=$1', [CUENTA_FLUJO.email]);
    assert.equal(e.rowCount, 5);
    for (const fila of [u.rows[0], ...e.rows]) assert.doesNotMatch(fila.nombre, /demo/i);
    await assert.rejects(() => crearCuentaFlujo(pool, SEMILLA), /ya existe/i);
  });

  test('con la semilla se puede iniciar sesión y operar solo sus estacionamientos', async () => {
    const [c] = credencialesFlujo(SEMILLA);
    const login = await request(app).post('/api/auth/login').send({ email: c.email, password: c.password });
    assert.equal(login.status, 200);
    const mios = await request(app).get('/api/parking/mine').set('Authorization', `Bearer ${login.body.token}`);
    assert.equal(mios.body.length, 5);
    const ticket = await request(app).post('/api/tickets').set('Authorization', `Bearer ${login.body.token}`)
      .send({ estacionamiento_id: mios.body[0].id, patente: 'FLJO12' });
    assert.equal(ticket.status, 201);
  });

  test('borrar elimina la cuenta, sus estacionamientos y tickets, y nada más', async () => {
    const otros = await pool.query(
      `SELECT (SELECT count(*) FROM usuarios WHERE email<>$1)::int u,
              (SELECT count(*) FROM estacionamientos e WHERE e.cliente_id IS DISTINCT FROM (SELECT id FROM usuarios WHERE email=$1))::int e`,
      [CUENTA_FLUJO.email]
    );
    const r = await borrarCuentaFlujo(pool);
    assert.deepEqual([r.usuarios, r.estacionamientos], [1, 5]);
    assert.ok(r.tickets >= 1);
    const despues = await conteo();
    assert.equal(despues.u, otros.rows[0].u);
    assert.equal(despues.e, otros.rows[0].e);
    const borrado = await borrarCuentaFlujo(pool);
    assert.deepEqual([borrado.usuarios, borrado.estacionamientos, borrado.tickets], [0, 0, 0]);
  });
});
