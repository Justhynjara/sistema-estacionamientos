// Scripts de la demo de la tesis (backend/scripts/demo): patentes válidas para la simulación y el
// seguro que impide poblar una base que tenga usuarios reales (p. ej. producción por error).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../config/database.js';
import { esPatenteValida } from '../validation/common.schema.js';
import { generarPatente, baseEsDemo, poblarDemo, ESTACIONAMIENTOS_CURICO, DOMINIO_DEMO, claveDerivada, credencialesDuenos, validarDestino } from '../../scripts/demo/lib.mjs';

describe('scripts de demo', () => {
  // La prueba crea su propio usuario "real": no puede depender de las cuentas del seed, que en el CI
  // (base nueva, sin datos de ejemplo) no existen. Sin él, el seguro dejaría poblar la base.
  const emailReal = `real_${Date.now()}@ejemplo-real.cl`;
  before(() => pool.query(`INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Persona real',$1,'x','USUARIO')`, [emailReal]));
  after(async () => {
    await pool.query('DELETE FROM usuarios WHERE email=$1', [emailReal]);
    await pool.end();
  });

  test('las patentes generadas son válidas para el sistema y usan los dos formatos chilenos', () => {
    let rng = 1;
    const aleatorio = () => { rng = (rng * 16807) % 2147483647; return rng / 2147483647; };
    const patentes = Array.from({ length: 1000 }, () => generarPatente(aleatorio));
    for (const p of patentes) assert.ok(esPatenteValida(p), p);
    assert.ok(patentes.some(p => /^[A-Z]{4}\d{2}$/.test(p)), 'formato nuevo BBBB12');
    assert.ok(patentes.some(p => /^[A-Z]{2}\d{4}$/.test(p)), 'formato antiguo AB1234');
    assert.ok(patentes.filter(p => /^[A-Z]{4}/.test(p)).every(p => !/[AEIOU]/.test(p.slice(0, 4))), 'las nuevas no llevan vocales');
  });

  // El workflow de GitHub (demo-carga.yml) entra como los dueños de demo sin guardar sus contraseñas:
  // poblar y simular derivan la misma clave a partir de un único secreto, DEMO_SEMILLA.
  test('las contraseñas derivadas de la semilla son estables, distintas por cuenta y no revelan la semilla', () => {
    const a = claveDerivada('semilla-de-prueba-larga', `dueno1@${DOMINIO_DEMO}`);
    assert.equal(a, claveDerivada('semilla-de-prueba-larga', `dueno1@${DOMINIO_DEMO}`));
    assert.notEqual(a, claveDerivada('semilla-de-prueba-larga', `dueno2@${DOMINIO_DEMO}`));
    assert.notEqual(a, claveDerivada('otra-semilla-de-prueba', `dueno1@${DOMINIO_DEMO}`));
    assert.match(a, /^[A-Za-z0-9_-]{20}$/);
    assert.equal(a.includes('semilla'), false);
    assert.throws(() => claveDerivada('corta', `dueno1@${DOMINIO_DEMO}`), /al menos 16/);
  });

  test('con semilla, las credenciales de los dueños se reconstruyen sin archivo', () => {
    const c = credencialesDuenos('semilla-de-prueba-larga');
    assert.equal(c.length, 8);
    assert.deepEqual(c[0], { rol: 'CLIENTE', email: `dueno1@${DOMINIO_DEMO}`, password: claveDerivada('semilla-de-prueba-larga', `dueno1@${DOMINIO_DEMO}`) });
  });

  // Contra producción solo se permiten visitantes (solo leen: buscan y miran estacionamientos). Los
  // autos crean tickets, y eso solo puede hacerse en el ambiente demo.
  test('contra producción, los autos exigen la semilla de la cuenta del flujo', () => {
    const PROD = 'https://estacionamientos-api.onrender.com';
    assert.equal(validarDestino({ api: PROD, autos: false }), null);
    // En producción los autos solo corren con la semilla de la cuenta del flujo (flujo.mjs).
    assert.match(validarDestino({ api: PROD, autos: true }), /DEMO_SEMILLA/);
    assert.match(validarDestino({ api: `${PROD}/`, autos: true, semilla: '' }), /DEMO_SEMILLA/);
    assert.equal(validarDestino({ api: PROD, autos: true, semilla: 'semilla-de-prueba-larga' }), null);
    assert.equal(validarDestino({ api: 'https://estacionamientos-api-demo.onrender.com', autos: true }), null);
    assert.equal(validarDestino({ api: 'http://localhost:3000', autos: true }), null);
  });

  test('los estacionamientos de demo están en Curicó y tienen datos completos', () => {
    assert.ok(ESTACIONAMIENTOS_CURICO.length >= 12);
    for (const e of ESTACIONAMIENTOS_CURICO) {
      assert.ok(e.latitud < -34.9 && e.latitud > -35.05 && e.longitud < -71.18 && e.longitud > -71.3, e.nombre);
      assert.ok(e.nombre && e.direccion && e.cupo_maximo > 0 && e.precio_minuto > 0);
    }
  });

  test('una base con usuarios que no son de demo no se considera de demo', async () => {
    const r = await pool.query(`SELECT count(*)::int AS n FROM usuarios WHERE email NOT LIKE $1`, [`%@${DOMINIO_DEMO}`]);
    assert.ok(r.rows[0].n > 0);
    assert.equal(await baseEsDemo(pool), false);
  });

  test('poblar se niega a escribir en una base con usuarios reales y no inserta nada', async () => {
    // Se cuenta solo lo que poblar crearía (cuentas del dominio de demo y lo que les pertenece), no los
    // totales de la base: las pruebas corren en paralelo y otras crean datos entre medio, lo que hacía
    // fallar esta prueba al azar en el CI.
    const demo = async () => (await pool.query(
      `SELECT (SELECT count(*) FROM usuarios WHERE email LIKE $1)::int AS u,
              (SELECT count(*) FROM estacionamientos e JOIN usuarios d ON d.id = e.cliente_id WHERE d.email LIKE $1)::int AS e,
              (SELECT count(*) FROM tickets t JOIN estacionamientos e ON e.id = t.estacionamiento_id
                 JOIN usuarios d ON d.id = e.cliente_id WHERE d.email LIKE $1)::int AS t`,
      [`%@${DOMINIO_DEMO}`])).rows[0];
    const antes = await demo();
    await assert.rejects(() => poblarDemo(pool), /no es una base de demo/i);
    assert.deepEqual(await demo(), antes);
  });
});
