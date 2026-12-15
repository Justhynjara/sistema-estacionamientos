import { useEffect, useRef, useState } from 'react';
import { api } from './services/api.js';
import LocationPicker from './LocationPicker.jsx';
import { comprimirImagen } from './utils/imageCompress.js';
import Icon from './Icon.jsx';

const MAX_FOTOS = 4;

const initialForm = {
  nombre_solicitante: '', email: '', telefono: '',
  rut_solicitante: '', empresa: false, razon_social: '', rut_empresa: '',
  nombre_establecimiento: '', direccion: '',
  precio_minuto: '', tarifa_minima: '', cupo_estimado: '', descripcion: '',
  sitio_web: '' // señuelo antibot: campo oculto que una persona real nunca llena
};

export default function SolicitudClienteForm({ onCerrar }) {
  const [form, setForm] = useState(initialForm);
  const [ubicacion, setUbicacion] = useState(null);
  const [fotos, setFotos] = useState([]);
  const [comprimiendo, setComprimiendo] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [enviado, setEnviado] = useState(false);
  const tituloRef = useRef(null);

  // Al abrir el formulario el foco va al título, para que el lector de pantalla anuncie dónde está.
  useEffect(() => { tituloRef.current?.focus(); }, []);

  async function agregarFotos(e) {
    const archivos = Array.from(e.target.files || []);
    e.target.value = '';
    if (!archivos.length) return;
    if (fotos.length + archivos.length > MAX_FOTOS) {
      setError(`Puedes subir hasta ${MAX_FOTOS} fotos`);
      return;
    }
    setComprimiendo(true); setError('');
    // Una imagen que no se puede leer no descarta las demás: se agregan las válidas y se nombra la que falló.
    const resultados = await Promise.allSettled(archivos.map(comprimirImagen));
    const nuevas = resultados.filter(r => r.status === 'fulfilled').map(r => r.value);
    const fallidas = archivos.filter((_, i) => resultados[i].status === 'rejected').map(a => a.name);
    setFotos(f => [...f, ...nuevas]);
    if (fallidas.length) setError(`No se pudo leer como imagen: ${fallidas.join(', ')}`);
    setComprimiendo(false);
  }

  function quitarFoto(i) {
    setFotos(f => f.filter((_, idx) => idx !== i));
  }

  async function enviar(e) {
    e.preventDefault();
    setError('');
    if (!ubicacion) { setError('Marca la ubicación del estacionamiento en el mapa'); return; }
    setLoading(true);
    try {
      const { empresa, ...datos } = form;
      await api.post('/solicitudes', {
        ...datos,
        razon_social: empresa ? form.razon_social : '',
        rut_empresa: empresa ? form.rut_empresa : '',
        latitud: ubicacion.lat,
        longitud: ubicacion.lng,
        precio_minuto: Number(form.precio_minuto),
        tarifa_minima: Number(form.tarifa_minima || 0),
        cupo_estimado: Number(form.cupo_estimado),
        fotos
      });
      setEnviado(true);
    } catch (err) {
      setError(err.response?.data?.detalles?.[0]?.mensaje || err.response?.data?.error || 'No se pudo enviar la solicitud. Intenta nuevamente.');
    } finally {
      setLoading(false);
    }
  }

  if (enviado) {
    return (
      <div className="card centrado">
        <h2><Icon name="checkCircle" size={22} /> Solicitud enviada</h2>
        <p>Nuestro equipo de soporte revisará tu postulación y los requisitos de tu estacionamiento. Te contactaremos a <strong>{form.email}</strong> con el resultado.</p>
        <p className="muted">Si es aprobada, un administrador creará tu usuario de acceso y luego un equipo coordinará la instalación y configuración en terreno.</p>
        <button type="button" onClick={onCerrar}>Volver</button>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2 ref={tituloRef} tabIndex={-1}>Datos de tu estacionamiento</h2>
          <p className="lead" style={{ marginBottom: 0 }}>Nuestro equipo de soporte revisará los datos y fotos para validar que cumple los requisitos.</p>
        </div>
        <button type="button" className="secondary small" onClick={onCerrar}>Cerrar</button>
      </div>
      {error && <p className="badge off" role="alert">{error}</p>}
      <form onSubmit={enviar}>
        {/* Señuelo antibot: fuera de la pantalla y sin tabulador, así que ninguna persona lo ve ni
            lo llena; un bot que autocompleta todos los campos del formulario, sí. */}
        <input
          type="text"
          name="sitio_web"
          value={form.sitio_web}
          onChange={e => setForm({ ...form, sitio_web: e.target.value })}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }}
        />
        <div className="row-form">
          <input placeholder="Tu nombre" aria-label="Tu nombre" value={form.nombre_solicitante} onChange={e => setForm({ ...form, nombre_solicitante: e.target.value })} required />
          <input type="email" placeholder="Tu email" aria-label="Tu email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required />
          <input type="tel" placeholder="Teléfono (opcional)" aria-label="Teléfono" pattern="[+]?[0-9 ().-]{8,20}" title="Por ejemplo: +56 9 1234 5678" value={form.telefono} onChange={e => setForm({ ...form, telefono: e.target.value })} />
        </div>
        {/* El RUT se usa para completar el contrato del dueño si la postulación se aprueba. */}
        <div className="row-form">
          <input placeholder="Tu RUT (ej: 12.345.678-5)" aria-label="Tu RUT" autoComplete="off" maxLength={15} value={form.rut_solicitante} onChange={e => setForm({ ...form, rut_solicitante: e.target.value })} required />
        </div>
        <label className="check-inline">
          <input type="checkbox" checked={form.empresa} onChange={e => setForm({ ...form, empresa: e.target.checked })} />
          <span>Postulo en representación de una empresa</span>
        </label>
        {form.empresa && (
          <div className="row-form">
            <input placeholder="Razón social" aria-label="Razón social" maxLength={150} value={form.razon_social} onChange={e => setForm({ ...form, razon_social: e.target.value })} required />
            <input placeholder="RUT de la empresa" aria-label="RUT de la empresa" maxLength={15} value={form.rut_empresa} onChange={e => setForm({ ...form, rut_empresa: e.target.value })} required />
          </div>
        )}
        <input placeholder="Nombre del establecimiento" aria-label="Nombre del establecimiento" value={form.nombre_establecimiento} onChange={e => setForm({ ...form, nombre_establecimiento: e.target.value })} required />
        <input placeholder="Dirección" aria-label="Dirección" value={form.direccion} onChange={e => setForm({ ...form, direccion: e.target.value })} required />
        <LocationPicker value={ubicacion} onChange={setUbicacion} />
        <div className="row-form">
          <input type="number" min="0" step="any" placeholder="Precio por minuto (CLP)" aria-label="Precio por minuto" max="100000" value={form.precio_minuto} onChange={e => setForm({ ...form, precio_minuto: e.target.value })} required />
          <input type="number" min="0" step="any" placeholder="Valor base mínimo (CLP)" aria-label="Valor base mínimo" max="10000000" value={form.tarifa_minima} onChange={e => setForm({ ...form, tarifa_minima: e.target.value })} />
        </div>
        <div className="row-form">
          <input type="number" min="1" placeholder="Cupos estimados" aria-label="Cupos estimados" value={form.cupo_estimado} onChange={e => setForm({ ...form, cupo_estimado: e.target.value })} required />
        </div>
        <textarea
          placeholder="Cuéntanos más: horarios, tipo de vehículos, seguridad, techado, etc. (opcional)"
          value={form.descripcion}
          onChange={e => setForm({ ...form, descripcion: e.target.value })}
          rows={3}
          aria-label="Descripción del estacionamiento"
        />

        <label htmlFor="solicitud-fotos">Fotos de la ubicación y el establecimiento (hasta {MAX_FOTOS})</label>
        <div className="row-form" style={{ marginTop: 6 }}>
          <input id="solicitud-fotos" type="file" accept="image/*" multiple onChange={agregarFotos} disabled={comprimiendo || fotos.length >= MAX_FOTOS} />
          {comprimiendo && <span className="spinner" />}
        </div>
        {fotos.length > 0 && (
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(110px,1fr))', marginBottom: 14 }}>
            {fotos.map((f, i) => (
              <div key={i} style={{ position: 'relative' }}>
                <img src={f} alt={`Foto ${i + 1} adjuntada`} style={{ width: '100%', borderRadius: 6, border: '1px solid var(--rule)', display: 'block' }} />
                <button type="button" className="secondary small" onClick={() => quitarFoto(i)} aria-label={`Quitar foto ${i + 1}`} title={`Quitar foto ${i + 1}`} style={{ position: 'absolute', top: 6, right: 6, padding: 5 }}><Icon name="x" size={14} /></button>
              </div>
            ))}
          </div>
        )}

        <button disabled={loading || comprimiendo} style={{ marginTop: 6 }}>{loading ? <span className="spinner" /> : <Icon name="mail" />}Enviar solicitud</button>
      </form>
    </div>
  );
}
