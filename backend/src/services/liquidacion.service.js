import { pool } from '../config/database.js';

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
