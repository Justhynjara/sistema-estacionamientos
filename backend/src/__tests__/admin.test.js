import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { pool } from '../config/database.js';

const suffix = Date.now();
const adminEmail = `admin_test_${suffix}@demo.cl`;
const noAdminEmail = `no_admin_${suffix}@demo.cl`;
const nuevoUsuarioEmail = `creado_por_admin_${suffix}@demo.cl`;
const inicio = new Date();
let tokenAdmin, tokenNoAdmin, adminId, nuevoUsuarioId, parkingId;
const extraEmails = [];
const extraParkings = [];

describe('admin: auditoría y control de acceso', () => {
  before(async () => {
    const hash = await bcrypt.hash('clave12345', 10);
    const admin = await pool.query(
      `INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Admin Test',$1,$2,'ADMIN') RETURNING id`,
      [adminEmail, hash]
    );
    adminId = admin.rows[0].id;
    const loginAdmin = await request(app).post('/api/auth/login').send({ email: adminEmail, password: 'clave12345' });
    tokenAdmin = loginAdmin.body.token;

    await request(app).post('/api/auth/register').send({ nombre: 'No Admin', email: noAdminEmail, password: 'clave12345' });
    const loginNoAdmin = await request(app).post('/api/auth/login').send({ email: noAdminEmail, password: 'clave12345' });
    tokenNoAdmin = loginNoAdmin.body.token;

    // 'moneda' solo existe como fila por defecto vía seeds.sql (entorno local); en CI la
    // base de datos parte limpia con solo las migraciones, así que la aseguramos acá.
    await pool.query(
      `INSERT INTO parametros_sistema(clave,valor,descripcion) VALUES('moneda','CLP','Moneda del sistema') ON CONFLICT (clave) DO NOTHING`
    );
  });

  after(async () => {
    await pool.query('DELETE FROM audit_log WHERE usuario_id=$1', [adminId]);
    // Las filas de auditoría de usuarios borrados en los tests quedan con usuario NULL: se limpian.
    await pool.query('DELETE FROM audit_log WHERE usuario_id IS NULL AND created_at >= $1', [inicio]);
    if (parkingId) await pool.query('DELETE FROM estacionamientos WHERE id=$1', [parkingId]);
    if (extraParkings.length) {
      // Algunos estacionamientos de prueba quedan con tickets: hay que borrarlos antes (FK).
      await pool.query('DELETE FROM tickets WHERE estacionamiento_id=ANY($1)', [extraParkings]);
      await pool.query('DELETE FROM estacionamientos WHERE id=ANY($1)', [extraParkings]);
    }
    await pool.query('DELETE FROM usuarios WHERE email=ANY($1)', [[adminEmail, noAdminEmail, nuevoUsuarioEmail, ...extraEmails]]);
    await pool.end();
  });

  test('un usuario sin rol ADMIN no puede ver el log de auditoría', async () => {
    const res = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${tokenNoAdmin}`);
    assert.equal(res.status, 403);
  });

  test('crear un usuario deja una entrada de auditoría', async () => {
    const crear = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ nombre: 'Creado Por Admin', email: nuevoUsuarioEmail, rol: 'USUARIO' });
    assert.equal(crear.status, 201);
    nuevoUsuarioId = crear.body.id;

    const log = await request(app)
      .get('/api/admin/audit-log')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .query({ entidad: 'usuario' });
    assert.equal(log.status, 200);
    const entrada = log.body.find(e => e.entidad_id === nuevoUsuarioId);
    assert.ok(entrada, 'debe existir una entrada de auditoría para el usuario recién creado');
    assert.equal(entrada.accion, 'usuario.crear');
    assert.equal(entrada.usuario_email, adminEmail);
  });

  test('actualizar un parámetro deja una entrada de auditoría', async () => {
    await request(app)
      .put('/api/admin/params/moneda')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ valor: 'CLP' });

    const log = await request(app)
      .get('/api/admin/audit-log')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .query({ entidad: 'parametro' });
    assert.equal(log.status, 200);
    assert.ok(log.body.some(e => e.entidad_id === 'moneda' && e.accion === 'parametro.actualizar'));
  });

  test('el admin puede cambiar la tarifa de un estacionamiento y queda auditado', async () => {
    const p = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Parking Tarifa Test','Calle X',-33.45,-70.66,10,300,5,5) RETURNING id`,
      [adminId]
    );
    parkingId = p.rows[0].id;

    const res = await request(app)
      .put(`/api/admin/parking/${parkingId}/pricing`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ precio_minuto: 35, tarifa_minima: 700 });
    assert.equal(res.status, 200);
    assert.equal(Number(res.body.precio_minuto), 35);
    assert.equal(Number(res.body.tarifa_minima), 700);

    const log = await request(app)
      .get('/api/admin/audit-log')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .query({ entidad: 'estacionamiento' });
    assert.ok(log.body.some(e => e.entidad_id === parkingId && e.accion === 'estacionamiento.actualizar_tarifa'));
  });

  test('un usuario sin rol ADMIN no puede cambiar tarifas', async () => {
    const res = await request(app)
      .put('/api/admin/parking/11111111-1111-4111-8111-111111111111/pricing')
      .set('Authorization', `Bearer ${tokenNoAdmin}`)
      .send({ precio_minuto: 1, tarifa_minima: 1 });
    assert.equal(res.status, 403);
  });

  test('la tarifa no acepta valores negativos', async () => {
    const res = await request(app)
      .put('/api/admin/parking/11111111-1111-4111-8111-111111111111/pricing')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ precio_minuto: -5, tarifa_minima: 0 });
    assert.equal(res.status, 400);
  });
  test('la tarifa exige un tope razonable y no permite dejar el estacionamiento gratis', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    for (const body of [
      { precio_minuto: 1e12, tarifa_minima: 0 },
      { precio_minuto: 10, tarifa_minima: 1e9 },
      { precio_minuto: 0, tarifa_minima: 0 }
    ]) {
      const res = await request(app).put(`/api/admin/parking/${id}/pricing`)
        .set('Authorization', `Bearer ${tokenAdmin}`).send(body);
      assert.equal(res.status, 400, `debía rechazar ${JSON.stringify(body)}`);
    }
  });

  test('el admin puede eliminar un usuario y queda auditado con su email', async () => {
    const email = `a_borrar_${suffix}@demo.cl`;
    extraEmails.push(email);
    const crear = await request(app).post('/api/admin/users').set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ nombre: 'A Borrar', email, rol: 'USUARIO' });
    assert.equal(crear.status, 201);

    const del = await request(app).delete(`/api/admin/users/${crear.body.id}`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(del.status, 200);
    const existe = await pool.query('SELECT 1 FROM usuarios WHERE id=$1', [crear.body.id]);
    assert.equal(existe.rowCount, 0);

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${tokenAdmin}`).query({ entidad: 'usuario' });
    const entrada = log.body.find(e => e.entidad_id === crear.body.id && e.accion === 'usuario.eliminar');
    assert.ok(entrada, 'debe quedar registro de la eliminación');
    assert.equal(entrada.detalle.email, email);
  });

  test('eliminar a un usuario que ya hizo acciones no rompe la auditoría (queda sin autor)', async () => {
    const email = `admin2_${suffix}@demo.cl`;
    extraEmails.push(email);
    const hash = await bcrypt.hash('clave12345', 10);
    const u = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Admin Dos',$1,$2,'ADMIN') RETURNING id`, [email, hash]);
    const login = await request(app).post('/api/auth/login').send({ email, password: 'clave12345' });
    await request(app).put('/api/admin/params/moneda').set('Authorization', `Bearer ${login.body.token}`).send({ valor: 'CLP' });
    const antes = await pool.query('SELECT COUNT(*)::int AS n FROM audit_log WHERE usuario_id=$1', [u.rows[0].id]);
    assert.ok(antes.rows[0].n > 0);

    const del = await request(app).delete(`/api/admin/users/${u.rows[0].id}`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(del.status, 200);
    const huerfanas = await pool.query(`SELECT COUNT(*)::int AS n FROM audit_log WHERE usuario_id IS NULL AND entidad_id='moneda' AND created_at >= $1`, [inicio]);
    assert.ok(huerfanas.rows[0].n > 0, 'la auditoría del usuario borrado se conserva sin autor');
  });

  test('no se puede eliminar a un dueño con estacionamientos, ni la propia cuenta, ni sin ser admin', async () => {
    const email = `dueno_${suffix}@demo.cl`;
    extraEmails.push(email);
    const hash = await bcrypt.hash('clave12345', 10);
    const u = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño',$1,$2,'CLIENTE') RETURNING id`, [email, hash]);
    const p = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Parking Dueño Test','Calle Y',-33.45,-70.66,10,300,5,5) RETURNING id`, [u.rows[0].id]);
    extraParkings.push(p.rows[0].id);

    const conLocal = await request(app).delete(`/api/admin/users/${u.rows[0].id}`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(conLocal.status, 409);
    assert.match(conLocal.body.error, /estacionamientos/i);

    const propia = await request(app).delete(`/api/admin/users/${adminId}`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(propia.status, 400);

    const sinPermiso = await request(app).delete(`/api/admin/users/${u.rows[0].id}`).set('Authorization', `Bearer ${tokenNoAdmin}`);
    assert.equal(sinPermiso.status, 403);

    const inexistente = await request(app).delete('/api/admin/users/11111111-1111-4111-8111-111111111111').set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(inexistente.status, 404);
  });

  test('el listado de admin trae cliente_id (el público no lo expone) y el admin puede reasignar el dueño', async () => {
    const emailDuenoOriginal = `dueno_original_${suffix}@demo.cl`;
    const emailDuenoNuevo = `dueno_nuevo_${suffix}@demo.cl`;
    extraEmails.push(emailDuenoOriginal, emailDuenoNuevo);
    const hash = await bcrypt.hash('clave12345', 10);
    const original = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño Original',$1,$2,'CLIENTE') RETURNING id`, [emailDuenoOriginal, hash]);
    const nuevo = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño Nuevo',$1,$2,'CLIENTE') RETURNING id`, [emailDuenoNuevo, hash]);
    const p = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Parking Reasignar Test','Calle Z',-33.45,-70.66,10,300,5,5) RETURNING id`, [original.rows[0].id]);
    extraParkings.push(p.rows[0].id);

    const listado = await request(app).get('/api/admin/parking').set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(listado.status, 200);
    const fila = listado.body.find(e => e.id === p.rows[0].id);
    assert.equal(fila.cliente_id, original.rows[0].id, 'el listado de admin debe traer cliente_id');
    assert.equal(fila.total_tickets, 0, 'un estacionamiento recién creado no tiene tickets todavía');

    const publico = await request(app).get('/api/parking');
    const filaPublica = publico.body.find(e => e.id === p.rows[0].id);
    assert.equal(filaPublica.cliente_id, undefined, 'el listado público no debe exponer cliente_id');

    const noAdmin = await request(app).put(`/api/admin/parking/${p.rows[0].id}/owner`).set('Authorization', `Bearer ${tokenNoAdmin}`).send({ cliente_id: nuevo.rows[0].id });
    assert.equal(noAdmin.status, 403);

    const noCliente = await request(app).put(`/api/admin/parking/${p.rows[0].id}/owner`).set('Authorization', `Bearer ${tokenAdmin}`).send({ cliente_id: adminId });
    assert.equal(noCliente.status, 400, 'no debe permitir asignar como dueño a alguien que no es CLIENTE');

    const reasignar = await request(app).put(`/api/admin/parking/${p.rows[0].id}/owner`).set('Authorization', `Bearer ${tokenAdmin}`).send({ cliente_id: nuevo.rows[0].id });
    assert.equal(reasignar.status, 200);
    assert.equal(reasignar.body.cliente_id, nuevo.rows[0].id);

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${tokenAdmin}`).query({ entidad: 'estacionamiento' });
    const entrada = log.body.find(e => e.entidad_id === p.rows[0].id && e.accion === 'estacionamiento.cambiar_dueno');
    assert.ok(entrada, 'debe quedar registro del cambio de dueño');
    assert.equal(entrada.detalle.cliente_id_anterior, original.rows[0].id);
    assert.equal(entrada.detalle.cliente_id_nuevo, nuevo.rows[0].id);
  });

  test('el admin puede eliminar un estacionamiento sin movimientos y queda auditado', async () => {
    const email = `dueno_del_${suffix}@demo.cl`;
    extraEmails.push(email);
    const hash = await bcrypt.hash('clave12345', 10);
    const u = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño Del',$1,$2,'CLIENTE') RETURNING id`, [email, hash]);
    const p = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Parking A Eliminar','Calle Del',-33.45,-70.66,10,300,5,5) RETURNING id`, [u.rows[0].id]);

    const del = await request(app).delete(`/api/admin/parking/${p.rows[0].id}`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(del.status, 200);
    const existe = await pool.query('SELECT 1 FROM estacionamientos WHERE id=$1', [p.rows[0].id]);
    assert.equal(existe.rowCount, 0, 'el estacionamiento sin movimientos se elimina');

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${tokenAdmin}`).query({ entidad: 'estacionamiento' });
    const entrada = log.body.find(e => e.entidad_id === p.rows[0].id && e.accion === 'estacionamiento.eliminar');
    assert.ok(entrada, 'debe quedar registro de la eliminación del estacionamiento');
    assert.equal(entrada.detalle.nombre, 'Parking A Eliminar');
  });

  test('no se puede eliminar un estacionamiento con tickets en su historial', async () => {
    const p = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Parking Con Historial','Calle His',-33.45,-70.66,10,300,5,5) RETURNING id`, [adminId]);
    extraParkings.push(p.rows[0].id);
    await pool.query(`INSERT INTO tickets(estacionamiento_id,codigo_qr) VALUES($1,$2)`, [p.rows[0].id, `qr_del_${suffix}`]);

    const del = await request(app).delete(`/api/admin/parking/${p.rows[0].id}`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(del.status, 409);
    assert.match(del.body.error, /historial|tickets|movimientos/i);
    const existe = await pool.query('SELECT 1 FROM estacionamientos WHERE id=$1', [p.rows[0].id]);
    assert.equal(existe.rowCount, 1, 'el estacionamiento con historial no se borra');
  });

  test('el admin desactiva y vuelve a activar un estacionamiento con historial, y queda auditado', async () => {
    const email = `dueno_desact_${suffix}@demo.cl`;
    extraEmails.push(email);
    const hash = await bcrypt.hash('clave12345', 10);
    const u = await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño Desact',$1,$2,'CLIENTE') RETURNING id`, [email, hash]);
    const p = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Parking Desactivar Test','Calle Des',-33.45,-70.66,10,300,5,4) RETURNING id`, [u.rows[0].id]);
    const id = p.rows[0].id;
    extraParkings.push(id);
    const qr = `qr_desact_${suffix}`;
    await pool.query(`INSERT INTO tickets(estacionamiento_id,codigo_qr,patente) VALUES($1,$2,'BBCD12')`, [id, qr]);
    const login = await request(app).post('/api/auth/login').send({ email, password: 'clave12345' });
    const tokenDueno = login.body.token;

    const desactivar = await request(app).patch(`/api/admin/parking/${id}/estado`).set('Authorization', `Bearer ${tokenAdmin}`).send({ estado: false });
    assert.equal(desactivar.status, 200);
    assert.equal(desactivar.body.estado, false);

    const publico = await request(app).get('/api/parking');
    assert.ok(!publico.body.some(e => e.id === id), 'un estacionamiento desactivado no aparece en el listado público');
    const admin = await request(app).get('/api/admin/parking').set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(admin.body.find(e => e.id === id)?.estado, false, 'el admin lo sigue viendo, marcado como desactivado');

    const emitir = await request(app).post('/api/tickets').set('Authorization', `Bearer ${tokenDueno}`).send({ estacionamiento_id: id, patente: 'CCDF34' });
    assert.ok(emitir.status >= 400, 'no se emiten tickets nuevos en un estacionamiento desactivado');

    const cobrar = await request(app).post('/api/tickets/close').set('Authorization', `Bearer ${tokenDueno}`).send({ codigo_qr: qr, metodo_pago: 'EFECTIVO' });
    assert.equal(cobrar.status, 200, 'el auto que ya estaba adentro se puede cobrar igual');

    const activar = await request(app).patch(`/api/admin/parking/${id}/estado`).set('Authorization', `Bearer ${tokenAdmin}`).send({ estado: true });
    assert.equal(activar.status, 200);
    assert.equal(activar.body.estado, true);
    const publico2 = await request(app).get('/api/parking');
    assert.ok(publico2.body.some(e => e.id === id), 'al activarlo vuelve al listado público');

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${tokenAdmin}`).query({ entidad: 'estacionamiento' });
    assert.ok(log.body.some(e => e.entidad_id === id && e.accion === 'estacionamiento.desactivar'));
    assert.ok(log.body.some(e => e.entidad_id === id && e.accion === 'estacionamiento.activar'));
  });

  test('desactivar: cuerpo inválido da 400, inexistente 404 y un no-admin 403', async () => {
    const p = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,tarifa_minima,cupo_maximo,cupos_disponibles)
       VALUES($1,'Parking Desactivar Val','Calle Val',-33.45,-70.66,10,300,5,5) RETURNING id`, [adminId]);
    extraParkings.push(p.rows[0].id);
    const url = `/api/admin/parking/${p.rows[0].id}/estado`;
    assert.equal((await request(app).patch(url).set('Authorization', `Bearer ${tokenAdmin}`).send({ estado: 'no' })).status, 400);
    assert.equal((await request(app).patch(url).set('Authorization', `Bearer ${tokenAdmin}`).send({})).status, 400);
    assert.equal((await request(app).patch('/api/admin/parking/11111111-1111-4111-8111-111111111111/estado').set('Authorization', `Bearer ${tokenAdmin}`).send({ estado: false })).status, 404);
    assert.equal((await request(app).patch(url).set('Authorization', `Bearer ${tokenNoAdmin}`).send({ estado: false })).status, 403);
  });

  test('eliminar un estacionamiento inexistente da 404 y un no-admin no puede eliminar', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const inexistente = await request(app).delete(`/api/admin/parking/${id}`).set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(inexistente.status, 404);
    const sinPermiso = await request(app).delete(`/api/admin/parking/${id}`).set('Authorization', `Bearer ${tokenNoAdmin}`);
    assert.equal(sinPermiso.status, 403);
  });
});
