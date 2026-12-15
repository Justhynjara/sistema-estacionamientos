import { useEffect, useState } from 'react';
import { api } from './services/api.js';
import { formatTarifa } from './utils/tarifa.js';
import Icon from './Icon.jsx';

const MAX_COMENTARIO = 1000;

// Resumen para soporte de lo que pasó después de guardar la revisión (cuenta y correos).
export function resumenRevision(r, emailCuenta) {
  const partes = [r.estado === 'APROBADA' ? 'Solicitud aprobada.' : 'Solicitud rechazada.'];
  if (r.cuenta === 'creada') partes.push(`Se creó la cuenta de ${emailCuenta}.`);
  if (r.cuenta === 'pendiente') partes.push(`${emailCuenta} ya tenía una cuenta de dueño sin activar.`);
  if (r.cuenta === 'existente') partes.push(`Se asignó a la cuenta de dueño de ${emailCuenta}.`);
  if (r.cuenta === 'conflicto') partes.push(`${emailCuenta} pertenece a otro tipo de cuenta: no se creó la cuenta. Avísale al administrador.`);
  const envio = r.tipoEnvio === 'contrato' ? 'el contrato' : 'el enlace de activación';
  if (r.invitacion === 'enviada') partes.push(r.tipoEnvio === 'contrato'
    ? 'Se envió el contrato: al firmarlo, recibirá el enlace de activación.'
    : 'Se envió el enlace de activación.');
  if (r.invitacion === 'fallida') partes.push(`No se pudo enviar ${envio}: el administrador puede reenviarlo desde Usuarios.`);
  if (r.notificacion === 'enviada') partes.push('Se avisó al postulante por correo.');
  if (r.notificacion === 'fallida') partes.push('No se pudo enviar el correo al postulante: avísale por teléfono.');
  if (r.notificacion === 'simulada') partes.push('El correo no está configurado: avísale al postulante por otro medio.');
  const problema = r.cuenta === 'conflicto' || r.invitacion === 'fallida' || ['fallida', 'simulada'].includes(r.notificacion);
  return { texto: partes.join(' '), problema };
}

const ESTADO_LABEL = {
  PENDIENTE: { texto: 'Pendiente', cls: 'info' },
  APROBADA: { texto: 'Aprobada', cls: 'ok' },
  RECHAZADA: { texto: 'Rechazada', cls: 'off' },
  PROCESADA: { texto: 'Procesada', cls: 'ok' }
};

function RevisionSolicitud({ id, onRevisado }) {
  const [detalle, setDetalle] = useState(null);
  const [comentario, setComentario] = useState('');
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [crearCuenta, setCrearCuenta] = useState(true);
  const [cuenta, setCuenta] = useState({ nombre: '', email: '' });

  useEffect(() => {
    api.get(`/solicitudes/${id}`).then(r => {
      setDetalle(r.data);
      // Por defecto, la cuenta del dueño usa los datos del postulante; soporte puede corregirlos.
      setCuenta({ nombre: r.data.nombre_solicitante || '', email: r.data.email || '' });
    });
  }, [id]);

  async function revisar(estado) {
    setError('');
    // Un rechazo sin motivo deja al solicitante sin saber qué corregir (la API también lo exige).
    if (estado === 'RECHAZADA' && !comentario.trim()) { setError('Escribe el motivo del rechazo para el solicitante.'); return; }
    const conCuenta = estado === 'APROBADA' && crearCuenta;
    if (conCuenta && (cuenta.nombre.trim().length < 2 || !/^\S+@\S+\.\S+$/.test(cuenta.email.trim()))) {
      setError('Revisa el nombre y el correo de la cuenta del dueño.'); return;
    }
    setLoading(estado);
    try {
      const body = { estado, comentario: comentario.trim() || null };
      if (estado === 'APROBADA') body.cuenta = conCuenta ? { nombre: cuenta.nombre.trim(), email: cuenta.email.trim() } : false;
      const r = await api.patch(`/solicitudes/${id}/revision`, body);
      onRevisado(resumenRevision(r.data, conCuenta ? cuenta.email.trim().toLowerCase() : ''));
    } catch (err) {
      setError(err.response?.data?.detalles?.[0]?.mensaje || err.response?.data?.error || 'No se pudo registrar la revisión');
    }
    finally { setLoading(''); }
  }

  if (!detalle) return <p className="loading-line"><span className="spinner" />Cargando...</p>;

  return (
    <div className="card">
      <h3>{detalle.nombre_establecimiento}</h3>
      <p><strong>Solicitante:</strong> {detalle.nombre_solicitante} — {detalle.email}{detalle.telefono ? ` — ${detalle.telefono}` : ''}{detalle.rut_solicitante ? ` — RUT ${detalle.rut_solicitante}` : ''}</p>
      {detalle.razon_social && <p><strong>Empresa:</strong> {detalle.razon_social} — RUT {detalle.rut_empresa}</p>}
      <p><strong>Dirección:</strong> {detalle.direccion}{detalle.latitud ? ` (${Number(detalle.latitud).toFixed(5)}, ${Number(detalle.longitud).toFixed(5)})` : ''}</p>
      <p><strong>Tarifa propuesta:</strong> {formatTarifa(detalle)} &nbsp; <strong>Cupos estimados:</strong> {detalle.cupo_estimado}</p>
      {detalle.descripcion && <p><strong>Descripción del solicitante:</strong> {detalle.descripcion}</p>}

      {detalle.fotos?.length > 0 ? (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>
          {detalle.fotos.map((f, i) => (
            <img key={i} src={f} alt={`Foto ${i + 1} de ${detalle.nombre_establecimiento}`} style={{ width: '100%', borderRadius: 6, border: '1px solid var(--rule)' }} />
          ))}
        </div>
      ) : <p className="badge off">No adjuntó fotos</p>}

      <div style={{ marginTop: 14 }}>
        <p style={{ fontWeight: 600, marginBottom: 4 }}>Checklist sugerido antes de aprobar:</p>
        <ul className="muted small" style={{ margin: '0 0 12px', paddingLeft: 20 }}>
          <li>¿Las fotos muestran un espacio real y accesible para vehículos?</li>
          <li>¿La dirección y ubicación en el mapa coinciden con las fotos?</li>
          <li>¿La tarifa (precio por minuto y valor base mínimo) y los cupos declarados son razonables para la zona?</li>
          <li>¿Los datos de contacto (email/teléfono) son válidos y responden?</li>
        </ul>
      </div>

      {detalle.estado === 'PENDIENTE' ? (
        <>
          <textarea
            placeholder="Comentario para el solicitante (obligatorio si rechazas)"
            value={comentario}
            onChange={e => setComentario(e.target.value)}
            rows={2}
            maxLength={MAX_COMENTARIO}
            aria-label="Comentario de la revisión"
            aria-describedby="comentario-contador"
          />
          <p id="comentario-contador" className="muted small" style={{ margin: '2px 0 8px' }}>{comentario.length} / {MAX_COMENTARIO} caracteres</p>
          <fieldset className="cuenta-duenio" style={{ border: '1px solid var(--rule)', borderRadius: 8, padding: '10px 14px', margin: '0 0 12px' }}>
            <legend className="small" style={{ fontWeight: 600, padding: '0 6px' }}>Cuenta del dueño (al aprobar)</legend>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
              <input type="checkbox" checked={crearCuenta} onChange={e => setCrearCuenta(e.target.checked)} />
              Crear o asignar la cuenta del dueño y enviarle el acceso (el contrato, si corresponde)
            </label>
            {crearCuenta && (
              <div className="row-form">
                <input value={cuenta.nombre} onChange={e => setCuenta({ ...cuenta, nombre: e.target.value })} maxLength={120} aria-label="Nombre de la cuenta del dueño" placeholder="Nombre" />
                <input type="email" value={cuenta.email} onChange={e => setCuenta({ ...cuenta, email: e.target.value })} maxLength={180} aria-label="Correo de la cuenta del dueño" placeholder="Correo" />
              </div>
            )}
            <p className="muted small" style={{ margin: '6px 0 0' }}>
              {crearCuenta
                ? 'Si el correo ya es de un dueño registrado, la solicitud se le asigna a esa cuenta.'
                : 'Sin cuenta: el administrador deberá crearla antes de habilitar el estacionamiento.'}
            </p>
          </fieldset>
          {error && <p className="badge off" role="alert">{error}</p>}
          <div className="row-form">
            <button type="button" onClick={() => revisar('APROBADA')} disabled={!!loading}>{loading === 'APROBADA' ? <span className="spinner" /> : <Icon name="check" />}Aprobar</button>
            <button type="button" className="danger" onClick={() => revisar('RECHAZADA')} disabled={!!loading} style={{ marginLeft: 12 }}>{loading === 'RECHAZADA' ? <span className="spinner" /> : <Icon name="x" />}Rechazar</button>
          </div>
        </>
      ) : (
        // Ya revisada: se muestra la decisión tomada en vez de botones que la API igual rechazaría.
        <div>
          <p><strong>Estado:</strong> <span className={'badge ' + ESTADO_LABEL[detalle.estado].cls}>{ESTADO_LABEL[detalle.estado].texto}</span></p>
          <p><strong>Comentario de soporte:</strong> {detalle.comentario_soporte || 'Sin comentario'}</p>
        </div>
      )}
    </div>
  );
}

export default function SoportePanel() {
  const [solicitudes, setSolicitudes] = useState([]);
  const [filtro, setFiltro] = useState('PENDIENTE');
  const [seleccionadaId, setSeleccionadaId] = useState(null);
  const [aviso, setAviso] = useState(null);

  function cargar() {
    api.get('/solicitudes', { params: { estado: filtro || undefined } }).then(r => setSolicitudes(r.data));
    setSeleccionadaId(null);
  }
  useEffect(() => { cargar(); }, [filtro]);

  return (
    <div>
      <div className="card">
        <h2>Solicitudes de nuevos estacionamientos</h2>
        <p className="lead">Revisa los datos y fotos de cada postulación para validar si cumple los requisitos antes de aprobarla.</p>
        <div className="row-form">
          <select value={filtro} onChange={e => setFiltro(e.target.value)} aria-label="Filtrar por estado">
            <option value="PENDIENTE">Pendientes</option>
            <option value="APROBADA">Aprobadas</option>
            <option value="RECHAZADA">Rechazadas</option>
            <option value="PROCESADA">Procesadas</option>
            <option value="">Todas</option>
          </select>
        </div>
      </div>

      {/* La key reinicia el componente al cambiar de solicitud: sin ella, el comentario escrito para
          una se arrastraba a la siguiente y se enviaba al solicitante equivocado. */}
      {aviso && <p className={'badge ' + (aviso.problema ? 'off' : 'ok')} role="status" style={{ display: 'block', margin: '0 0 12px' }}>{aviso.texto}</p>}
      {seleccionadaId && <RevisionSolicitud key={seleccionadaId} id={seleccionadaId} onRevisado={r => { setAviso(r); cargar(); }} />}

      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Establecimiento</th><th>Solicitante</th><th>Fecha</th><th>Estado</th><th><span className="sr-only">Acción</span></th></tr></thead>
          <tbody>
            {solicitudes.map(s => (
              <tr key={s.id}>
                <td>{s.nombre_establecimiento}</td>
                <td>{s.nombre_solicitante}</td>
                <td className="mono">{new Date(s.created_at).toLocaleDateString('es-CL')}</td>
                <td><span className={'badge ' + ESTADO_LABEL[s.estado].cls}>{ESTADO_LABEL[s.estado].texto}</span></td>
                <td className="acciones"><button type="button" className="secondary small" onClick={() => { setAviso(null); setSeleccionadaId(s.id); }}>Revisar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {solicitudes.length === 0 && <div className="empty-state">No hay solicitudes en este estado.</div>}
      </div>
    </div>
  );
}
