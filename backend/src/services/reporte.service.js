import { pool } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../utils/mailer.js';
import { escapeHtml } from '../utils/html.js';
import { ErrorNegocio } from '../utils/errores.js';
import { registrarAuditoria } from './audit.service.js';
import { construirIssue, clienteJira, CATEGORIAS, cuerpoComentarioWeb, esRespuestaDeSoporte } from './jira.service.js';

// Reportes de problemas de conductores y dueños. Se guardan primero (nunca se pierden) y se envían a
// Jira en el momento o, si Jira falla o aún no está configurado, en el reintento periódico.

const ESTADO_POR_CATEGORIA = { new: 'RECIBIDO', indeterminate: 'EN_CURSO', done: 'RESUELTO' };
const CLAVE_JIRA = /^[A-Z][A-Z0-9_]*-\d+$/;

export async function crearReporte(usuario, datos) {
  let estacionamientoId = null;
  if (datos.estacionamientoId) {
    // Solo el dueño puede referir un estacionamiento, y únicamente uno propio.
    const propio = usuario.rol === 'CLIENTE' && (await pool.query(
      'SELECT 1 FROM estacionamientos WHERE id=$1 AND cliente_id=$2', [datos.estacionamientoId, usuario.id]
    )).rowCount > 0;
    if (!propio) throw new ErrorNegocio('Estacionamiento no válido');
    estacionamientoId = datos.estacionamientoId;
  }
  const r = await pool.query(
    `INSERT INTO reportes_soporte(usuario_id,rol,categoria,asunto,detalle,referencia,estacionamiento_id)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [usuario.id, usuario.rol, datos.categoria, datos.asunto, datos.detalle, datos.referencia || null, estacionamientoId]
  );
  const id = r.rows[0].id;
  // Sin el texto del reporte: la auditoría registra que existió, no su contenido.
  await registrarAuditoria(usuario.id, 'CREAR_REPORTE', 'reporte_soporte', id, { categoria: datos.categoria });

  try { await enviarReporte(id); }
  catch (err) { logger.error({ err, reporteId: id }, 'No se pudo enviar el reporte a Jira'); }

  const fila = (await pool.query('SELECT jira_key FROM reportes_soporte WHERE id=$1', [id])).rows[0];
  return { id, jiraKey: fila.jira_key, estado: 'RECIBIDO' };
}

// Conductores sin cuenta (la web no les pide registrarse). Se registra como rol USUARIO, sin
// usuario_id y con el contacto escrito en el formulario. No devuelve el id: no hay "Mis reportes".
export async function crearReportePublico(datos) {
  const r = await pool.query(
    `INSERT INTO reportes_soporte(usuario_id,rol,categoria,asunto,detalle,referencia,contacto_nombre,contacto_email)
     VALUES(NULL,'USUARIO',$1,$2,$3,$4,$5,$6) RETURNING id`,
    [datos.categoria, datos.asunto, datos.detalle, datos.referencia || null, datos.nombre, datos.email]
  );
  const id = r.rows[0].id;
  await registrarAuditoria(null, 'CREAR_REPORTE_PUBLICO', 'reporte_soporte', id, { categoria: datos.categoria });

  try { await enviarReporte(id); }
  catch (err) { logger.error({ err, reporteId: id }, 'No se pudo enviar el reporte a Jira'); }

  const fila = (await pool.query('SELECT jira_key FROM reportes_soporte WHERE id=$1', [id])).rows[0];
  return { jiraKey: fila.jira_key, estado: 'RECIBIDO' };
}

// Envía un reporte PENDIENTE a Jira. La fila queda bloqueada mientras dura la llamada, y otro envío
// simultáneo (el reintento periódico, otra instancia) la salta: un reporte nunca crea dos tickets.
// Devuelve true si este llamado creó el ticket.
export async function enviarReporte(id) {
  const client = await pool.connect();
  let enviado = null;
  try {
    await client.query('BEGIN');
    const r = await client.query(
      `SELECT rs.*, u.nombre AS u_nombre, u.email AS u_email, e.nombre AS e_nombre, e.direccion AS e_direccion
         FROM reportes_soporte rs
         LEFT JOIN usuarios u ON u.id = rs.usuario_id
         LEFT JOIN estacionamientos e ON e.id = rs.estacionamiento_id
        WHERE rs.id=$1 AND rs.envio='PENDIENTE'
        FOR UPDATE OF rs SKIP LOCKED`, [id]);
    if (!r.rowCount) { await client.query('ROLLBACK'); return false; }
    const rep = r.rows[0];
    // Con sesión: datos de la cuenta. Sin cuenta: lo escrito en el formulario público.
    const sinCuenta = !rep.usuario_id && Boolean(rep.contacto_email);
    const ctx = {
      nombre: rep.u_nombre || rep.contacto_nombre, email: rep.u_email || rep.contacto_email, sinCuenta,
      estacionamiento: rep.e_nombre ? { nombre: rep.e_nombre, direccion: rep.e_direccion } : null
    };
    try {
      const { key } = await clienteJira.crear(construirIssue(rep, ctx));
      await client.query(
        `UPDATE reportes_soporte SET jira_key=$2, envio='ENVIADO', ultimo_error=NULL, updated_at=NOW() WHERE id=$1`, [id, key]);
      // Sin cuenta el correo no está verificado: el mensaje no lleva el nombre escrito en el formulario.
      enviado = { key, email: ctx.email, nombre: sinCuenta ? null : ctx.nombre, categoria: rep.categoria, sinCuenta, rol: rep.rol };
    } catch (err) {
      await client.query(
        `UPDATE reportes_soporte SET intentos=intentos+1, ultimo_error=$2, updated_at=NOW() WHERE id=$1`,
        [id, String(err?.message || err).slice(0, 300)]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (enviado?.email) {
    try { await enviarConfirmacion(enviado); }
    catch (err) { logger.error({ err, reporteId: id }, 'No se pudo enviar la confirmación del reporte'); }
  }
  return Boolean(enviado);
}

async function enviarConfirmacion({ key, email, nombre, categoria, sinCuenta, rol }) {
  // El asunto no lleva texto del usuario; la clave de Jira se valida por si acaso.
  const clave = CLAVE_JIRA.test(key) ? key : '';
  await sendMail({
    to: email,
    subject: clave ? `Recibimos tu reporte ${clave}` : 'Recibimos tu reporte',
    html: `<p>${nombre ? `Hola ${escapeHtml(nombre)},` : 'Hola,'}</p>
<p>Recibimos tu reporte${clave ? ` <strong>${escapeHtml(clave)}</strong>` : ''} (${escapeHtml(CATEGORIAS[categoria] || categoria)}). Nuestro equipo de soporte lo revisará y te contactará si necesita más información.</p>
${sinCuenta ? '' : rol === 'CLIENTE' ? `<p>Puedes ver su estado y la conversación con soporte en la pestaña «Soporte» de tu panel en <a href="${escapeHtml(env.frontendUrl)}">${escapeHtml(env.frontendUrl)}</a>.</p>` : `<p>Puedes ver su estado en «Reportar un problema» → «Mis reportes» en <a href="${escapeHtml(env.frontendUrl)}">${escapeHtml(env.frontendUrl)}</a>.</p>`}
<p>Equipo Estacionados</p>`
  });
}

// Reenvía pendientes, los más antiguos primero. Tras cada fallo espera intentos² minutos
// (1, 4, 9, ... ) para no insistir contra un Jira caído.
export async function enviarPendientes(limite = 20) {
  const r = await pool.query(
    `SELECT id FROM reportes_soporte
      WHERE envio='PENDIENTE' AND updated_at <= NOW() - make_interval(mins => intentos * intentos)
      ORDER BY created_at LIMIT $1`, [limite]);
  for (const { id } of r.rows) {
    try { await enviarReporte(id); }
    catch (err) { logger.error({ err, reporteId: id }, 'Reintento de reporte falló'); }
  }
  // Mensajes de las conversaciones (incluye los escritos antes de que el ticket llegara a Jira).
  await enviarMensajesPendientes(limite);
}

export async function actualizarEstados() {
  const r = await pool.query(
    `SELECT rs.id, rs.jira_key, u.email, u.nombre FROM reportes_soporte rs LEFT JOIN usuarios u ON u.id=rs.usuario_id
      WHERE rs.envio='ENVIADO' AND rs.created_at > NOW() - INTERVAL '30 days' ORDER BY rs.created_at DESC LIMIT 200`);
  for (const rep of r.rows) {
    try {
      const { nombre, categoria } = await clienteJira.estado(rep.jira_key);
      await pool.query(
        `UPDATE reportes_soporte SET jira_estado=$2, jira_estado_categoria=$3, updated_at=NOW() WHERE id=$1`,
        [rep.id, nombre ? String(nombre).slice(0, 60) : null, categoria ? String(categoria).slice(0, 20) : null]);
    } catch (err) {
      logger.warn({ err: String(err?.message || err), reporteId: rep.id }, 'No se pudo consultar el estado en Jira');
    }
    // Respuestas nuevas del equipo: se guardan y se avisa por correo (una vez por cada tanda nueva).
    try {
      const nuevas = await sincronizarMensajes(rep);
      if (nuevas > 0 && rep.email) await avisarRespuesta(rep);
    } catch (err) {
      logger.warn({ err: String(err?.message || err), reporteId: rep.id }, 'No se pudieron traer las respuestas de Jira');
    }
  }
}

// ---- Conversación de la solicitud ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUTOR_WEB = { CLIENTE: 'Dueño', USUARIO: 'Conductor' };

// Solo el dueño de la solicitud la ve: un id ajeno o inválido responde igual que uno inexistente.
async function reportePropio(usuarioId, id) {
  if (!UUID.test(String(id))) return null;
  const r = await pool.query('SELECT * FROM reportes_soporte WHERE id=$1 AND usuario_id=$2', [id, usuarioId]);
  return r.rows[0] || null;
}

// Trae de Jira las respuestas del equipo (sin notas internas ni los mensajes que subió la web) y
// guarda las que falten. Devuelve cuántas son nuevas.
export async function sincronizarMensajes(rep) {
  if (!rep.jira_key) return 0;
  let nuevas = 0;
  for (const c of await clienteJira.comentarios(rep.jira_key)) {
    if (!esRespuestaDeSoporte(c.texto)) continue;
    const creado = c.creado && !Number.isNaN(Date.parse(c.creado)) ? c.creado : new Date().toISOString();
    const ins = await pool.query(
      `INSERT INTO reportes_mensajes(reporte_id,autor,texto,jira_comment_id,created_at)
       VALUES($1,'SOPORTE',$2,$3,$4) ON CONFLICT (reporte_id,jira_comment_id) DO NOTHING RETURNING id`,
      [rep.id, String(c.texto).trim().slice(0, 4000), String(c.id).slice(0, 40), creado]);
    nuevas += ins.rowCount;
  }
  return nuevas;
}

export async function verReporte(usuarioId, id) {
  const rep = await reportePropio(usuarioId, id);
  if (!rep) return null;
  // Si Jira no responde, igual se muestra lo que ya está guardado.
  try { await sincronizarMensajes(rep); }
  catch (err) { logger.warn({ err: String(err?.message || err), reporteId: rep.id }, 'No se pudieron traer las respuestas de Jira'); }
  const m = await pool.query(
    'SELECT autor, texto, created_at FROM reportes_mensajes WHERE reporte_id=$1 ORDER BY created_at, id', [rep.id]);
  return {
    id: rep.id,
    categoria: rep.categoria,
    asunto: rep.asunto,
    detalle: rep.detalle,
    jiraKey: rep.jira_key,
    estado: rep.jira_key ? (ESTADO_POR_CATEGORIA[rep.jira_estado_categoria] || 'RECIBIDO') : 'RECIBIDO',
    createdAt: rep.created_at,
    mensajes: m.rows.map(x => ({ autor: x.autor, texto: x.texto, createdAt: x.created_at }))
  };
}

// Respuesta del usuario: se guarda primero (nunca se pierde) y se sube a Jira como comentario, en el
// momento o en el reintento periódico.
export async function responderReporte(usuario, id, texto) {
  const rep = await reportePropio(usuario.id, id);
  if (!rep) return null;
  const r = await pool.query(
    `INSERT INTO reportes_mensajes(reporte_id,autor,texto,envio) VALUES($1,'USUARIO',$2,'PENDIENTE') RETURNING id, created_at`,
    [rep.id, texto]);
  await registrarAuditoria(usuario.id, 'RESPONDER_REPORTE', 'reporte_soporte', rep.id, {});
  try { await enviarMensaje(r.rows[0].id); }
  catch (err) { logger.error({ err, reporteId: rep.id }, 'No se pudo subir el mensaje a Jira'); }
  return { id: r.rows[0].id, autor: 'USUARIO', texto, createdAt: r.rows[0].created_at };
}

// Sube un mensaje PENDIENTE como comentario. Bloquea la fila: dos envíos simultáneos no lo duplican.
async function enviarMensaje(id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(
      `SELECT m.id, m.texto, rs.jira_key, rs.rol FROM reportes_mensajes m JOIN reportes_soporte rs ON rs.id=m.reporte_id
        WHERE m.id=$1 AND m.envio='PENDIENTE' AND rs.jira_key IS NOT NULL
        FOR UPDATE OF m SKIP LOCKED`, [id]);
    if (!r.rowCount) { await client.query('ROLLBACK'); return false; }
    const m = r.rows[0];
    try {
      const { id: comentario } = await clienteJira.comentar(m.jira_key, cuerpoComentarioWeb(AUTOR_WEB[m.rol] || m.rol, m.texto));
      await client.query(`UPDATE reportes_mensajes SET envio='ENVIADO', jira_comment_id=$2 WHERE id=$1`, [id, String(comentario).slice(0, 40)]);
    } catch (err) {
      await client.query('UPDATE reportes_mensajes SET intentos=intentos+1 WHERE id=$1', [id]);
      logger.warn({ err: String(err?.message || err), mensajeId: id }, 'Jira no recibió el mensaje; se reintentará');
    }
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function enviarMensajesPendientes(limite = 20) {
  const r = await pool.query(
    `SELECT m.id FROM reportes_mensajes m JOIN reportes_soporte rs ON rs.id=m.reporte_id
      WHERE m.envio='PENDIENTE' AND rs.jira_key IS NOT NULL AND m.intentos < 50
      ORDER BY m.created_at LIMIT $1`, [limite]);
  for (const { id } of r.rows) {
    try { await enviarMensaje(id); }
    catch (err) { logger.error({ err, mensajeId: id }, 'Reintento de mensaje falló'); }
  }
}

// Aviso por correo de una respuesta nueva. No incluye el texto: se lee con sesión en el panel.
async function avisarRespuesta({ jira_key: key, email, nombre }) {
  const clave = CLAVE_JIRA.test(key || '') ? key : '';
  await sendMail({
    to: email,
    subject: clave ? `Soporte respondió tu solicitud ${clave}` : 'Soporte respondió tu solicitud',
    html: `<p>${nombre ? `Hola ${escapeHtml(nombre)},` : 'Hola,'}</p>
<p>Nuestro equipo de soporte respondió tu solicitud${clave ? ` <strong>${escapeHtml(clave)}</strong>` : ''}. Puedes leer la respuesta y contestar en la pestaña «Soporte» de tu panel en <a href="${escapeHtml(env.frontendUrl)}">${escapeHtml(env.frontendUrl)}</a>.</p>
<p>Equipo Estacionados</p>`
  });
}

export async function misReportes(usuarioId) {
  const r = await pool.query(
    `SELECT id, categoria, asunto, jira_key, jira_estado_categoria, created_at
       FROM reportes_soporte WHERE usuario_id=$1 ORDER BY created_at DESC LIMIT 50`, [usuarioId]);
  return r.rows.map(x => ({
    id: x.id,
    categoria: x.categoria,
    asunto: x.asunto,
    jiraKey: x.jira_key,
    estado: x.jira_key ? (ESTADO_POR_CATEGORIA[x.jira_estado_categoria] || 'RECIBIDO') : 'RECIBIDO',
    createdAt: x.created_at
  }));
}

export function iniciarProcesoReportes(log = logger) {
  if (process.env.NODE_TEST_CONTEXT) return;
  const correr = () => enviarPendientes().then(actualizarEstados)
    .catch(err => log.error({ err }, 'Proceso de reportes falló'));
  setInterval(correr, 10 * 60000).unref();
}
