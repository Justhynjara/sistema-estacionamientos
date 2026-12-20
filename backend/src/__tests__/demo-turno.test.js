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

import { filaCierre } from '../../scripts/demo/lib.mjs';

describe('reporte de cierre de la demo', () => {
  const dash = { totalTickets: 12, cobros: 10, totalCobrado: 15400, cobradoPorMetodo: { EFECTIVO: 6000, DEBITO: 7400, CREDITO: 2000 },
    tickets: [{ estado: 'CERRADO', metodo_pago: 'MENSUAL' }, { estado: 'CERRADO', metodo_pago: 'EFECTIVO' }] };

  test('cada estacionamiento suma lo cobrado por medio de pago y cuenta las salidas mensuales', () => {
    assert.deepEqual(filaCierre('Parking Yungay', dash),
      { nombre: 'Parking Yungay', entradas: 12, cobros: 10, efectivo: 6000, debito: 7400, credito: 2000, mensual: 1, total: 15400 });
  });

});

import { htmlCierre } from '../../scripts/demo/lib.mjs';

describe('correo del cierre de la demo', () => {
  const f = { nombre: 'Parking <Prat>', entradas: 4, cobros: 4, efectivo: 2664, debito: 936, credito: 960, mensual: 1, total: 4560 };
  test('arma una tabla HTML con cada estacionamiento, el total y las pruebas del día, escapando los nombres', () => {
    const html = htmlCierre([f], [{ proceso: 'CI', corridas: 20, correctas: 19, fallas: 1 }], { fecha: '19-12-2026', cerrados: 2, errores: 0 });
    assert.match(html, /Parking &lt;Prat&gt;/);
    assert.doesNotMatch(html, /<Prat>/);
    assert.match(html, /\$4\.560/);
    assert.match(html, /Total/);
    assert.match(html, /CI<\/td><td[^>]*>20<\/td><td[^>]*>19<\/td><td[^>]*>1</);
    assert.match(html, /19-12-2026/);
  });
});

describe('destino del turno (demo o presentación en producción)', async () => {
  const { destinoTurno, API_DEMO, API_PRODUCCION } = await import('../../scripts/demo/lib.mjs');

  test('sin cuenta de presentación, el turno corre en la demo con las cuentas derivadas de la semilla', () => {
    assert.deepEqual(destinoTurno({ DEMO_SEMILLA: 'x'.repeat(20) }), { modo: 'demo', api: API_DEMO });
  });

  test('con correo y clave de presentación, corre en producción con esa única cuenta', () => {
    const d = destinoTurno({ TRAFICO_EMAIL: 'manuel@ejemplo.cl', TRAFICO_PASSWORD: 'secreta-larga' });
    assert.equal(d.modo, 'presentacion');
    assert.equal(d.api, API_PRODUCCION);
    assert.deepEqual(d.cuentas, [{ email: 'manuel@ejemplo.cl', password: 'secreta-larga' }]);
  });

  test('si falta el correo o la clave de presentación, o la semilla en la demo, se detiene con un error claro', () => {
    assert.throws(() => destinoTurno({ TRAFICO_EMAIL: 'manuel@ejemplo.cl' }), /TRAFICO_PASSWORD/);
    assert.throws(() => destinoTurno({ TRAFICO_PASSWORD: 'x' }), /TRAFICO_EMAIL/);
    assert.throws(() => destinoTurno({}), /DEMO_SEMILLA/);
  });
});

import { planCierre } from '../../scripts/demo/lib.mjs';

describe('cierre de la demo sin secretos de correo', () => {
  const correo = { SMTP_HOST: 'smtp.x', SMTP_USER: 'u', SMTP_PASS: 'p', REPORTE_PARA: 'r@x' };

  test('sin DEMO_SEMILLA no puede cobrar: es un error', () => {
    assert.deepEqual(planCierre(correo), { error: 'Falta el secreto DEMO_SEMILLA.' });
  });

  test('con la semilla y el correo completo, cobra y envía el reporte', () => {
    assert.deepEqual(planCierre({ DEMO_SEMILLA: 's', ...correo }), { enviarCorreo: true, faltanCorreo: [] });
  });

  test('si faltan secretos del correo, igual cobra y solo omite el correo', () => {
    assert.deepEqual(planCierre({ DEMO_SEMILLA: 's', SMTP_HOST: 'smtp.x' }),
      { enviarCorreo: false, faltanCorreo: ['SMTP_USER', 'SMTP_PASS', 'REPORTE_PARA'] });
  });
});
