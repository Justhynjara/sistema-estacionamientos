import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { pool } from '../config/database.js';
import { calcularLiquidacion, rangoMes, periodoAnterior } from '../services/liquidacion.service.js';

const PREFIJO = `liq_${Date.now()}`;
let n = 0;

async function crearDueno(recintos = 2) {
  const u = await pool.query(
    `INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES('Dueño Liquidación',$1,'x','CLIENTE') RETURNING id`,
    [`${PREFIJO}_${++n}@demo.cl`]
  );
  const ids = [];
  for (let i = 0; i < recintos; i++) {
    const e = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,cupo_maximo,cupos_disponibles)
       VALUES($1,$2,'Calle 1, Curicó',-34.98,-71.24,20,10,10) RETURNING id`,
      [u.rows[0].id, `${PREFIJO} Recinto ${i + 1}`]
    );
    ids.push(e.rows[0].id);
  }
  return { clienteId: u.rows[0].id, recintos: ids };
}

async function ticket(recinto, monto, salida, estado = 'CERRADO') {
  await pool.query(
    `INSERT INTO tickets(estacionamiento_id,codigo_qr,estado,fecha_entrada,fecha_salida,monto,metodo_pago)
     VALUES($1,$2,$3,$4::timestamptz - interval '1 hour',$4,$5,'EFECTIVO')`,
    [recinto, crypto.randomUUID(), estado, salida, monto]
  );
}

async function reserva(recinto, creado, estado = 'APROBADO') {
  await pool.query(
    `INSERT INTO payments(tipo,estacionamiento_id,buy_order,token,monto,estado,created_at) VALUES('RESERVA',$1,$2,$3,100,$4,$5)`,
    [recinto, ('R' + crypto.randomUUID().replace(/-/g, '')).slice(0, 26), crypto.randomUUID(), estado, creado]
  );
}

after(async () => {
  const filtro = `(SELECT id FROM estacionamientos WHERE nombre LIKE '${PREFIJO}%')`;
  await pool.query(`DELETE FROM payments WHERE estacionamiento_id IN ${filtro}`);
  await pool.query(`DELETE FROM tickets WHERE estacionamiento_id IN ${filtro}`);
  await pool.query(`DELETE FROM liquidaciones WHERE cliente_id IN (SELECT id FROM usuarios WHERE email LIKE '${PREFIJO}%')`);
  await pool.query(`DELETE FROM estacionamientos WHERE nombre LIKE '${PREFIJO}%'`);
  await pool.query(`DELETE FROM usuarios WHERE email LIKE '${PREFIJO}%'`);
  await pool.end();
});

describe('cálculo de la liquidación mensual', () => {
  test('rangoMes usa la hora de Chile y periodoAnterior da el mes previo', () => {
    const { inicio, fin } = rangoMes('2026-11');
    assert.equal(inicio.toISOString(), '2026-11-01T03:00:00.000Z');
    assert.equal(fin.toISOString(), '2026-12-01T03:00:00.000Z');
    assert.equal(periodoAnterior(new Date('2026-12-14T12:00:00Z')), '2026-11');
    assert.equal(periodoAnterior(new Date('2027-01-01T05:00:00Z')), '2026-12');
  });

  test('suma lo cobrado al salir y las reservas del mes, y descuenta las reservas del 20 %', async () => {
    const d = await crearDueno(2);
    await ticket(d.recintos[0], 10000, '2026-11-10 12:00-03');
    await ticket(d.recintos[1], 5000, '2026-11-20 12:00-03');
    for (let i = 0; i < 3; i++) await reserva(d.recintos[0], '2026-11-05 10:00-03');
    const l = await calcularLiquidacion(d.clienteId, '2026-11');
    assert.equal(l.cobrado_tickets, 15000);
    assert.equal(l.cantidad_tickets, 2);
    assert.equal(l.cobrado_reservas, 300);
    assert.equal(l.cantidad_reservas, 3);
    assert.equal(l.ingresos, 15300);
    assert.equal(l.porcentaje, 20);
    assert.equal(l.comision, 3060);
    assert.equal(l.saldo, 2760);
    assert.equal(l.estado, 'PENDIENTE');
    assert.equal(l.detalle.length, 2);
  });

  test('cuenta el ticket por la hora de Chile, no por la UTC', async () => {
    const d = await crearDueno(1);
    await ticket(d.recintos[0], 7000, '2026-11-30 23:30-03');
    assert.equal((await calcularLiquidacion(d.clienteId, '2026-11')).cobrado_tickets, 7000);
    assert.equal((await calcularLiquidacion(d.clienteId, '2026-12')).cobrado_tickets, 0);
  });

  test('no cuenta reservas reembolsadas ni tickets activos', async () => {
    const d = await crearDueno(1);
    await ticket(d.recintos[0], 4000, '2026-11-10 12:00-03', 'ACTIVO');
    await reserva(d.recintos[0], '2026-11-10 12:00-03', 'REEMBOLSADO');
    await reserva(d.recintos[0], '2026-11-10 12:00-03', 'REEMBOLSO_PENDIENTE');
    const l = await calcularLiquidacion(d.clienteId, '2026-11');
    assert.equal(l.ingresos, 0);
  });

  test('si las reservas superan la comisión queda a favor del dueño', async () => {
    const d = await crearDueno(1);
    for (let i = 0; i < 5; i++) await reserva(d.recintos[0], '2026-11-12 09:00-03');
    const l = await calcularLiquidacion(d.clienteId, '2026-11');
    assert.equal(l.comision, 100);
    assert.equal(l.saldo, -400);
    assert.equal(l.estado, 'A_FAVOR_DUENO');
  });

  test('con movimiento y saldo 0 no queda nada por pagar ni por transferir', async () => {
    const d = await crearDueno(1);
    // 400 cobrados + 100 de reserva = 500; 20 % = 100 = la reserva ya recaudada.
    await ticket(d.recintos[0], 400, '2026-11-10 12:00-03');
    await reserva(d.recintos[0], '2026-11-10 11:00-03');
    const l = await calcularLiquidacion(d.clienteId, '2026-11');
    assert.equal(l.saldo, 0);
    assert.equal(l.estado, 'PAGADA');
  });

  test('sin movimientos queda SIN_MOVIMIENTO', async () => {
    const d = await crearDueno(1);
    const l = await calcularLiquidacion(d.clienteId, '2026-11');
    assert.equal(l.estado, 'SIN_MOVIMIENTO');
    assert.equal(l.saldo, 0);
  });

  test('desde recorta los movimientos anteriores a la firma', async () => {
    const d = await crearDueno(1);
    await ticket(d.recintos[0], 9000, '2026-11-03 12:00-03');
    await ticket(d.recintos[0], 1000, '2026-11-25 12:00-03');
    const l = await calcularLiquidacion(d.clienteId, '2026-11', { desde: new Date('2026-11-15T00:00:00-03:00') });
    assert.equal(l.cobrado_tickets, 1000);
    assert.equal(new Date(l.desde).toISOString(), '2026-11-15T03:00:00.000Z');
  });
});
