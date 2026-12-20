import { useEffect, useState } from 'react';
import { api } from './services/api.js';
import { formatCLP } from './utils/tarifa.js';
import { redirectToWebpay } from './utils/webpay.js';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = periodo => { const [a, m] = periodo.split('-'); return `${MESES[Number(m) - 1]} ${a}`; };

const ESTADO = {
  PENDIENTE: { texto: 'Pendiente', cls: 'warn' },
  PAGADA: { texto: 'Pagada', cls: 'ok' },
  A_FAVOR_DUENO: { texto: 'A tu favor', cls: 'info' },
  TRANSFERIDA: { texto: 'Transferida', cls: 'ok' },
  SIN_MOVIMIENTO: { texto: 'Sin movimiento', cls: 'neutral' }
};

const AVISOS = {
  pagada: { cls: 'ok', texto: 'Pago recibido. Tu liquidación quedó pagada.' },
  rechazada: { cls: 'off', texto: 'Webpay rechazó el pago. No se te cobró nada; puedes intentarlo de nuevo.' },
  cancelada: { cls: 'warn', texto: 'Cancelaste el pago en Webpay. Tu liquidación sigue pendiente.' }
};

function Liquidacion({ l, onPagar, pagando }) {
  const e = ESTADO[l.estado] || ESTADO.PENDIENTE;
  return (
    <article className="card liquidacion">
      <div className="card-head">
        <h3>Liquidación de {nombreMes(l.periodo)}</h3>
        <span className={`badge ${e.cls}`}>{e.texto}</span>
      </div>
      <table className="liquidacion-tabla">
        <tbody>
          <tr><td>Cobrado en tus recintos</td><td className="mono">{formatCLP(l.cobrado_tickets)}</td></tr>
          <tr><td>Reservas ({l.cantidad_reservas})</td><td className="mono">{formatCLP(l.cobrado_reservas)}</td></tr>
          {l.cobrado_arriendos > 0 && <tr><td>Arriendos mensuales ({l.cantidad_arriendos})</td><td className="mono">{formatCLP(l.cobrado_arriendos)}</td></tr>}
          <tr><td>Comisión {l.porcentaje} % (IVA incluido)</td><td className="mono">{formatCLP(l.comision)}</td></tr>
          <tr><td>Menos reservas ya recaudadas</td><td className="mono">{l.cobrado_reservas > 0 ? '-' : ''}{formatCLP(l.cobrado_reservas)}</td></tr>
          {l.estado === 'PENDIENTE' && <tr className="total"><td>Total a pagar</td><td className="mono">{formatCLP(l.saldo)}</td></tr>}
        </tbody>
      </table>
      {l.estado === 'PENDIENTE' && (
        <button type="button" onClick={() => onPagar(l)} disabled={pagando}>
          {pagando ? 'Abriendo Webpay…' : 'Pagar con Webpay'}
        </button>
      )}
      {l.estado === 'A_FAVOR_DUENO' && <p className="badge info">Estacionados te transferirá {formatCLP(-l.saldo)}.</p>}
      {l.estado === 'TRANSFERIDA' && <p className="muted small">Estacionados te transfirió {formatCLP(-l.saldo)}.</p>}
    </article>
  );
}

export default function PagosTab({ avisoPago }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [pagando, setPagando] = useState(null);

  useEffect(() => {
    api.get('/liquidaciones')
      .then(r => setDatos(r.data))
      .catch(err => setError(err.response?.data?.error || 'No se pudieron cargar tus liquidaciones.'));
  }, []);

  async function pagar(l) {
    setError('');
    setPagando(l.id);
    try {
      const r = await api.post(`/liquidaciones/${l.id}/pagar`);
      redirectToWebpay(r.data.url, r.data.token);
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo iniciar el pago. Intenta de nuevo en unos minutos.');
      setPagando(null);
    }
  }

  const aviso = AVISOS[avisoPago];
  return (
    <section aria-label="Pagos">
      {aviso && <p role="status" className={`badge ${aviso.cls}`}>{aviso.texto}</p>}
      {error && <p role="alert" className="badge off">{error}</p>}
      {datos?.enCurso && (
        <div className="card">
          <h3>Mes en curso: {nombreMes(datos.enCurso.periodo)}</h3>
          <p>Llevas {formatCLP(datos.enCurso.ingresos)} · comisión estimada {formatCLP(datos.enCurso.comision_estimada)}</p>
          <p className="muted small">Es un cálculo en vivo. El monto final se fija al cerrar el mes y te llega por correo.</p>
        </div>
      )}
      {datos && datos.liquidaciones.length === 0 && <div className="card"><p className="muted">Todavía no tienes liquidaciones. La primera se genera al cerrar el mes.</p></div>}
      {datos?.liquidaciones.map(l => <Liquidacion key={l.id} l={l} onPagar={pagar} pagando={pagando === l.id} />)}
      {!datos && !error && <div className="card"><p className="muted">Cargando…</p></div>}
    </section>
  );
}
