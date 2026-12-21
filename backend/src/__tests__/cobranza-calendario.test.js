import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hoyChile, sumarDias, diasEntre, etapaCobranza, enPreaviso, PLAZO_PAGO_DIAS } from '../services/cobranza.service.js';

describe('cobranza: calendario', () => {
  test('el plazo de pago es de 10 días (cláusula séptima del contrato)', () => {
    assert.equal(PLAZO_PAGO_DIAS, 10);
  });

  test('etapa según los días respecto del vencimiento', () => {
    const vence = '2027-02-11';
    const casos = {
      '2027-02-07': null,
      '2027-02-08': 'VENCE_PRONTO',
      '2027-02-10': 'VENCE_PRONTO',
      '2027-02-11': 'VENCIMIENTO',
      '2027-02-20': 'VENCIMIENTO',
      '2027-02-21': 'AVISO_SUSPENSION',
      '2027-02-26': 'AVISO_SUSPENSION',
      '2027-02-27': 'SUSPENDER',
      '2027-03-15': 'SUSPENDER'
    };
    for (const [hoy, etapa] of Object.entries(casos)) assert.equal(etapaCobranza(vence, hoy), etapa, hoy);
  });

  test('preaviso en los últimos 3 días del mes, también en febrero y en diciembre', () => {
    for (const d of ['2026-12-29', '2026-12-30', '2026-12-31', '2027-02-26', '2027-02-27', '2027-02-28']) assert.equal(enPreaviso(d), true, d);
    for (const d of ['2026-12-28', '2027-01-01', '2027-02-25']) assert.equal(enPreaviso(d), false, d);
  });

  test('fechas: sumar días cruza el año y hoy se calcula en hora de Chile', () => {
    assert.equal(sumarDias('2026-12-25', 10), '2027-01-04');
    assert.equal(diasEntre('2027-02-11', '2027-02-27'), 16);
    assert.equal(diasEntre('2027-02-11', '2027-02-08'), -3);
    assert.equal(hoyChile(new Date('2027-01-01T02:30:00Z')), '2026-12-31');
  });
});
