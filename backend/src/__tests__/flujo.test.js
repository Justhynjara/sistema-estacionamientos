// Cuenta del flujo de autos para la presentación (scripts/demo/flujo.mjs): se crea en producción el día
// de la tesis y se borra al terminar. Borrarla no puede tocar nada que no sea suyo.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../app.js';
import { pool } from '../config/database.js';
import { crearCuentaFlujo, borrarCuentaFlujo, credencialesFlujo, CUENTA_FLUJO } from '../../scripts/demo/lib.mjs';

const SEMILLA = 'semilla-de-prueba-del-flujo-larga';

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
    // Datos de control ajenos, propios de esta prueba: se comprueba que sigan ahí después de borrar.
    // No se comparan totales de la base porque los archivos de prueba corren en paralelo y otro puede
    // crear o borrar sus datos entre medio, lo que hacía fallar esta prueba al azar en el CI.
    const ajeno = await pool.query(
      `INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Control Flujo',$1,'x','CLIENTE') RETURNING id`,
      [`control_flujo_${Date.now()}@demo.cl`]);
    const ajenoId = ajeno.rows[0].id;
    const recinto = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,cupo_maximo,cupos_disponibles,precio_minuto,tarifa_minima)
       VALUES($1,'Control','Calle 1',-34.98,-71.24,5,5,20,500) RETURNING id`, [ajenoId]);
    const recintoId = recinto.rows[0].id;
    const tk = await pool.query(
      `INSERT INTO tickets(estacionamiento_id,codigo_qr,patente,estado) VALUES($1,$2,'CTRL11','ACTIVO') RETURNING id`,
      [recintoId, `control-${Date.now()}`]);
    try {
      const r = await borrarCuentaFlujo(pool);
      assert.deepEqual([r.usuarios, r.estacionamientos], [1, 5]);
      assert.ok(r.tickets >= 1);
      assert.equal((await pool.query('SELECT 1 FROM usuarios WHERE email=$1', [CUENTA_FLUJO.email])).rowCount, 0);
      assert.equal((await pool.query('SELECT 1 FROM usuarios WHERE id=$1', [ajenoId])).rowCount, 1);
      assert.equal((await pool.query('SELECT 1 FROM estacionamientos WHERE id=$1', [recintoId])).rowCount, 1);
      assert.equal((await pool.query('SELECT 1 FROM tickets WHERE id=$1', [tk.rows[0].id])).rowCount, 1);
    } finally {
      await pool.query('DELETE FROM tickets WHERE estacionamiento_id=$1', [recintoId]);
      await pool.query('DELETE FROM estacionamientos WHERE id=$1', [recintoId]);
      await pool.query('DELETE FROM usuarios WHERE id=$1', [ajenoId]);
    }
    const borrado = await borrarCuentaFlujo(pool);
    assert.deepEqual([borrado.usuarios, borrado.estacionamientos, borrado.tickets], [0, 0, 0]);
  });
});
