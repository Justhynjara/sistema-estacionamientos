import { pool } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../utils/mailer.js';
import { escapeHtml } from '../utils/html.js';
import { ErrorNegocio } from '../utils/errores.js';
import { webpayTransaction } from './webpay.service.js';
import { registrarAuditoria } from './audit.service.js';
import crypto from 'crypto';
import { hoyChile, sumarDias, diasEntre, enPreaviso, etapaCobranza, PLAZO_PAGO_DIAS, procesarCobranza, reactivarSiCorresponde } from './cobranza.service.js';

// Comisión de Estacionados sobre los ingresos mensuales del dueño (IVA incluido): cláusula séptima del contrato.
export const PORCENTAJE_COMISION = 20;
const ZONA = 'America/Santiago';

// Diferencia (ms) entre la hora local de Chile y UTC en un instante dado.
function desfaseChile(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: ZONA, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}

// Instante UTC de la medianoche del día 1 del mes (año, mes 1-12) en hora de Chile.
function inicioDeMes(anio, mes) {
  const local = Date.UTC(anio, mes - 1, 1);
  let utc = local - desfaseChile(local);
  utc = local - desfaseChile(utc);
  return new Date(utc);
}

const partes = periodo => {
  const m = /^(\d{4})-(\d{2})$/.exec(periodo);
  if (!m || +m[2] < 1 || +m[2] > 12) throw new Error(`Periodo inválido: ${periodo}`);
  return [+m[1], +m[2]];
};

// Mes calendario en hora de Chile: [inicio, fin).
export function rangoMes(periodo) {
  const [a, m] = partes(periodo);
  return { inicio: inicioDeMes(a, m), fin: m === 12 ? inicioDeMes(a + 1, 1) : inicioDeMes(a, m + 1) };
}

const formatoPeriodo = (a, m) => `${a}-${String(m).padStart(2, '0')}`;

export function periodoActual(ahora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONA, year: 'numeric', month: '2-digit' })
    .formatToParts(ahora).map(x => [x.type, x.value]));
  return formatoPeriodo(+p.year, +p.month);
}

export function periodoAnterior(ahora = new Date()) {
  const [a, m] = partes(periodoActual(ahora));
  return m === 1 ? formatoPeriodo(a - 1, 12) : formatoPeriodo(a, m - 1);
}

export function estadoSegun(ingresos, saldo) {
  if (ingresos === 0) return 'SIN_MOVIMIENTO';
  if (saldo === 0) return 'PAGADA'; // las reservas ya recaudadas cubren justo la comisión
  return saldo < 0 ? 'A_FAVOR_DUENO' : 'PENDIENTE';
}

// Calcula (sin guardar) la liquidación de un dueño para un mes. `desde` recorta el inicio, por
// ejemplo a la fecha en que firmó el contrato.
export async function calcularLiquidacion(clienteId, periodo, { desde = null, db = pool } = {}) {
  const { inicio, fin } = rangoMes(periodo);
  const desdeReal = desde && desde > inicio ? desde : inicio;
  const r = await db.query(
    `SELECT e.id AS estacionamiento_id, e.nombre,
            COALESCE(t.total, 0)::float8 AS cobrado_tickets, COALESCE(t.cantidad, 0)::int AS cantidad_tickets,
            COALESCE(p.total, 0)::float8 AS cobrado_reservas, COALESCE(p.cantidad, 0)::int AS cantidad_reservas,
            COALESCE(a.total, 0)::float8 AS cobrado_arriendos, COALESCE(a.cantidad, 0)::int AS cantidad_arriendos
       FROM estacionamientos e
       LEFT JOIN LATERAL (
         SELECT SUM(monto) AS total, COUNT(*) AS cantidad FROM tickets
          WHERE estacionamiento_id = e.id AND estado IN ('CERRADO','PAGADO') AND fecha_salida >= $2 AND fecha_salida < $3
       ) t ON TRUE
       LEFT JOIN LATERAL (
         SELECT SUM(monto) AS total, COUNT(*) AS cantidad FROM payments
          WHERE estacionamiento_id = e.id AND tipo = 'RESERVA' AND estado = 'APROBADO' AND created_at >= $2 AND created_at < $3
       ) p ON TRUE
       LEFT JOIN LATERAL (
         SELECT SUM(ap.monto) AS total, COUNT(*) AS cantidad FROM arriendo_pagos ap
           JOIN arriendos_mensuales am ON am.id = ap.arriendo_id
          WHERE am.estacionamiento_id = e.id AND ap.created_at >= $2 AND ap.created_at < $3
       ) a ON TRUE
      WHERE e.cliente_id = $1
      ORDER BY e.nombre`,
    [clienteId, desdeReal, fin]
  );
  const detalle = r.rows.map(f => ({ ...f, cobrado_tickets: Math.round(f.cobrado_tickets), cobrado_reservas: Math.round(f.cobrado_reservas), cobrado_arriendos: Math.round(f.cobrado_arriendos) }));
  const suma = campo => detalle.reduce((s, f) => s + f[campo], 0);
  const cobrado_tickets = suma('cobrado_tickets');
  const cobrado_reservas = suma('cobrado_reservas');
  const cobrado_arriendos = suma('cobrado_arriendos');
  const ingresos = cobrado_tickets + cobrado_reservas + cobrado_arriendos;
  const comision = Math.round(ingresos * PORCENTAJE_COMISION / 100);
  const saldo = comision - cobrado_reservas;
  return {
    periodo, desde: desdeReal, hasta: fin,
    cobrado_tickets, cantidad_tickets: suma('cantidad_tickets'),
    cobrado_reservas, cantidad_reservas: suma('cantidad_reservas'),
    cobrado_arriendos, cantidad_arriendos: suma('cantidad_arriendos'),
    ingresos, porcentaje: PORCENTAJE_COMISION, comision, saldo,
    estado: estadoSegun(ingresos, saldo),
    detalle
  };
}

const clp = n => '$' + Math.round(Math.abs(n)).toLocaleString('es-CL');

export function nombreMes(periodo) {
  const [a, m] = partes(periodo);
  const mes = new Intl.DateTimeFormat('es-CL', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(a, m - 1, 15)));
  return `${mes} ${a}`;
}

async function enviarCorreoLiquidacion(dueno, l) {
  const mes = nombreMes(l.periodo);
  const enlace = `${env.frontendUrl}/?panel=pagos`;
  const fila = (t, v) => `<tr><td style="padding:4px 12px 4px 0">${t}</td><td style="text-align:right">${v}</td></tr>`;
  const cierre = l.estado === 'PENDIENTE'
    ? `<p><strong>Total a pagar: ${clp(l.saldo)}</strong></p><p>Puedes pagarlo con Webpay desde tu panel: <a href="${enlace}">${enlace}</a></p>`
    : `<p><strong>Saldo a tu favor: ${clp(l.saldo)}.</strong> Estacionados te lo transferirá.</p><p>Puedes ver el detalle en tu panel: <a href="${enlace}">${enlace}</a></p>`;
  await sendMail({
    to: dueno.email,
    subject: `Tu liquidación de ${mes} — Estacionados`,
    html: `<p>Hola ${escapeHtml(dueno.nombre)}:</p>
<p>Esta es tu liquidación de ${mes}:</p>
<table>${fila('Cobrado en tus recintos', clp(l.cobrado_tickets))}${fila(`Reservas (${l.cantidad_reservas})`, clp(l.cobrado_reservas))}${l.cobrado_arriendos ? fila(`Arriendos mensuales (${l.cantidad_arriendos})`, clp(l.cobrado_arriendos)) : ''}${fila(`Comisión ${l.porcentaje} % (IVA incluido)`, clp(l.comision))}${fila('Menos reservas ya recaudadas', '-' + clp(l.cobrado_reservas))}</table>
${cierre}`
  });
}

// Crea las liquidaciones del mes que falten: dueños con la versión vigente del contrato firmada
// antes del fin del mes y al menos un recinto. Se cuentan los movimientos desde la firma.
// Idempotente: la restricción UNIQUE (cliente_id, periodo) evita duplicados aunque corra en paralelo.
// Un mes se liquida recién una hora después de cerrado: así alcanzan a confirmarse las reservas pagadas y los
// cobros que se cerraron justo antes de medianoche (los pagos INICIADO vencen a los 30 minutos).
const MARGEN_CIERRE_MIN = 60;

// Cobra a todo dueño que firmó el contrato (cualquier versión: todas traen la comisión), aunque hoy esté
// desactivado o el contrato esté apagado: la comisión la aceptó al firmar. Al desactivado no se le escribe.
export async function generarLiquidaciones(periodo = periodoAnterior(), { ahora = new Date() } = {}) {
  const { fin } = rangoMes(periodo);
  if (ahora.getTime() < fin.getTime() + MARGEN_CIERRE_MIN * 60000) return 0;
  const fecha = `${periodo}-01`;
  const duenos = await pool.query(
    `SELECT u.id, u.nombre, u.email, u.activo, MIN(c.firmado_en) AS firmado_en
       FROM usuarios u
       JOIN contratos c ON c.usuario_id = u.id AND c.estado = 'FIRMADO'
      WHERE u.rol = 'CLIENTE'
        AND EXISTS (SELECT 1 FROM estacionamientos e WHERE e.cliente_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM liquidaciones l WHERE l.cliente_id = u.id AND l.periodo = $1)
      GROUP BY u.id
     HAVING MIN(c.firmado_en) < $2`,
    [fecha, fin]
  );
  let creadas = 0;
  for (const d of duenos.rows) {
    try {
      const l = await calcularLiquidacion(d.id, periodo, { desde: d.firmado_en });
      const ins = await pool.query(
        `INSERT INTO liquidaciones(cliente_id,periodo,desde,hasta,cobrado_tickets,cantidad_tickets,cobrado_reservas,cantidad_reservas,
                                   cobrado_arriendos,cantidad_arriendos,ingresos,porcentaje,comision,saldo,estado,detalle,vence_en)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17)
         ON CONFLICT (cliente_id, periodo) DO NOTHING RETURNING id`,
        [d.id, fecha, l.desde, l.hasta, l.cobrado_tickets, l.cantidad_tickets, l.cobrado_reservas, l.cantidad_reservas,
         l.cobrado_arriendos, l.cantidad_arriendos, l.ingresos, l.porcentaje, l.comision, l.saldo, l.estado, JSON.stringify(l.detalle),
         sumarDias(hoyChile(ahora), PLAZO_PAGO_DIAS)]
      );
      if (!ins.rowCount) continue;
      creadas++;
      if (d.activo && (l.estado === 'PENDIENTE' || l.estado === 'A_FAVOR_DUENO')) {
        await enviarCorreoLiquidacion(d, l);
        await pool.query('UPDATE liquidaciones SET correo_enviado=TRUE WHERE id=$1', [ins.rows[0].id]);
      }
    } catch (err) {
      logger.error({ err, clienteId: d.id, periodo }, 'No se pudo generar o avisar una liquidación');
    }
  }
  return creadas;
}

// Revisa cada hora si faltan las liquidaciones del mes anterior (y una vez al arrancar).
const siguientePeriodo = periodo => {
  const [a, m] = partes(periodo);
  return m === 12 ? formatoPeriodo(a + 1, 1) : formatoPeriodo(a, m + 1);
};

// Genera todos los meses que falten desde la primera firma: si el barrido no corrió (servidor caído, un mes
// sin cerrar aún), el mes se recupera en la siguiente pasada en vez de perderse.
export async function generarPendientes({ ahora = new Date() } = {}) {
  const r = await pool.query(`SELECT MIN(firmado_en) AS primera FROM contratos WHERE estado='FIRMADO'`);
  if (!r.rows[0].primera) return 0;
  const ultimo = periodoAnterior(ahora);
  let creadas = 0;
  for (let p = periodoActual(r.rows[0].primera); p <= ultimo; p = siguientePeriodo(p)) {
    creadas += await generarLiquidaciones(p, { ahora });
  }
  return creadas;
}

export function startLiquidacionSweeper(log = logger) {
  const correr = () => generarPendientes()
    .catch(err => log?.error({ err }, 'Error generando liquidaciones'))
    .then(() => procesarCobranza())
    .catch(err => log?.error({ err }, 'Error en la cobranza de liquidaciones'));
  correr();
  setInterval(correr, 60 * 60000).unref();
}

const NUMERICOS = ['cobrado_tickets', 'cobrado_reservas', 'cobrado_arriendos', 'ingresos', 'porcentaje', 'comision', 'saldo'];
const aNumeros = f => ({ ...f, ...Object.fromEntries(NUMERICOS.map(k => [k, Number(f[k])])) });

const errorConEstado = (mensaje, status) => Object.assign(new ErrorNegocio(mensaje), { status });

async function firmaVigente(clienteId) {
  const r = await pool.query(
    `SELECT MIN(firmado_en) AS firmado_en FROM contratos WHERE usuario_id=$1 AND estado='FIRMADO'`,
    [clienteId]
  );
  return r.rows[0]?.firmado_en || null;
}

// Lo que ve el dueño: sus liquidaciones de meses cerrados y el mes en curso estimado en vivo.
export async function liquidacionesDelDueno(clienteId, { ahora = new Date() } = {}) {
  const r = await pool.query(
    `SELECT id, to_char(periodo,'YYYY-MM') AS periodo, desde, hasta, cobrado_tickets, cantidad_tickets, cobrado_reservas,
            cantidad_reservas, cobrado_arriendos, cantidad_arriendos, ingresos, porcentaje, comision, saldo, estado, detalle, pagada_en, created_at,
            to_char(vence_en,'YYYY-MM-DD') AS vence_en
       FROM liquidaciones WHERE cliente_id=$1 ORDER BY periodo DESC`,
    [clienteId]
  );
  const actual = await calcularLiquidacion(clienteId, periodoActual(ahora), { desde: await firmaVigente(clienteId) });
  const liquidaciones = r.rows.map(aNumeros);
  const enCurso = { periodo: actual.periodo, ingresos: actual.ingresos, comision_estimada: actual.comision, saldo_estimado: actual.saldo };
  return { liquidaciones, enCurso, aviso: await avisoCobro(clienteId, liquidaciones, enCurso, ahora) };
}

// El aviso más urgente para el panel del dueño (se calcula en vivo; los correos van aparte).
async function avisoCobro(clienteId, liquidaciones, enCurso, ahora) {
  const hoy = hoyChile(ahora);
  const pendientes = liquidaciones.filter(l => l.estado === 'PENDIENTE' && l.vence_en).sort((a, b) => a.periodo.localeCompare(b.periodo));
  const suspendido = await pool.query('SELECT 1 FROM estacionamientos WHERE cliente_id=$1 AND suspendido_por_deuda LIMIT 1', [clienteId]);
  const l = pendientes[0];
  if (suspendido.rowCount) {
    return { tipo: 'SUSPENDIDO', liquidacion_id: l?.id || null, vence_en: l?.vence_en || null, saldo: l?.saldo ?? null,
      texto: `Tus estacionamientos están suspendidos por no pago${l ? ` de la liquidación de ${nombreMes(l.periodo)}` : ''}. Al pagar se reactivan de inmediato.` };
  }
  if (l) {
    const d = diasEntre(l.vence_en, hoy);
    const mes = nombreMes(l.periodo);
    const etapa = etapaCobranza(l.vence_en, hoy);
    if (etapa === 'AVISO_SUSPENSION' || etapa === 'SUSPENDER') {
      return { tipo: 'AVISO_SUSPENSION', liquidacion_id: l.id, vence_en: l.vence_en, saldo: l.saldo, dias: d,
        texto: `Tu liquidación de ${mes} tiene ${d} días de atraso. Si no la pagas, tus estacionamientos se suspenderán.` };
    }
    if (etapa === 'VENCIMIENTO') {
      return { tipo: 'VENCIMIENTO', liquidacion_id: l.id, vence_en: l.vence_en, saldo: l.saldo, dias: d,
        texto: d === 0 ? `Tu liquidación de ${mes} vence hoy.` : `Tu liquidación de ${mes} venció hace ${d} día${d === 1 ? '' : 's'}.` };
    }
    return { tipo: etapa || 'PENDIENTE', liquidacion_id: l.id, vence_en: l.vence_en, saldo: l.saldo, dias: -d,
      texto: `Tu liquidación de ${mes} vence en ${-d} día${d === -1 ? '' : 's'}.` };
  }
  if (enPreaviso(hoy) && enCurso.saldo_estimado > 0) {
    return { tipo: 'PREAVISO', saldo: enCurso.saldo_estimado,
      texto: `El día 1 recibirás tu liquidación de ${nombreMes(enCurso.periodo)}. Tendrás ${PLAZO_PAGO_DIAS} días para pagarla.` };
  }
  return null;
}

// Inicia el pago con Webpay de una liquidación pendiente. El monto sale de la base, nunca del navegador.
export async function iniciarPagoLiquidacion(clienteId, liquidacionId) {
  const r = await pool.query('SELECT id, estado, saldo FROM liquidaciones WHERE id=$1 AND cliente_id=$2', [liquidacionId, clienteId]);
  const l = r.rows[0];
  if (!l) throw errorConEstado('Liquidación no encontrada', 404);
  const monto = Number(l.saldo);
  if (l.estado !== 'PENDIENTE' || monto <= 0) throw errorConEstado('Esta liquidación no tiene un saldo pendiente de pago', 409);
  const buyOrder = ('L' + crypto.randomUUID().replace(/-/g, '')).slice(0, 26);
  const sessionId = crypto.randomUUID().replace(/-/g, '').slice(0, 26);
  const resp = await webpayTransaction().create(buyOrder, sessionId, monto, env.webpay.returnUrl);
  await pool.query(
    `INSERT INTO payments(tipo,liquidacion_id,buy_order,token,monto,estado) VALUES('LIQUIDACION',$1,$2,$3,$4,'INICIADO')`,
    [l.id, buyOrder, resp.token, monto]
  );
  return { url: resp.url, token: resp.token };
}

// Administrador: liquidaciones de todos los dueños (opcionalmente de un mes), con nombre y correo.
export async function liquidacionesAdmin(periodo = null, { ahora = new Date() } = {}) {
  const r = await pool.query(
    `SELECT l.id, l.cliente_id, to_char(l.vence_en,'YYYY-MM-DD') AS vence_en,
            EXISTS (SELECT 1 FROM estacionamientos e WHERE e.cliente_id = l.cliente_id AND e.suspendido_por_deuda) AS suspendido,
            to_char(l.periodo,'YYYY-MM') AS periodo, l.cobrado_tickets, l.cantidad_tickets, l.cobrado_reservas,
            l.cantidad_reservas, l.cobrado_arriendos, l.cantidad_arriendos, l.ingresos, l.porcentaje, l.comision, l.saldo, l.estado, l.pagada_en, l.created_at,
            u.nombre AS cliente_nombre, u.email AS cliente_email
       FROM liquidaciones l LEFT JOIN usuarios u ON u.id = l.cliente_id
      WHERE ($1::date IS NULL OR l.periodo = $1::date)
      ORDER BY l.periodo DESC, u.nombre`,
    [periodo ? `${periodo}-01` : null]
  );
  const hoy = hoyChile(ahora);
  return r.rows.map(f => {
    const { suspendido, ...fila } = aNumeros(f);
    let cobranza = 'AL_DIA';
    if (fila.estado === 'PENDIENTE') {
      if (suspendido) cobranza = 'SUSPENDIDA';
      else if (fila.vence_en && diasEntre(fila.vence_en, hoy) >= 0) cobranza = 'VENCIDA';
      else cobranza = 'POR_VENCER';
    }
    return { ...fila, cobranza };
  });
}

// Desde qué estado se puede llegar a cada marca manual del administrador.
const TRANSICION_MANUAL = { PAGADA: 'PENDIENTE', TRANSFERIDA: 'A_FAVOR_DUENO' };

// Administrador: registra un pago hecho fuera de Webpay (PAGADA) o la transferencia al dueño (TRANSFERIDA).
export async function marcarLiquidacion(id, estado, adminId) {
  const r = await pool.query(
    `UPDATE liquidaciones SET estado=$2, pagada_en=NOW(), marcada_por=$3
      WHERE id=$1 AND estado=$4 RETURNING id`,
    [id, estado, adminId, TRANSICION_MANUAL[estado]]
  );
  if (!r.rowCount) {
    const existe = await pool.query('SELECT estado FROM liquidaciones WHERE id=$1', [id]);
    if (!existe.rowCount) throw errorConEstado('Liquidación no encontrada', 404);
    throw errorConEstado(`No se puede marcar como ${estado === 'PAGADA' ? 'pagada' : 'transferida'} una liquidación en estado ${existe.rows[0].estado}`, 409);
  }
  await registrarAuditoria(adminId, 'liquidacion.marcar', 'liquidacion', id, { estado });
  if (estado === 'PAGADA') {
    const l = await pool.query('SELECT cliente_id FROM liquidaciones WHERE id=$1', [id]);
    await reactivarSiCorresponde(l.rows[0]?.cliente_id);
  }
  return { id, estado };
}
