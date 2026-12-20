// Conversación de un ticket de soporte: los comentarios de Jira (formato ADF) se muestran en el panel
// como texto. Las notas internas del equipo («[interno] ...») y los mensajes que la propia web subió
// (los del dueño o conductor) no se muestran como respuestas de soporte. Funciones puras: sin red ni base.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { textoDeAdf, cuerpoComentarioWeb, esRespuestaDeSoporte, PREFIJO_MENSAJE_WEB } from '../services/jira.service.js';

const adf = (...parrafos) => ({ type: 'doc', version: 1, content: parrafos.map(p => ({ type: 'paragraph', content: p })) });
const txt = text => ({ type: 'text', text });

describe('comentarios de Jira en la conversación', () => {
  test('convierte ADF a texto: un párrafo por línea, saltos de línea y menciones', () => {
    const doc = adf([txt('Hola Manuel,')], [txt('Revisamos el cobro '), { type: 'hardBreak' }, txt('y ya está corregido.')],
      [{ type: 'mention', attrs: { text: '@Soporte' } }, txt(' queda atento.')]);
    assert.equal(textoDeAdf(doc), 'Hola Manuel,\nRevisamos el cobro \ny ya está corregido.\n@Soporte queda atento.');
  });

  test('texto vacío o ADF inesperado no rompe', () => {
    assert.equal(textoDeAdf(null), '');
    assert.equal(textoDeAdf({ type: 'doc', content: [{ type: 'rule' }] }), '');
    assert.equal(textoDeAdf('texto plano'), 'texto plano');
  });

  test('el mensaje que sube la web va como texto (nunca como marcado) y con el prefijo que lo identifica', () => {
    const cuerpo = cuerpoComentarioWeb('Dueño', 'Gracias.\n\n*negrita* [enlace](http://x)');
    assert.equal(cuerpo.body.type, 'doc');
    const textos = cuerpo.body.content.map(p => p.content.map(n => { assert.equal(n.type, 'text'); return n.text; }).join(''));
    assert.equal(textos[0], `${PREFIJO_MENSAJE_WEB} (Dueño):`);
    assert.deepEqual(textos.slice(1), ['Gracias.', '*negrita* [enlace](http://x)']);
  });

  test('solo cuentan como respuesta de soporte los comentarios del equipo que no son notas internas', () => {
    assert.equal(esRespuestaDeSoporte('Hola, ya lo revisamos.'), true);
    assert.equal(esRespuestaDeSoporte('[interno] revisar con contabilidad'), false);
    assert.equal(esRespuestaDeSoporte('  [Interno] nota'), false);
    assert.equal(esRespuestaDeSoporte(`${PREFIJO_MENSAJE_WEB} (Dueño):\nGracias`), false);
    assert.equal(esRespuestaDeSoporte('   '), false);
  });
});
