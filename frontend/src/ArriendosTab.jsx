import { useEffect, useState } from 'react';
import { api } from './services/api.js';
import { formatCLP } from './utils/tarifa.js';
import { fmtFechaCorta } from './utils/fecha.js';
import { esPatenteValida, MENSAJE_PATENTE } from './utils/patenteOcr.js';
import Icon from './Icon.jsx';

// Arriendos mensuales del dueño: clientes con un espacio asegurado todos los días. Con el arriendo
// vigente el auto entra y sale sin cobro; cada pago mensual extiende la vigencia un mes y suma a la
// liquidación. Un arriendo activo reserva un cupo del estacionamiento aunque el auto no esté.

const MEDIOS = [['EFECTIVO', 'Efectivo'], ['DEBITO', 'Débito'], ['CREDITO', 'Crédito'], ['TRANSFERENCIA', 'Transferencia']];
const AVISO_DIAS = 5;
const normalizar = v => v.replace(/[\s.\-·]/g, '').toUpperCase();

function estadoArriendo(a) {
  if (a.estado === 'TERMINADO') return { cls: 'neutral', texto: 'Terminado' };
  if (!a.vigente) return { cls: 'off', texto: `Vencido el ${fmtFechaCorta(a.pagado_hasta)}` };
  if (a.dias_restantes <= 0) return { cls: 'warn', texto: 'Vence hoy' };
  if (a.dias_restantes <= AVISO_DIAS) return { cls: 'warn', texto: `Vence en ${a.dias_restantes} ${a.dias_restantes === 1 ? 'día' : 'días'}` };
  return { cls: 'ok', texto: `Vigente hasta ${fmtFechaCorta(a.pagado_hasta)}` };
}

const vacio = parking => ({ estacionamiento_id: parking[0]?.id || '', cliente_nombre: '', cliente_email: '', patente: '', patente2: '', valor_mensual: '', metodo_pago: 'EFECTIVO' });

function FormularioArriendo({ parking, onCreado, onCancelar }) {
  const [f, setF] = useState(() => vacio(parking));
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const campo = k => e => setF({ ...f, [k]: e.target.value });

  async function guardar(e) {
    e.preventDefault();
    const patente = normalizar(f.patente);
    const patente2 = normalizar(f.patente2);
    if (!esPatenteValida(patente) || (patente2 && !esPatenteValida(patente2))) { setError(MENSAJE_PATENTE); return; }
    setGuardando(true); setError('');
    try {
      await api.post('/arriendos', { ...f, estacionamiento_id: f.estacionamiento_id || parking[0]?.id, cliente_nombre: f.cliente_nombre.trim(), cliente_email: f.cliente_email.trim(), patente, patente2, valor_mensual: Number(f.valor_mensual) });
      onCreado();
    } catch (err) {
      setError(err.response?.data?.detalles?.[0]?.mensaje || err.response?.data?.error || 'No se pudo guardar el arriendo');
    } finally { setGuardando(false); }
  }

  return (
    <form className="card" onSubmit={guardar}>
      <h3>Nuevo arriendo mensual</h3>
      <p className="muted small">Se registra el primer mes como pagado y se reserva un cupo del estacionamiento para este cliente.</p>
      <div className="form-grid">
        {parking.length > 1 && (
          <label>Estacionamiento
            <select value={f.estacionamiento_id} onChange={campo('estacionamiento_id')}>
              {parking.map(p => <option key={p.id} value={p.id}>{p.nombre} ({p.cupos_disponibles} libres)</option>)}
            </select>
          </label>
        )}
        <label>Nombre del cliente<input value={f.cliente_nombre} onChange={campo('cliente_nombre')} required maxLength={120} autoComplete="off" /></label>
        <label>Correo del cliente (opcional)<input type="email" value={f.cliente_email} onChange={campo('cliente_email')} maxLength={180} autoComplete="off" /></label>
        <label>Patente<input value={f.patente} onChange={campo('patente')} required placeholder="AB1234 o BCD12" className="mono" autoComplete="off" /></label>
        <label>Segunda patente (opcional)<input value={f.patente2} onChange={campo('patente2')} placeholder="Otro vehículo del cliente" className="mono" autoComplete="off" /></label>
        <label>Valor mensual (CLP)<input type="number" inputMode="numeric" min={1000} step={1} value={f.valor_mensual} onChange={campo('valor_mensual')} required /></label>
        <label>Medio del primer pago
          <select value={f.metodo_pago} onChange={campo('metodo_pago')}>
            {MEDIOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="badge off" role="alert">{error}</p>}
      <div className="row-form">
        <button type="submit" disabled={guardando}>{guardando ? <span className="spinner" /> : <Icon name="check" />}Guardar arriendo</button>
        <button type="button" className="secondary" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

function FilaArriendo({ a, onCambio }) {
  const [accion, setAccion] = useState(null); // 'pago' | 'terminar'
  const [medio, setMedio] = useState('EFECTIVO');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const e = estadoArriendo(a);

  async function ejecutar(fn) {
    setOcupado(true); setError('');
    try { await fn(); setAccion(null); onCambio(); }
    catch (err) { setError(err.response?.data?.error || 'No se pudo completar la acción'); }
    finally { setOcupado(false); }
  }

  return (
    <tr>
      <td data-label="Cliente">{a.cliente_nombre}{a.cliente_email && <div className="muted small">{a.cliente_email}</div>}</td>
      <td data-label="Estacionamiento">{a.estacionamiento_nombre}</td>
      <td data-label="Patentes" className="mono">{[a.patente, a.patente2].filter(Boolean).join(' · ')}</td>
      <td data-label="Valor mensual" className="mono">{formatCLP(a.valor_mensual)}</td>
      <td data-label="Estado"><span className={`badge ${e.cls}`}>{e.texto}</span></td>
      <td data-label="Acciones">
        {a.estado === 'ACTIVO' && !accion && (
          <div className="row-form">
            <button type="button" className="secondary" onClick={() => setAccion('pago')}><Icon name="cash" size={16} />Registrar pago</button>
            <button type="button" className="link-button" onClick={() => setAccion('terminar')}>Terminar</button>
          </div>
        )}
        {accion === 'pago' && (
          <div className="row-form">
            <label className="small">Medio de pago
              <select value={medio} onChange={ev => setMedio(ev.target.value)}>
                {MEDIOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </label>
            <button type="button" disabled={ocupado} onClick={() => ejecutar(() => api.post(`/arriendos/${a.id}/pagos`, { metodo_pago: medio }))}>
              Confirmar pago de {formatCLP(a.valor_mensual)}
            </button>
            <button type="button" className="link-button" onClick={() => setAccion(null)}>Cancelar</button>
          </div>
        )}
        {accion === 'terminar' && (
          <div className="row-form">
            <span className="small">¿Terminar el arriendo? El cupo vuelve al público.</span>
            <button type="button" className="danger" disabled={ocupado} onClick={() => ejecutar(() => api.post(`/arriendos/${a.id}/terminar`))}>Sí, terminar</button>
            <button type="button" className="link-button" onClick={() => setAccion(null)}>No</button>
          </div>
        )}
        {error && <p className="badge off" role="alert">{error}</p>}
      </td>
    </tr>
  );
}

export default function ArriendosTab({ parking = [], onCambio }) {
  const [arriendos, setArriendos] = useState(null);
  const [error, setError] = useState('');
  const [creando, setCreando] = useState(false);

  const cargar = () => api.get('/arriendos')
    .then(r => { setArriendos(r.data); setError(''); })
    .catch(() => setError('No se pudieron cargar los arriendos'));
  useEffect(() => { cargar(); }, []);
  const tras = () => { cargar(); onCambio?.(); };

  const activos = (arriendos || []).filter(a => a.estado === 'ACTIVO');
  const porVencer = activos.filter(a => !a.vigente || a.dias_restantes <= AVISO_DIAS).length;

  return (
    <div>
      <div className="card card-head">
        <div>
          <h2>Arriendos mensuales</h2>
          <p className="muted small" style={{ margin: 0 }}>
            Clientes con un espacio asegurado todos los días. Al escanear su patente, la entrada y la salida no se cobran.
          </p>
        </div>
        {!creando && parking.length > 0 && (
          <button type="button" onClick={() => setCreando(true)}><Icon name="plus" />Nuevo arriendo</button>
        )}
      </div>
      {creando && <FormularioArriendo parking={parking} onCancelar={() => setCreando(false)} onCreado={() => { setCreando(false); tras(); }} />}
      {error && <p className="badge off" role="alert">{error}</p>}
      {arriendos === null && !error && <p className="loading-line"><span className="spinner" />Cargando arriendos...</p>}
      {arriendos && (
        <>
          <p className="badge info">{activos.length} {activos.length === 1 ? 'arriendo activo' : 'arriendos activos'}{porVencer > 0 && <> · {porVencer} por vencer o vencido{porVencer === 1 ? '' : 's'}</>}</p>
          {arriendos.length === 0 ? (
            <div className="card"><p className="muted">Aún no tienes arriendos mensuales.</p></div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Cliente</th><th>Estacionamiento</th><th>Patentes</th><th>Valor mensual</th><th>Estado</th><th>Acciones</th></tr></thead>
                <tbody>{arriendos.map(a => <FilaArriendo key={a.id} a={a} onCambio={tras} />)}</tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
