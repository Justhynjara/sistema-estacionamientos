// Turno de tráfico de la demo (scripts/demo/turno.mjs): cada auto se queda entre 15 y 35 minutos
// y se cobra en efectivo o con tarjeta. Las reglas son puras: no tocan la base ni la red.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { duracionObjetivo, metodoDePago, debeSalir } from '../../scripts/demo/lib.mjs';

describe('turno de tráfico de la demo', () => {
  const codigos = Array.from({ length: 500 }, (_, i) => `qr-${i}-${i * 7919}`);

  test('cada auto se queda entre 15 y 35 minutos, siempre lo mismo para el mismo ticket', () => {
    const mins = codigos.map(duracionObjetivo);
    assert.ok(mins.every(m => Number.isInteger(m) && m >= 15 && m <= 35));
    assert.ok(Math.min(...mins) <= 17 && Math.max(...mins) >= 33, 'usa todo el rango');
    assert.equal(duracionObjetivo('abc'), duracionObjetivo('abc'));
  });

  test('se cobra en efectivo o con tarjeta (débito o crédito), y aparecen los tres', () => {
    const metodos = new Set(codigos.map(metodoDePago));
    assert.deepEqual([...metodos].sort(), ['CREDITO', 'DEBITO', 'EFECTIVO']);
  });

  test('un auto sale solo cuando cumplió su tiempo, y nunca una reserva', () => {
    const entrada = new Date('2026-12-19T15:00:00Z');
    const t = { codigo_qr: 'qr-1', estado: 'ACTIVO', fecha_entrada: entrada.toISOString() };
    const min = duracionObjetivo('qr-1');
    assert.equal(debeSalir(t, entrada.getTime() + (min - 1) * 60_000), false);
    assert.equal(debeSalir(t, entrada.getTime() + min * 60_000), true);
    assert.equal(debeSalir({ ...t, estado: 'RESERVADO' }, entrada.getTime() + 3600_000), false);
  });
});

import { ARRIENDOS_DEMO, arriendoAPedido, debeEntrarMensual } from '../../scripts/demo/lib.mjs';
import { esPatenteValida } from '../validation/common.schema.js';

describe('arriendos mensuales de la demo', () => {
  test('hay tres clientes mensuales con patentes chilenas válidas y distintas', () => {
    assert.equal(ARRIENDOS_DEMO.length, 3);
    const patentes = ARRIENDOS_DEMO.flatMap(a => [a.patente, a.patente2].filter(Boolean));
    assert.ok(patentes.every(esPatenteValida), patentes.join(','));
    assert.equal(new Set(patentes).size, patentes.length);
    assert.ok(ARRIENDOS_DEMO.every(a => a.cliente_nombre.length >= 2 && a.valor_mensual >= 1000));
  });

  test('el pedido de creación usa el estacionamiento dado y pago por transferencia', () => {
    const p = arriendoAPedido(ARRIENDOS_DEMO[0], 'est-1');
    assert.equal(p.estacionamiento_id, 'est-1');
    assert.equal(p.metodo_pago, 'TRANSFERENCIA');
    assert.equal(p.patente, ARRIENDOS_DEMO[0].patente);
    assert.equal(p.patente2, ARRIENDOS_DEMO[0].patente2 || '');
  });

  test('el auto mensual entra solo si su arriendo está vigente y no está ya dentro', () => {
    const a = { vigente: true, patente: 'KR4521', estado: 'ACTIVO' };
    assert.equal(debeEntrarMensual(a, [], () => 0), true);
    assert.equal(debeEntrarMensual(a, [{ patente: 'KR4521' }], () => 0), false);
    assert.equal(debeEntrarMensual({ ...a, vigente: false }, [], () => 0), false);
    assert.equal(debeEntrarMensual(a, [], () => 0.99), false, 'con azar alto no entra en este minuto');
  });
});

import { filaCierre, tablaCierre } from '../../scripts/demo/lib.mjs';

describe('reporte de cierre de la demo', () => {
  const dash = { totalTickets: 12, cobros: 10, totalCobrado: 15400, cobradoPorMetodo: { EFECTIVO: 6000, DEBITO: 7400, CREDITO: 2000 },
    tickets: [{ estado: 'CERRADO', metodo_pago: 'MENSUAL' }, { estado: 'CERRADO', metodo_pago: 'EFECTIVO' }] };

  test('cada estacionamiento suma lo cobrado por medio de pago y cuenta las salidas mensuales', () => {
    assert.deepEqual(filaCierre('Parking Yungay', dash),
      { nombre: 'Parking Yungay', entradas: 12, cobros: 10, efectivo: 6000, debito: 7400, credito: 2000, mensual: 1, total: 15400 });
  });

  test('la tabla en pesos chilenos lista cada estacionamiento y el total del día, de mayor a menor', () => {
    const md = tablaCierre([filaCierre('B', { ...dash, totalCobrado: 100, cobradoPorMetodo: { EFECTIVO: 100, DEBITO: 0, CREDITO: 0 } }), filaCierre('A', dash)]);
    const filas = md.split('\n');
    assert.match(filas[0], /Estacionamiento/);
    assert.match(filas[2], /^\| A \|/);
    assert.match(md, /\$15\.400/);
    assert.match(filas.at(-1), /\*\*Total\*\*.*\$15\.500/);
  });
});
