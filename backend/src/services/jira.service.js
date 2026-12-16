import { env, jiraConfigurado } from '../config/env.js';

// Reportes de problemas → tickets (issues) de Jira Cloud, REST API v3.

const ROL = { USUARIO: { titulo: 'Conductor', etiqueta: 'conductor' }, CLIENTE: { titulo: 'Dueño', etiqueta: 'dueno' } };
export const CATEGORIAS = {
  PAGO: 'Pago',
  RESERVA: 'Reserva o ticket',
  CUENTA: 'Acceso a la cuenta',
  ESTACIONAMIENTO: 'Estacionamiento',
  OTRO: 'Otro'
};

const unaLinea = s => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

// ADF (Atlassian Document Format): el texto del usuario va siempre como nodo de texto, así que Jira
// nunca lo interpreta como marcado. ADF rechaza nodos de texto vacíos: las líneas en blanco se omiten.
function parrafo(texto) {
  return { type: 'paragraph', content: [{ type: 'text', text: texto }] };
}

function parrafos(texto) {
  return String(texto ?? '').split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim()).map(parrafo);
}

export function construirIssue(reporte, ctx, cfg = env.jira) {
  const rol = ROL[reporte.rol] || { titulo: reporte.rol, etiqueta: String(reporte.rol).toLowerCase() };
  const categoria = CATEGORIAS[reporte.categoria] || reporte.categoria;
  const summary = unaLinea(`[${rol.titulo}] ${categoria} — ${reporte.asunto}`).slice(0, 255);

  const datos = [
    `Reportado por: ${unaLinea(ctx.nombre) || 'Usuario eliminado'}`,
    `Correo: ${unaLinea(ctx.email) || '—'}`,
    `Rol: ${rol.titulo}${ctx.sinCuenta ? ' (sin cuenta, formulario público)' : ''}`
  ];
  if (reporte.referencia) datos.push(`Código del ticket o reserva: ${unaLinea(reporte.referencia)}`);
  if (ctx.estacionamiento) datos.push(`Estacionamiento: ${unaLinea(ctx.estacionamiento.nombre)} (${unaLinea(ctx.estacionamiento.direccion)})`);
  datos.push(`Reporte interno: ${reporte.id}`);
  datos.push(`Fecha: ${new Date(reporte.created_at).toISOString()}`);

  return {
    fields: {
      project: { key: cfg.projectKey },
      issuetype: { name: cfg.issueType },
      summary,
      labels: ['estacionados', rol.etiqueta, String(reporte.categoria).toLowerCase()],
      description: { type: 'doc', version: 1, content: [...parrafos(reporte.detalle), ...datos.map(parrafo)] }
    }
  };
}

async function llamar(metodo, ruta, cuerpo) {
  if (process.env.NODE_TEST_CONTEXT || !jiraConfigurado()) throw new Error('Jira no configurado');
  const { baseUrl, email, apiToken } = env.jira;
  const res = await fetch(`${baseUrl}${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    signal: AbortSignal.timeout(8000)
  });
  // Solo el código HTTP: el cuerpo de error de Jira puede repetir datos del reporte.
  if (!res.ok) throw new Error(`Jira respondió ${res.status}`);
  return res.json();
}

// Objeto (y no funciones sueltas) para que las pruebas reemplacen los métodos con mock.method.
export const clienteJira = {
  async crear(fields) {
    const r = await llamar('POST', '/rest/api/3/issue', fields);
    return { key: r.key };
  },
  async estado(key) {
    const r = await llamar('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?fields=status`);
    const s = r.fields?.status || {};
    return { nombre: s.name || null, categoria: s.statusCategory?.key || null };
  }
};
