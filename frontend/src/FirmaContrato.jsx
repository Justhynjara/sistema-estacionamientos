import { useEffect, useState } from 'react';
import { api } from './services/api.js';
import Icon, { SignE } from './Icon.jsx';
import Footer from './legal/Footer.jsx';

// Contrato de uso para dueños de estacionamientos. Dos entradas:
// - token: llega desde el correo de aprobación, sin sesión. Al firmar, el servidor envía la copia
//   y el enlace para crear la contraseña.
// - sin token: dueño con sesión iniciada que aún no firma la versión vigente. El servidor le
//   bloquea el resto de la API hasta firmar (ver auth.middleware.js), así que esta es su única salida.
export default function FirmaContrato({ token, onListo, onSalir }) {
  const [datos, setDatos] = useState(null);
  const [errorCarga, setErrorCarga] = useState('');
  const [form, setForm] = useState({ nombre: '', rut: '', empresa: false, razon_social: '', rut_empresa: '', acepto: false });
  const [enviando, setEnviando] = useState(false);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState('');
  const [firmado, setFirmado] = useState(null);

  useEffect(() => {
    const pedido = token ? api.post('/contratos/publico/ver', { token }) : api.get('/contratos/mio');
    pedido
      .then(r => {
        if (!token && !r.data.pendiente) { onListo?.(); return; }
        setDatos(r.data);
        // Lo que ya dio al postular viene escrito; puede corregirlo antes de firmar.
        const p = r.data.prellenado;
        setForm(f => ({
          ...f,
          nombre: r.data.nombre || '',
          ...(p ? { rut: p.rut || '', empresa: !!p.razon_social, razon_social: p.razon_social || '', rut_empresa: p.rut_empresa || '' } : {})
        }));
      })
      .catch(err => setErrorCarga(err.response?.data?.error || 'No se pudo cargar el contrato. Intenta de nuevo en unos minutos.'));
  }, [token]);

  const cambiar = campo => e => setForm(f => ({ ...f, [campo]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function firmar(e) {
    e.preventDefault();
    setError(''); setErrores({});
    if (!form.acepto) { setErrores({ acepto: 'Debes aceptar el contrato para firmarlo' }); return; }
    setEnviando(true);
    const cuerpo = { nombre: form.nombre, rut: form.rut, acepto: true };
    if (form.empresa) Object.assign(cuerpo, { razon_social: form.razon_social, rut_empresa: form.rut_empresa });
    try {
      const r = token
        ? await api.post('/contratos/publico/firmar', { token, ...cuerpo })
        : await api.post('/contratos/mio/firmar', cuerpo);
      if (token) setFirmado(r.data);
      else onListo?.();
    } catch (err) {
      const detalles = err.response?.data?.detalles;
      if (detalles?.length) setErrores(Object.fromEntries(detalles.map(d => [d.campo, d.mensaje])));
      else setError(err.response?.data?.error || 'No se pudo firmar el contrato. Intenta de nuevo.');
    } finally { setEnviando(false); }
  }

  const contrato = datos?.contrato;
  const errorDe = campo => errores[campo] && <span className="contrato-error" id={`err-${campo}`} role="alert">{errores[campo]}</span>;
  const aria = campo => (errores[campo] ? { 'aria-invalid': true, 'aria-describedby': `err-${campo}` } : {});

  return <div className="vidrio">
    <header className="site-header">
      <a className="brand" href="/"><SignE />Estacionados</a>
      {onSalir && <div className="actions"><button type="button" className="secondary small" onClick={onSalir}><Icon name="logout" size={16} />Salir</button></div>}
    </header>
    <main className="container legal contrato">
      {errorCarga && <div className="card"><h1>Contrato</h1><p className="badge off" role="alert">{errorCarga}</p></div>}
      {!errorCarga && !contrato && !firmado && <div className="card" role="status"><span className="spinner" /> Cargando contrato…</div>}

      {firmado && <div className="card" role="status">
        <h1>Contrato firmado</h1>
        <p className="badge ok">Listo: firmaste la versión {firmado.version} del contrato.</p>
        <p>Te enviamos una copia a <strong>{datos?.email}</strong>.{firmado.invitacion ? ' En otro correo te enviamos el enlace para crear tu contraseña y activar tu cuenta.' : ' Ya puedes iniciar sesión con tu cuenta.'}</p>
        {(firmado.copia === 'fallida' || firmado.invitacion === 'fallida') && <p className="badge off">No pudimos enviar uno de los correos. Escríbenos y te lo reenviamos.</p>}
        <button type="button" onClick={() => { window.location.href = '/'; }}>Ir al inicio</button>
      </div>}

      {contrato && !firmado && <>
        <div className="card">
          <p className="contrato-intro">
            {token
              ? 'Tu postulación fue aprobada. Para activar tu cuenta, lee y firma el contrato de uso de la plataforma.'
              : 'Para seguir usando tu panel, lee y firma el contrato de uso de la plataforma.'}
          </p>
          <article className="contrato-texto" tabIndex={0} aria-label="Texto del contrato">
            <h1>{contrato.titulo}</h1>
            <p className="muted small">Versión {contrato.version}</p>
            {contrato.secciones.map(s => <section key={s.titulo}>
              <h2>{s.titulo}</h2>
              {s.parrafos.map((p, i) => <p key={i}>{p}</p>)}
            </section>)}
          </article>
        </div>

        <form className="card contrato-firma" onSubmit={firmar} noValidate>
          <h2>Firma</h2>
          <p className="muted small">Escribir tu nombre y tu RUT y marcar la aceptación equivale a tu firma (firma electrónica simple, Ley N° 19.799). Guardaremos la fecha, la hora y la dirección IP como respaldo.</p>
          {error && <p className="badge off" role="alert">{error}</p>}

          <label htmlFor="ct-nombre">Nombre completo</label>
          <input id="ct-nombre" value={form.nombre} onChange={cambiar('nombre')} maxLength={120} autoComplete="name" required {...aria('nombre')} />
          {errorDe('nombre')}

          <label htmlFor="ct-rut">RUT</label>
          <input id="ct-rut" value={form.rut} onChange={cambiar('rut')} maxLength={15} placeholder="12.345.678-5" inputMode="text" required {...aria('rut')} />
          {errorDe('rut')}

          <label className="contrato-casilla">
            <input type="checkbox" checked={form.empresa} onChange={cambiar('empresa')} />
            <span>Firmo en representación de una empresa</span>
          </label>
          {form.empresa && <>
            <label htmlFor="ct-razon">Razón social de la empresa</label>
            <input id="ct-razon" value={form.razon_social} onChange={cambiar('razon_social')} maxLength={150} {...aria('razon_social')} />
            {errorDe('razon_social')}
            <label htmlFor="ct-rut-empresa">RUT de la empresa</label>
            <input id="ct-rut-empresa" value={form.rut_empresa} onChange={cambiar('rut_empresa')} maxLength={15} placeholder="76.123.456-7" {...aria('rut_empresa')} />
            {errorDe('rut_empresa')}
          </>}

          <label className="contrato-casilla">
            <input type="checkbox" checked={form.acepto} onChange={cambiar('acepto')} {...aria('acepto')} />
            <span>Leí el contrato completo y acepto sus condiciones, incluida mi responsabilidad exclusiva por los vehículos que ingresen a mis recintos (cláusula tercera).</span>
          </label>
          {errorDe('acepto')}

          <button type="submit" disabled={enviando}>{enviando ? <span className="spinner" /> : <Icon name="check" size={16} />}{enviando ? 'Firmando…' : 'Firmar contrato'}</button>
        </form>
      </>}
    </main>
    <Footer />
  </div>;
}
