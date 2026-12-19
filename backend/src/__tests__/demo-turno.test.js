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
