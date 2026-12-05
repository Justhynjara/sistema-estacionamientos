// Conectados en vivo: el servidor cuenta conexiones abiertas por sección de la web, sin guardar
// nada de las personas (ni IP, ni cookie, ni identidad).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { crearPresencia } from '../services/presencia.service.js';
import { app } from '../app.js';
import { pool } from '../config/database.js';

function reloj(inicio = Date.UTC(2026, 11, 10, 19, 0, 0)) {
  let t = inicio;
  return { ahora: () => t, avanzar: ms => { t += ms; } };
}

describe('presencia (unidad)', () => {
  test('una conexión sin sección cuenta en "otra"; al informar la sección se mueve sin sumar', () => {
    const p = crearPresencia();
    p.conectar('a');
    assert.equal(p.resumen().total, 1);
    assert.equal(p.resumen().porSeccion.otra, 1);
    p.seccion('a', 'busqueda');
    assert.equal(p.resumen().total, 1);
    assert.equal(p.resumen().porSeccion.busqueda, 1);
    assert.equal(p.resumen().porSeccion.otra, 0);
    p.seccion('a', 'admin');
    assert.deepEqual([p.resumen().porSeccion.busqueda, p.resumen().porSeccion.admin], [0, 1]);
  });

  test('una sección inventada o que no es texto cae en "otra"', () => {
    const p = crearPresencia();
    p.conectar('a'); p.conectar('b'); p.conectar('c');
    p.seccion('a', 'hackeo');
    p.seccion('b', { $gt: 1 });
    p.seccion('c', '__proto__');
    assert.equal(p.resumen().porSeccion.otra, 3);
    assert.deepEqual(Object.keys(p.resumen().porSeccion).sort(), ['admin', 'busqueda', 'duenio', 'otra', 'soporte', 'ticket']);
  });

  test('informar la sección de una conexión que no existe no la crea', () => {
    const p = crearPresencia();
    p.seccion('fantasma', 'busqueda');
    assert.equal(p.resumen().total, 0);
  });

  test('desconectar resta; el máximo conserva valor y hora', () => {
    const r = reloj();
    const p = crearPresencia({ ahora: r.ahora });
    p.conectar('a'); p.conectar('b');
    r.avanzar(60_000);
    p.conectar('c');
    const hora = new Date(r.ahora()).toISOString();
    p.desconectar('a'); p.desconectar('b');
    const res = p.resumen();
    assert.equal(res.total, 1);
    assert.deepEqual(res.maximo, { valor: 3, en: hora });
  });

  test('reiniciar el máximo lo deja en los conectados actuales', () => {
    const r = reloj();
    const p = crearPresencia({ ahora: r.ahora });
    ['a', 'b', 'c'].forEach(id => p.conectar(id));
    p.desconectar('a'); p.desconectar('b');
    r.avanzar(5_000);
    p.reiniciarMaximo();
    assert.deepEqual(p.resumen().maximo, { valor: 1, en: new Date(r.ahora()).toISOString() });
  });

  test('el historial guarda una muestra por llamada y como máximo 180 (30 min de muestras cada 10 s)', () => {
    const r = reloj();
    const p = crearPresencia({ ahora: r.ahora });
    p.conectar('a');
    for (let i = 0; i < 200; i++) { p.muestrear(); r.avanzar(10_000); }
    const h = p.resumen().historial;
    assert.equal(h.length, 180);
    assert.deepEqual(Object.keys(h[0]).sort(), ['en', 'valor']);
    assert.equal(h.at(-1).valor, 1);
  });
});

describe('presencia (API de administración)', () => {
  const PREFIJO = `presencia_${Date.now()}`;
  let tokenAdmin, tokenDueno;

  before(async () => {
    const hash = await bcrypt.hash('clave12345', 4);
    for (const [rol, sufijo] of [['ADMIN', 'admin'], ['CLIENTE', 'dueno']]) {
      await pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Presencia',$1,$2,$3)`, [`${PREFIJO}_${sufijo}@demo.cl`, hash, rol]);
    }
    tokenAdmin = (await request(app).post('/api/auth/login').send({ email: `${PREFIJO}_admin@demo.cl`, password: 'clave12345' })).body.token;
    tokenDueno = (await request(app).post('/api/auth/login').send({ email: `${PREFIJO}_dueno@demo.cl`, password: 'clave12345' })).body.token;
  });

  after(async () => {
    await pool.query(`DELETE FROM audit_log WHERE usuario_id IN (SELECT id FROM usuarios WHERE email LIKE $1)`, [`${PREFIJO}%`]);
    await pool.query(`DELETE FROM usuarios WHERE email LIKE $1`, [`${PREFIJO}%`]);
    await pool.end();
  });

  test('el admin ve el resumen; un dueño no, y sin sesión tampoco', async () => {
    const ok = await request(app).get('/api/admin/presencia').set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(ok.status, 200);
    assert.equal(typeof ok.body.total, 'number');
    assert.ok(ok.body.porSeccion && ok.body.maximo && Array.isArray(ok.body.historial));
    assert.equal((await request(app).get('/api/admin/presencia').set('Authorization', `Bearer ${tokenDueno}`)).status, 403);
    assert.equal((await request(app).get('/api/admin/presencia')).status, 401);
  });

  test('reiniciar el máximo es solo para admin y queda auditado', async () => {
    assert.equal((await request(app).post('/api/admin/presencia/reiniciar-maximo').set('Authorization', `Bearer ${tokenDueno}`)).status, 403);
    const r = await request(app).post('/api/admin/presencia/reiniciar-maximo').set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(r.status, 200);
    const audit = await pool.query(`SELECT 1 FROM audit_log a JOIN usuarios u ON u.id=a.usuario_id WHERE a.accion='presencia.reiniciar_maximo' AND u.email=$1`, [`${PREFIJO}_admin@demo.cl`]);
    assert.equal(audit.rowCount, 1);
  });
});
