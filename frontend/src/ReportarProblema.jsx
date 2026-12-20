import { useEffect, useRef, useState } from 'react';
import { api } from './services/api.js';
import Icon from './Icon.jsx';

// Reportar un problema. Cada reporte se convierte en un ticket de soporte en Jira.
// - Con sesión (dueños): datos de la cuenta, estacionamiento opcional y «Mis reportes» con su estado.
// - `publico` (conductores, que usan la web sin cuenta): piden nombre y correo; el seguimiento va por correo.

export const CATEGORIAS = [
  ['CONSULTA', 'Consulta o solicitud'],
  ['PAGO', 'Pago'],
  ['RESERVA', 'Reserva o ticket'],
  ['CUENTA', 'Acceso a la cuenta'],
  ['ESTACIONAMIENTO', 'Estacionamiento'],
  ['OTRO', 'Otro']
];
export const NOMBRE_CATEGORIA = Object.fromEntries(CATEGORIAS);
export const NOMBRE_ESTADO = { RECIBIDO: 'Recibido', EN_CURSO: 'En curso', RESUELTO: 'Resuelto' };
export const CLASE_ESTADO = { RECIBIDO: 'info', EN_CURSO: 'info', RESUELTO: 'ok' };
const MAX_DETALLE = 2000;
const VACIO = { nombre: '', email: '', categoria: '', asunto: '', detalle: '', referencia: '', estacionamientoId: '', sitio: '' };
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const mensajeError = (err, porDefecto) =>
  err?.response?.data?.detalles?.[0]?.mensaje || err?.response?.data?.error || porDefecto;
const fecha = iso => new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });

function validar(f, publico) {
  if (publico) {
    if (f.nombre.trim().length < 2) return 'Escribe tu nombre.';
    if (!CORREO.test(f.email.trim())) return 'Escribe un correo válido para poder responderte.';
  }
  if (!f.categoria) return 'Elige una categoría.';
  const asunto = f.asunto.trim().length;
  if (asunto < 5 || asunto > 120) return 'El asunto debe tener entre 5 y 120 caracteres.';
  const detalle = f.detalle.trim().length;
  if (detalle < 10) return 'Cuéntanos un poco más en el detalle (mínimo 10 caracteres).';
  if (detalle > MAX_DETALLE) return `El detalle puede tener hasta ${MAX_DETALLE} caracteres.`;
  return '';
}

// mostrarLista=false: dentro de la pestaña Soporte, que ya lista las solicitudes. onEnviado: avisa el envío.
export default function ReportarProblema({ rol, publico = false, referenciaInicial = '', titulo = 'Reportar un problema', onCerrar, mostrarLista = true, onEnviado }) {
  const esDueno = !publico && rol === 'CLIENTE';
  const [form, setForm] = useState(() => ({ ...VACIO, referencia: referenciaInicial || '' }));
  const [recintos, setRecintos] = useState([]);
  const [reportes, setReportes] = useState(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  const mensajeRef = useRef(null);

  // El aviso está arriba del formulario; en el celular el botón Enviar queda lejos, así que se lleva
  // la vista hasta el mensaje (éxito o error) para que no pase inadvertido.
  useEffect(() => {
    if (aviso || error) mensajeRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [aviso, error]);

  const cargarReportes = () => api.get('/reportes/mios')
    .then(r => setReportes(r.data || []))
    .catch(() => setReportes([]));

  useEffect(() => {
    if (publico) return;
    if (mostrarLista) cargarReportes();
    if (esDueno) api.get('/parking/mine').then(r => setRecintos(r.data || [])).catch(() => setRecintos([]));
  }, [esDueno, publico, mostrarLista]);

  const cambiar = campo => e => setForm(f => ({ ...f, [campo]: e.target.value }));

  async function enviar(e) {
    e.preventDefault();
    setError(''); setAviso('');
    const problema = validar(form, publico);
    if (problema) { setError(problema); return; }
    const cuerpo = { categoria: form.categoria, asunto: form.asunto.trim(), detalle: form.detalle.trim() };
    if (publico) {
      cuerpo.nombre = form.nombre.trim();
      cuerpo.email = form.email.trim();
      if (form.sitio) cuerpo.sitio = form.sitio;
    }
    if (!esDueno && form.referencia.trim()) cuerpo.referencia = form.referencia.trim();
    if (esDueno && form.estacionamientoId) cuerpo.estacionamientoId = form.estacionamientoId;
    setEnviando(true);
    try {
      const r = await api.post(publico ? '/reportes/publico' : '/reportes', cuerpo);
      setAviso(r.data?.jiraKey
        ? `Recibimos tu reporte ${r.data.jiraKey}. Te enviamos la confirmación a tu correo.`
        : 'Recibimos tu reporte. Te enviaremos la confirmación a tu correo con su número.');
      setForm(VACIO);
      if (!publico && mostrarLista) cargarReportes();
      onEnviado?.(r.data);
    } catch (err) {
      setError(mensajeError(err, 'No pudimos enviar tu reporte. Intenta de nuevo en unos minutos.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="card reportar-problema" aria-labelledby="reportar-titulo">
      <div className="card-head">
        <h3 id="reportar-titulo"><Icon name="flag" /> {titulo}</h3>
        {onCerrar && <button type="button" className="secondary small" onClick={onCerrar}>Volver</button>}
      </div>
      <p className="muted">Cuéntanos qué pasó. Nuestro equipo de soporte lo revisará y te escribirá a tu correo si necesita más información.</p>
      <div ref={mensajeRef} className="reportar-mensajes">
        {error && <p className="badge off" role="alert">{error}</p>}
        {aviso && <p className="badge ok" role="status">{aviso}</p>}
      </div>

      <form className="reportar-form" onSubmit={enviar} noValidate>
        {publico && <>
          <label htmlFor="rep-nombre">Tu nombre</label>
          <input id="rep-nombre" value={form.nombre} onChange={cambiar('nombre')} maxLength={120} autoComplete="name" />
          <label htmlFor="rep-email">Tu correo</label>
          <input id="rep-email" type="email" value={form.email} onChange={cambiar('email')} maxLength={180} autoComplete="email" />
          {/* Campo trampa: invisible para personas y lectores de pantalla; los bots lo rellenan. */}
          <div className="campo-trampa" aria-hidden="true">
            <label htmlFor="rep-sitio">Sitio web</label>
            <input id="rep-sitio" name="sitio" tabIndex={-1} autoComplete="off" value={form.sitio} onChange={cambiar('sitio')} />
          </div>
        </>}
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

      {!publico && mostrarLista && <>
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
      </>}
    </section>
  );
}
