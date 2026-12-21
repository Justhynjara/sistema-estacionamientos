import { pool } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../utils/mailer.js';
import { escapeHtml } from '../utils/html.js';
import { registrarAuditoria } from './audit.service.js';
import { calcularLiquidacion, periodoActual, nombreMes } from './liquidacion.service.js';

// Cobranza de las liquidaciones mensuales (cláusula séptima del contrato de operador): el dueño paga
// dentro de 10 días desde que recibe la liquidación; si el atraso supera 15 días se suspenden sus
// estacionamientos, siempre con un aviso previo de 5 días. Las fechas se cuentan en días de Chile.

export const PLAZO_PAGO_DIAS = 10;
export const DIAS_AVISO_PREVIO = 5;
export const ATRASO_SUSPENSION_DIAS = 16; // atraso que "supera los 15 días"
const ZONA = 'America/Santiago';

// Fecha de hoy en Chile como 'AAAA-MM-DD'.
export function hoyChile(ahora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);
}

const aUtc = fecha => { const [a, m, d] = fecha.split('-').map(Number); return Date.UTC(a, m - 1, d); };
const aFecha = ms => new Date(ms).toISOString().slice(0, 10);

export const sumarDias = (fecha, n) => aFecha(aUtc(fecha) + n * 86400000);
export const diasEntre = (desde, hasta) => Math.round((aUtc(hasta) - aUtc(desde)) / 86400000);

// En qué etapa está una liquidación pendiente que vence el día `venceEn`, mirada el día `hoy`.
export function etapaCobranza(venceEn, hoy) {
  const d = diasEntre(venceEn, hoy);
  if (d < -3) return null;
  if (d < 0) return 'VENCE_PRONTO';
  if (d < PLAZO_PAGO_DIAS) return 'VENCIMIENTO';
  if (d < ATRASO_SUSPENSION_DIAS) return 'AVISO_SUSPENSION';
  return 'SUSPENDER';
}

// Últimos 3 días del mes: se avisa que la liquidación llega el día 1.
export const enPreaviso = hoy => {
  const manana3 = sumarDias(hoy, 3);
  return manana3.slice(0, 7) !== hoy.slice(0, 7);
};

// ---------------------------------------------------------------------------------------------
// Avisos y suspensión. Corre en el barrido horario de liquidaciones. Cada aviso se registra una sola
// vez por dueño, mes y tipo (UNIQUE en avisos_cobro): el que logra insertarlo es el que escribe el
// correo, así dos barridos en paralelo no duplican nada. Al dueño desactivado no se le escribe.
const clp = n => '$' + Math.round(Math.abs(Number(n))).toLocaleString('es-CL');
const fechaLarga = f => new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${f}T12:00:00Z`));

// Registra el aviso; true si es nuevo (y por lo tanto hay que avisar).
async function registrarAviso(clienteId, periodo, tipo, ahora) {
  const r = await pool.query(
    `INSERT INTO avisos_cobro(cliente_id,periodo,tipo,creado_en) VALUES($1,$2,$3,$4)
     ON CONFLICT (cliente_id,periodo,tipo) DO NOTHING RETURNING id`, [clienteId, periodo, tipo, ahora]);
  return r.rowCount === 1;
}

function correoCobro(tipo, { mes, saldo, venceEn, hoy }) {
  const vence = venceEn ? fechaLarga(venceEn) : '';
  switch (tipo) {
    case 'PREAVISO':
      return { asunto: `Tu liquidación de ${mes} estará lista el día 1`,
        cuerpo: `<p>El día 1 recibirás tu liquidación de ${mes}. Con lo registrado hasta hoy, la comisión estimada a pagar es de <strong>${clp(saldo)}</strong>.</p><p>Tendrás ${PLAZO_PAGO_DIAS} días para pagarla con Webpay desde tu panel.</p>` };
    case 'VENCE_PRONTO': {
      const dias = diasEntre(hoy, venceEn);
      return { asunto: `Tu liquidación de ${mes} vence en ${dias} día${dias === 1 ? '' : 's'}`,
        cuerpo: `<p>Tu liquidación de ${mes} por <strong>${clp(saldo)}</strong> vence el ${vence}.</p>` };
    }
    case 'VENCIMIENTO':
      return { asunto: `Tu liquidación de ${mes} venció`,
        cuerpo: `<p>Tu liquidación de ${mes} por <strong>${clp(saldo)}</strong> venció el ${vence} y sigue pendiente.</p>` };
    case 'AVISO_SUSPENSION': {
      const suspende = fechaLarga(sumarDias(hoy, DIAS_AVISO_PREVIO));
      return { asunto: `Aviso: suspenderemos tus estacionamientos si no pagas tu liquidación de ${mes}`,
        cuerpo: `<p>Tu liquidación de ${mes} por <strong>${clp(saldo)}</strong> está atrasada desde el ${vence}.</p><p>Si no se paga, el ${suspende} tus estacionamientos dejarán de aparecer en el mapa y no podrán emitir tickets, como indica la cláusula séptima del contrato.</p>` };
    }
    case 'SUSPENDIDO':
      return { asunto: `Tus estacionamientos fueron suspendidos por la liquidación de ${mes}`,
        cuerpo: `<p>Como la liquidación de ${mes} por <strong>${clp(saldo)}</strong> sigue sin pagarse, tus estacionamientos quedaron suspendidos: no aparecen en el mapa ni emiten tickets. Los autos que ya estaban adentro se pueden cobrar.</p><p>Al pagar se reactivan de inmediato.</p>` };
    default: return null;
  }
}

async function avisar(dueno, tipo, datos) {
  if (!dueno.activo) return;
  const c = correoCobro(tipo, datos);
  const enlace = `${env.frontendUrl}/?panel=pagos`;
  await sendMail({
    to: dueno.email,
    subject: `${c.asunto} — Estacionados`,
    html: `<p>Hola ${escapeHtml(dueno.nombre)}:</p>${c.cuerpo}<p>Puedes ver el detalle y pagar desde tu panel: <a href="${enlace}">${enlace}</a></p>`
  });
}

async function suspender(clienteId) {
  const r = await pool.query(
    `UPDATE estacionamientos SET estado=false, suspendido_por_deuda=true WHERE cliente_id=$1 AND estado=true RETURNING id`, [clienteId]);
  if (r.rowCount) await registrarAuditoria(null, 'cobranza.suspender', 'usuario', clienteId, { estacionamientos: r.rows.map(f => f.id) });
  return r.rowCount;
}

// Reactiva lo suspendido por deuda si ya no le queda ninguna liquidación con atraso de más de 15 días.
export async function reactivarSiCorresponde(clienteId, ahora = new Date()) {
  if (!clienteId) return 0;
  const limite = sumarDias(hoyChile(ahora), -ATRASO_SUSPENSION_DIAS);
  const deuda = await pool.query(
    `SELECT 1 FROM liquidaciones WHERE cliente_id=$1 AND estado='PENDIENTE' AND vence_en <= $2 LIMIT 1`, [clienteId, limite]);
  if (deuda.rowCount) return 0;
  const r = await pool.query(
    `UPDATE estacionamientos SET estado=true, suspendido_por_deuda=false WHERE cliente_id=$1 AND suspendido_por_deuda RETURNING id`, [clienteId]);
  if (r.rowCount) await registrarAuditoria(null, 'cobranza.reactivar', 'usuario', clienteId, { estacionamientos: r.rows.map(f => f.id) });
  return r.rowCount;
}

async function preavisos(ahora, hoy, clientes) {
  const periodo = periodoActual(ahora);
  const duenos = await pool.query(
    `SELECT u.id, u.nombre, u.email, u.activo, MIN(c.firmado_en) AS firmado_en
       FROM usuarios u JOIN contratos c ON c.usuario_id=u.id AND c.estado='FIRMADO'
      WHERE u.rol='CLIENTE' AND EXISTS (SELECT 1 FROM estacionamientos e WHERE e.cliente_id=u.id)
        AND NOT EXISTS (SELECT 1 FROM avisos_cobro a WHERE a.cliente_id=u.id AND a.periodo=$1 AND a.tipo='PREAVISO')
        AND ($2::uuid[] IS NULL OR u.id = ANY($2))
      GROUP BY u.id`, [`${periodo}-01`, clientes]);
  let avisos = 0;
  for (const d of duenos.rows) {
    try {
      const l = await calcularLiquidacion(d.id, periodo, { desde: d.firmado_en });
      if (l.saldo <= 0) continue;
      if (!await registrarAviso(d.id, `${periodo}-01`, 'PREAVISO', ahora)) continue;
      avisos++;
      await avisar(d, 'PREAVISO', { mes: nombreMes(periodo), saldo: l.saldo, hoy });
    } catch (err) {
      logger.error({ err, clienteId: d.id }, 'No se pudo enviar el preaviso de liquidación');
    }
  }
  return avisos;
}

// `clientes` limita la pasada a esos dueños (lo usan las pruebas para no tocar datos ajenos).
export async function procesarCobranza({ ahora = new Date(), clientes = null } = {}) {
  const hoy = hoyChile(ahora);
  let avisos = 0, suspendidos = 0;
  if (enPreaviso(hoy)) avisos += await preavisos(ahora, hoy, clientes);

  const pendientes = await pool.query(
    `SELECT l.id, l.cliente_id, to_char(l.periodo,'YYYY-MM-DD') AS periodo, to_char(l.vence_en,'YYYY-MM-DD') AS vence_en, l.saldo,
            u.nombre, u.email, u.activo,
            (SELECT creado_en FROM avisos_cobro a WHERE a.cliente_id=l.cliente_id AND a.periodo=l.periodo AND a.tipo='AVISO_SUSPENSION') AS aviso_suspension
       FROM liquidaciones l JOIN usuarios u ON u.id=l.cliente_id
      WHERE l.estado='PENDIENTE' AND l.vence_en IS NOT NULL AND ($1::uuid[] IS NULL OR l.cliente_id = ANY($1))
      ORDER BY l.periodo`, [clientes]);
  for (const l of pendientes.rows) {
    try {
      let etapa = etapaCobranza(l.vence_en, hoy);
      if (!etapa) continue;
      const datos = { mes: nombreMes(l.periodo.slice(0, 7)), saldo: l.saldo, venceEn: l.vence_en, hoy };
      if (etapa === 'SUSPENDER') {
        // Sin el aviso previo de 5 días no se suspende: primero se avisa (aunque el barrido haya llegado tarde).
        const avisadoHace = l.aviso_suspension ? diasEntre(hoyChile(l.aviso_suspension), hoy) : -1;
        if (avisadoHace < DIAS_AVISO_PREVIO) etapa = 'AVISO_SUSPENSION';
      }
      if (etapa === 'SUSPENDER') {
        // Una sola vez por mes: si el administrador lo reactiva a mano, no se vuelve a suspender solo.
        if (!await registrarAviso(l.cliente_id, l.periodo, 'SUSPENDIDO', ahora)) continue;
        suspendidos += await suspender(l.cliente_id);
        avisos++;
        await avisar(l, 'SUSPENDIDO', datos);
        continue;
      }
      if (!await registrarAviso(l.cliente_id, l.periodo, etapa, ahora)) continue;
      avisos++;
      await avisar(l, etapa, datos);
    } catch (err) {
      logger.error({ err, liquidacionId: l.id }, 'No se pudo procesar la cobranza de una liquidación');
    }
  }
  return { avisos, suspendidos };
}

