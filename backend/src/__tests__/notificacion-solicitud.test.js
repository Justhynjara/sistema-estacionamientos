// Aviso por correo al postulante cuando soporte aprueba o rechaza su solicitud. No usa la base: solo
// arma y envía el correo, así que se prueba capturando el envío.
import { test, describe, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { transporteCorreo } from '../utils/mailer.js';
import { notificarRevision } from '../services/notificacionSolicitud.service.js';

const solicitud = {
  email: 'postulante@demo.cl',
  nombre_solicitante: 'Ana Pérez',
  nombre_establecimiento: 'Parking Centro'
};

function capturarCorreos(resultado = { messageId: 'test' }) {
  const enviados = [];
  mock.method(transporteCorreo, 'enviar', async msg => { enviados.push(msg); return resultado; });
  return enviados;
}

describe('aviso al postulante tras la revisión', () => {
  afterEach(() => mock.restoreAll());

  test('al aprobar, le escribe al postulante y le explica el siguiente paso', async () => {
    const correos = capturarCorreos();
    const r = await notificarRevision(solicitud, 'APROBADA', null);

    assert.equal(r, 'enviada');
    assert.equal(correos.length, 1);
    assert.equal(correos[0].to, 'postulante@demo.cl');
    assert.match(correos[0].subject, /aprobada/i);
    assert.match(correos[0].html, /Parking Centro/);
    assert.match(correos[0].html, /activar/i, 'anuncia el correo de activación de la cuenta');
  });

  test('al rechazar, incluye el motivo que escribió soporte', async () => {
    const correos = capturarCorreos();
    const r = await notificarRevision(solicitud, 'RECHAZADA', 'Las fotos no muestran el acceso');

    assert.equal(r, 'enviada');
    assert.match(correos[0].subject, /no fue aprobada/i);
    assert.match(correos[0].html, /Las fotos no muestran el acceso/);
  });

  test('el texto del postulante y de soporte se escapa: no se puede inyectar HTML en el correo', async () => {
    const correos = capturarCorreos();
    await notificarRevision(
      { ...solicitud, nombre_solicitante: '<b>Ana</b>', nombre_establecimiento: '<img src=x onerror=alert(1)>' },
      'RECHAZADA',
      '<a href="https://malo.example">clic</a>'
    );

    assert.doesNotMatch(correos[0].html, /<img|<a href="https:\/\/malo|<b>Ana/);
    assert.match(correos[0].html, /&lt;img/);
  });

  test('el asunto no lleva datos escritos por el postulante', async () => {
    const correos = capturarCorreos();
    await notificarRevision({ ...solicitud, nombre_establecimiento: 'X\r\nBcc: otro@demo.cl' }, 'APROBADA', null);

    assert.doesNotMatch(correos[0].subject, /Bcc|\r|\n/);
  });

  test('sin SMTP configurado devuelve "simulada"', async () => {
    capturarCorreos({ simulated: true });
    assert.equal(await notificarRevision(solicitud, 'APROBADA', null), 'simulada');
  });

  test('si el correo falla no lanza error: la revisión ya quedó guardada', async () => {
    mock.method(transporteCorreo, 'enviar', async () => { throw new Error('SMTP caído'); });
    assert.equal(await notificarRevision(solicitud, 'RECHAZADA', 'Motivo'), 'fallida');
  });
});
