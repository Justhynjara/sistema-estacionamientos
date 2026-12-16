import { useEffect, useState } from 'react';
import { api } from './services/api.js';
import Icon from './Icon.jsx';

// Reportar un problema (conductores y dueños). Cada reporte se convierte en un ticket de soporte en
// Jira; aquí se ve el número cuando ya existe y su estado.

const CATEGORIAS = [
  ['PAGO', 'Pago'],
  ['RESERVA', 'Reserva o ticket'],
  ['CUENTA', 'Acceso a la cuenta'],
  ['ESTACIONAMIENTO', 'Estacionamiento'],
  ['OTRO', 'Otro']
];
const NOMBRE_CATEGORIA = Object.fromEntries(CATEGORIAS);
const NOMBRE_ESTADO = { RECIBIDO: 'Recibido', EN_CURSO: 'En curso', RESUELTO: 'Resuelto' };
const CLASE_ESTADO = { RECIBIDO: 'info', EN_CURSO: 'info', RESUELTO: 'ok' };
const MAX_DETALLE = 2000;
const VACIO = { categoria: '', asunto: '', detalle: '', referencia: '', estacionamientoId: '' };

const mensajeError = (err, porDefecto) =>
  err?.response?.data?.detalles?.[0]?.mensaje || err?.response?.data?.error || porDefecto;
const fecha = iso => new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });

function validar(f) {
  if (!f.categoria) return 'Elige una categoría.';
  const asunto = f.asunto.trim().length;
  if (asunto < 5 || asunto > 120) return 'El asunto debe tener entre 5 y 120 caracteres.';
  const detalle = f.detalle.trim().length;
  if (detalle < 10) return 'Cuéntanos un poco más en el detalle (mínimo 10 caracteres).';
  if (detalle > MAX_DETALLE) return `El detalle puede tener hasta ${MAX_DETALLE} caracteres.`;
  return '';
}

export default function ReportarProblema({ rol, onCerrar }) {
  const esDueno = rol === 'CLIENTE';
  const [form, setForm] = useState(VACIO);
  const [recintos, setRecintos] = useState([]);
  const [reportes, setReportes] = useState(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);

  const cargarReportes = () => api.get('/reportes/mios')
    .then(r => setReportes(r.data || []))
    .catch(() => setReportes([]));

  useEffect(() => {
    cargarReportes();
    if (esDueno) api.get('/parking/mine').then(r => setRecintos(r.data || [])).catch(() => setRecintos([]));
  }, [esDueno]);

  const cambiar = campo => e => setForm(f => ({ ...f, [campo]: e.target.value }));

  async function enviar(e) {
    e.preventDefault();
    setError(''); setAviso('');
    const problema = validar(form);
    if (problema) { setError(problema); return; }
    const cuerpo = { categoria: form.categoria, asunto: form.asunto.trim(), detalle: form.detalle.trim() };
    if (!esDueno && form.referencia.trim()) cuerpo.referencia = form.referencia.trim();
    if (esDueno && form.estacionamientoId) cuerpo.estacionamientoId = form.estacionamientoId;
    setEnviando(true);
    try {
      const r = await api.post('/reportes', cuerpo);
      setAviso(r.data?.jiraKey
        ? `Recibimos tu reporte ${r.data.jiraKey}. Te enviamos la confirmación a tu correo.`
        : 'Recibimos tu reporte. Te enviaremos la confirmación a tu correo con su número.');
      setForm(VACIO);
      cargarReportes();
    } catch (err) {
      setError(mensajeError(err, 'No pudimos enviar tu reporte. Intenta de nuevo en unos minutos.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="card reportar-problema" aria-labelledby="reportar-titulo">
      <div className="card-head">
        <h3 id="reportar-titulo"><Icon name="flag" /> Reportar un problema</h3>
        {onCerrar && <button type="button" className="secondary small" onClick={onCerrar}>Cerrar</button>}
      </div>
      <p className="muted">Cuéntanos qué pasó. Nuestro equipo de soporte lo revisará y te escribirá a tu correo si necesita más información.</p>
      {error && <p className="badge off" role="alert">{error}</p>}
      {aviso && <p className="badge ok" role="status">{aviso}</p>}

      <form className="reportar-form" onSubmit={enviar} noValidate>
        <label htmlFor="rep-categoria">Categoría</label>
        <select id="rep-categoria" value={form.categoria} onChange={cambiar('categoria')}>
          <option value="">Elige una categoría</option>
          {CATEGORIAS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>

        <label htmlFor="rep-asunto">Asunto</label>
        <input id="rep-asunto" value={form.asunto} onChange={cambiar('asunto')} maxLength={120} autoComplete="off" />

        <label htmlFor="rep-detalle">Detalle</label>
        <textarea id="rep-detalle" value={form.detalle} onChange={cambiar('detalle')} maxLength={MAX_DETALLE} rows={5}
          aria-describedby="rep-detalle-cuenta" />
        <span id="rep-detalle-cuenta" className="muted small">{form.detalle.length}/{MAX_DETALLE}</span>

        {esDueno
          ? <>
              <label htmlFor="rep-recinto">Estacionamiento (opcional)</label>
              <select id="rep-recinto" value={form.estacionamientoId} onChange={cambiar('estacionamientoId')}>
                <option value="">Ninguno en particular</option>
                {recintos.map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}
              </select>
            </>
          : <>
              <label htmlFor="rep-referencia">Código del ticket o reserva (opcional)</label>
              <input id="rep-referencia" value={form.referencia} onChange={cambiar('referencia')} maxLength={40} autoComplete="off" />
            </>}

        <button type="submit" disabled={enviando}>{enviando ? 'Enviando…' : 'Enviar reporte'}</button>
      </form>

      <h4>Mis reportes</h4>
      {reportes === null && <p className="muted">Cargando…</p>}
      {reportes?.length === 0 && <p className="muted">Aún no has enviado reportes.</p>}
      {reportes?.length > 0 && (
        <ul className="reportes-lista">
          {reportes.map(r => (
            <li key={r.id}>
              <span className="mono">{r.jiraKey || '—'}</span>
              <span>{r.asunto}</span>
              <span className="muted small">{NOMBRE_CATEGORIA[r.categoria] || r.categoria} · {fecha(r.createdAt)}</span>
              <span className={`badge ${CLASE_ESTADO[r.estado] || 'info'}`}>{NOMBRE_ESTADO[r.estado] || r.estado}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
