import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { jiraConfigurado, leerConfigJira } from '../config/env.js';
import { construirIssue, clienteJira } from '../services/jira.service.js';

const REPORTE = {
  id: '11111111-1111-1111-1111-111111111111', rol: 'USUARIO', categoria: 'PAGO',
  asunto: 'No me cobró', detalle: 'Pagué con Webpay\ny no se liberó', referencia: 'ABC123',
  created_at: new Date('2026-12-16T15:00:00Z')
};
const CTX = { nombre: 'Ana Pérez', email: 'ana@demo.cl', estacionamiento: null };
const textos = adf => adf.content.flatMap(p => p.content || []).map(n => n.text);

describe('construirIssue', () => {
  test('conductor: resumen, etiquetas, proyecto y tipo', () => {
    const { fields } = construirIssue(REPORTE, CTX, { projectKey: 'SOP', issueType: 'Task' });
    assert.equal(fields.summary, '[Conductor] Pago — No me cobró');
    assert.deepEqual(fields.labels, ['estacionados', 'conductor', 'pago']);
    assert.deepEqual(fields.project, { key: 'SOP' });
    assert.deepEqual(fields.issuetype, { name: 'Task' });
  });

  test('dueño: prefijo y etiqueta sin ñ', () => {
    const { fields } = construirIssue({ ...REPORTE, rol: 'CLIENTE', categoria: 'ESTACIONAMIENTO' },
      { ...CTX, estacionamiento: { nombre: 'Recinto Centro', direccion: 'Calle 1' } });
    assert.match(fields.summary, /^\[Dueño\] Estacionamiento — /);
    assert.deepEqual(fields.labels, ['estacionados', 'dueno', 'estacionamiento']);
    assert.ok(textos(fields.description).some(t => t.includes('Recinto Centro')));
  });

  test('el resumen queda en una línea y con máximo 255 caracteres', () => {
    const { fields } = construirIssue({ ...REPORTE, asunto: 'a\nb\r\nc' + 'x'.repeat(400) }, CTX);
    assert.ok(!/[\r\n]/.test(fields.summary));
    assert.ok(fields.summary.length <= 255);
  });

  test('el detalle va como texto plano, un párrafo por línea, sin nodos vacíos', () => {
    const { fields } = construirIssue({ ...REPORTE, detalle: '<script>x</script>\n\nlinea2' }, CTX);
    const d = fields.description;
    assert.equal(d.type, 'doc');
    assert.equal(d.version, 1);
    assert.deepEqual(d.content[0].content[0], { type: 'text', text: '<script>x</script>' });
    assert.equal(d.content[1].content[0].text, 'linea2');
    for (const p of d.content) for (const n of p.content || []) assert.ok(n.text.length > 0);
    const todo = textos(d).join('\n');
    assert.ok(todo.includes('ana@demo.cl') && todo.includes('ABC123') && todo.includes(REPORTE.id));
  });
});

describe('clienteJira sin configuración', () => {
  test('crear y estado fallan sin llamar a la red', async () => {
    await assert.rejects(clienteJira.crear({}), /Jira no configurado/);
    await assert.rejects(clienteJira.estado('SOP-1'), /Jira no configurado/);
  });
});

describe('jiraConfigurado', () => {
  const completo = { baseUrl: 'https://x.atlassian.net', email: 'a@b.cl', apiToken: 't', projectKey: 'SOP', issueType: 'Task' };

  test('falso si falta cualquiera de las cuatro variables', () => {
    for (const k of ['baseUrl', 'email', 'apiToken', 'projectKey']) {
      assert.equal(jiraConfigurado({ jira: { ...completo, [k]: '' } }), false, k);
    }
  });

  test('verdadero con las cuatro', () => {
    assert.equal(jiraConfigurado({ jira: completo }), true);
  });

  test('issueType cae a Task y baseUrl pierde la barra final', () => {
    const c = leerConfigJira({ JIRA_BASE_URL: 'https://x.atlassian.net/', JIRA_EMAIL: 'a@b.cl', JIRA_API_TOKEN: 't', JIRA_PROJECT_KEY: 'SOP' });
    assert.equal(c.issueType, 'Task');
    assert.equal(c.baseUrl, 'https://x.atlassian.net');
  });
});
