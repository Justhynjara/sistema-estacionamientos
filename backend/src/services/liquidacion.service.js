import { pool } from '../config/database.js';
import { env, contratoActivo } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../utils/mailer.js';
import { escapeHtml } from '../utils/html.js';
import { CONTRATO_VERSION } from '../legal/contratoOperador.js';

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
            COALESCE(p.total, 0)::float8 AS cobrado_reservas, COALESCE(p.cantidad, 0)::int AS cantidad_reservas
       FROM estacionamientos e
       LEFT JOIN LATERAL (
         SELECT SUM(monto) AS total, COUNT(*) AS cantidad FROM tickets
          WHERE estacionamiento_id = e.id AND estado IN ('CERRADO','PAGADO') AND fecha_salida >= $2 AND fecha_salida < $3
       ) t ON TRUE
       LEFT JOIN LATERAL (
         SELECT SUM(monto) AS total, COUNT(*) AS cantidad FROM payments
          WHERE estacionamiento_id = e.id AND tipo = 'RESERVA' AND estado = 'APROBADO' AND created_at >= $2 AND created_at < $3
       ) p ON TRUE
      WHERE e.cliente_id = $1
      ORDER BY e.nombre`,
    [clienteId, desdeReal, fin]
  );
  const detalle = r.rows.map(f => ({ ...f, cobrado_tickets: Math.round(f.cobrado_tickets), cobrado_reservas: Math.round(f.cobrado_reservas) }));
  const suma = campo => detalle.reduce((s, f) => s + f[campo], 0);
  const cobrado_tickets = suma('cobrado_tickets');
  const cobrado_reservas = suma('cobrado_reservas');
  const ingresos = cobrado_tickets + cobrado_reservas;
  const comision = Math.round(ingresos * PORCENTAJE_COMISION / 100);
  const saldo = comision - cobrado_reservas;
  return {
    periodo, desde: desdeReal, hasta: fin,
    cobrado_tickets, cantidad_tickets: suma('cantidad_tickets'),
    cobrado_reservas, cantidad_reservas: suma('cantidad_reservas'),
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
<table>${fila('Cobrado en tus recintos', clp(l.cobrado_tickets))}${fila(`Reservas (${l.cantidad_reservas})`, clp(l.cobrado_reservas))}${fila(`Comisión ${l.porcentaje} % (IVA incluido)`, clp(l.comision))}${fila('Menos reservas ya recaudadas', '-' + clp(l.cobrado_reservas))}</table>
${cierre}`
  });
}

// Crea las liquidaciones del mes que falten: dueños con la versión vigente del contrato firmada
// antes del fin del mes y al menos un recinto. Se cuentan los movimientos desde la firma.
// Idempotente: la restricción UNIQUE (cliente_id, periodo) evita duplicados aunque corra en paralelo.
export async function generarLiquidaciones(periodo = periodoAnterior()) {
  if (!contratoActivo()) return 0;
  const { fin } = rangoMes(periodo);
  const fecha = `${periodo}-01`;
  const duenos = await pool.query(
    `SELECT u.id, u.nombre, u.email, MIN(c.firmado_en) AS firmado_en
       FROM usuarios u
       JOIN contratos c ON c.usuario_id = u.id AND c.estado = 'FIRMADO' AND c.version = $1
      WHERE u.rol = 'CLIENTE' AND u.activo
        AND EXISTS (SELECT 1 FROM estacionamientos e WHERE e.cliente_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM liquidaciones l WHERE l.cliente_id = u.id AND l.periodo = $2)
      GROUP BY u.id
     HAVING MIN(c.firmado_en) < $3`,
    [CONTRATO_VERSION, fecha, fin]
  );
  let creadas = 0;
  for (const d of duenos.rows) {
    try {
      const l = await calcularLiquidacion(d.id, periodo, { desde: d.firmado_en });
      const ins = await pool.query(
        `INSERT INTO liquidaciones(cliente_id,periodo,desde,hasta,cobrado_tickets,cantidad_tickets,cobrado_reservas,cantidad_reservas,
                                   ingresos,porcentaje,comision,saldo,estado,detalle)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
         ON CONFLICT (cliente_id, periodo) DO NOTHING RETURNING id`,
        [d.id, fecha, l.desde, l.hasta, l.cobrado_tickets, l.cantidad_tickets, l.cobrado_reservas, l.cantidad_reservas,
         l.ingresos, l.porcentaje, l.comision, l.saldo, l.estado, JSON.stringify(l.detalle)]
      );
      if (!ins.rowCount) continue;
      creadas++;
      if (l.estado === 'PENDIENTE' || l.estado === 'A_FAVOR_DUENO') {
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
export function startLiquidacionSweeper(log = logger) {
  const correr = () => generarLiquidaciones().catch(err => log?.error({ err }, 'Error generando liquidaciones'));
  correr();
  setInterval(correr, 60 * 60000).unref();
}
