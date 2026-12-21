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
