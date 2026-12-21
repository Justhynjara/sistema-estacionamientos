import { useEffect, useState } from 'react';
import { api } from './services/api.js';
import { formatCLP } from './utils/tarifa.js';

const ESTADO = {
  PENDIENTE: { texto: 'Pendiente', cls: 'warn' },
  PAGADA: { texto: 'Pagada', cls: 'ok' },
  A_FAVOR_DUENO: { texto: 'A favor del dueño', cls: 'info' },
  TRANSFERIDA: { texto: 'Transferida', cls: 'ok' },
  SIN_MOVIMIENTO: { texto: 'Sin movimiento', cls: 'neutral' }
};

// Las liquidaciones se generan al cerrar el mes: por defecto se muestra el mes anterior.
function mesAnterior() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const ACCION = { PAGADA: 'pagada', TRANSFERIDA: 'transferida' };

const COBRANZA = {
  AL_DIA: { texto: 'Al día', cls: 'ok' },
  POR_VENCER: { texto: 'Por vencer', cls: 'info' },
  VENCIDA: { texto: 'Vencida', cls: 'warn' },
  SUSPENDIDA: { texto: 'Suspendida', cls: 'off' }
};
const fechaCorta = f => f.split('-').reverse().join('-');

export default function LiquidacionesTab() {
  const [periodo, setPeriodo] = useState(mesAnterior);
  const [filas, setFilas] = useState(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [confirmar, setConfirmar] = useState(null); // { fila, estado }

  const cargar = () => {
    setError('');
    return api.get('/liquidaciones/admin', { params: { periodo } })
      .then(r => setFilas(r.data))
      .catch(err => setError(err.response?.data?.error || 'No se pudieron cargar las liquidaciones.'));
  };
  useEffect(() => { cargar(); }, [periodo]);

  async function marcar() {
    const { fila, estado } = confirmar;
    setError(''); setAviso('');
    try {
      await api.patch(`/liquidaciones/admin/${fila.id}`, { estado });
      setAviso(`Liquidación de ${fila.cliente_nombre} marcada como ${ACCION[estado]}.`);
      setConfirmar(null);
      await cargar();
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo marcar la liquidación.');
      setConfirmar(null);
    }
  }

  const porPagar = (filas || []).filter(f => f.estado === 'PENDIENTE').reduce((s, f) => s + f.saldo, 0);

  return (
    <section className="card" aria-label="Liquidaciones">
      <div className="card-head">
        <h2>Liquidaciones mensuales</h2>
        <label className="small">Mes{' '}
          <input type="month" value={periodo} onChange={e => e.target.value && setPeriodo(e.target.value)} />
        </label>
      </div>
      <p className="muted small">Comisión del 20 % (IVA incluido) de lo cobrado por cada dueño, menos las reservas que ya recaudó Estacionados. Por cobrar este mes: <strong>{formatCLP(porPagar)}</strong>.</p>
      {aviso && <p role="status" className="badge ok">{aviso}</p>}
      {error && <p role="alert" className="badge off">{error}</p>}
      {confirmar && (
        <div className="card confirmacion" role="group" aria-label="Confirmar">
          <p>
            {confirmar.estado === 'PAGADA'
              ? <>¿Confirmas que <strong>{confirmar.fila.cliente_nombre}</strong> pagó {formatCLP(confirmar.fila.saldo)} fuera de Webpay?</>
              : <>¿Confirmas que transferiste {formatCLP(-confirmar.fila.saldo)} a <strong>{confirmar.fila.cliente_nombre}</strong>?</>}
          </p>
          <button type="button" onClick={marcar}>Confirmar</button>{' '}
          <button type="button" className="secondary" onClick={() => setConfirmar(null)}>Cancelar</button>
        </div>
      )}
      {filas && filas.length === 0 && <p className="muted">No hay liquidaciones para este mes.</p>}
      {filas && filas.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Dueño</th><th>Ingresos</th><th>Comisión</th><th>Reservas</th><th>Saldo</th><th>Estado</th><th>Cobranza</th><th></th></tr>
            </thead>
            <tbody>
              {filas.map(f => {
                const e = ESTADO[f.estado] || ESTADO.PENDIENTE;
                return (
                  <tr key={f.id}>
                    <td data-label="Dueño"><span>{f.cliente_nombre}</span><br /><span className="muted small">{f.cliente_email}</span></td>
                    <td data-label="Ingresos" className="mono">{formatCLP(f.ingresos)}</td>
                    <td data-label="Comisión" className="mono">{formatCLP(f.comision)}</td>
                    <td data-label="Reservas" className="mono">{formatCLP(f.cobrado_reservas)}</td>
                    <td data-label="Saldo" className="mono">{formatCLP(f.saldo)}</td>
                    <td data-label="Estado"><span className={`badge ${e.cls}`}>{e.texto}</span></td>
                    <td data-label="Cobranza">
                      {COBRANZA[f.cobranza] && <span className={`badge ${COBRANZA[f.cobranza].cls}`}>{COBRANZA[f.cobranza].texto}</span>}
                      {f.estado === 'PENDIENTE' && f.vence_en && <><br /><span className="muted small">Vence {fechaCorta(f.vence_en)}</span></>}
                    </td>
                    <td>
                      {f.estado === 'PENDIENTE' && <button type="button" className="secondary small" onClick={() => setConfirmar({ fila: f, estado: 'PAGADA' })}>Marcar pagada</button>}
                      {f.estado === 'A_FAVOR_DUENO' && <button type="button" className="secondary small" onClick={() => setConfirmar({ fila: f, estado: 'TRANSFERIDA' })}>Marcar transferida</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
