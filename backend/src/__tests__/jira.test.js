import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { jiraConfigurado, leerConfigJira } from '../config/env.js';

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
