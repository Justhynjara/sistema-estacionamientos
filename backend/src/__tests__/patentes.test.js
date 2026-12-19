// Formatos de patente chilena: autos de 6 caracteres (AB1234 antigua, BBCD12 nueva) y motos de 5
// (AB123 antigua, BCD12 nueva). Se guardan sin separadores y en mayúsculas.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { esPatenteValida, normalizarPatente, tipoVehiculo } from '../validation/common.schema.js';

describe('patentes chilenas', () => {
  test('acepta autos (6) y motos (5) en sus dos formatos', () => {
    for (const p of ['AB1234', 'BBCD12', 'AB123', 'BCD12']) assert.ok(esPatenteValida(p), p);
  });

  test('rechaza largos y mezclas que no existen', () => {
    for (const p of ['A1234', 'AB12345', 'ABC123', 'ABCDE1', 'ABCD123', '123456', 'AB12C3', 'ABCDEFGH', 'AB12', '']) {
      assert.equal(esPatenteValida(p), false, p);
    }
  });

  test('normaliza separadores antes de validar', () => {
    assert.ok(esPatenteValida(normalizarPatente('bb-cd·12')));
    assert.ok(esPatenteValida(normalizarPatente('ab 123')));
  });

  test('distingue auto de moto por el largo', () => {
    assert.equal(tipoVehiculo('AB1234'), 'AUTO');
    assert.equal(tipoVehiculo('BCD12'), 'MOTO');
    assert.equal(tipoVehiculo('ABC123'), null);
  });
});
