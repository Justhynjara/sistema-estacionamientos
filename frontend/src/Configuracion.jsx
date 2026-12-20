import SeguridadCuenta from './SeguridadCuenta.jsx';
import Icon from './Icon.jsx';

// Configuración de la cuenta: reúne lo que no se usa a diario (datos de la cuenta, cambiar la
// contraseña, verificación en dos pasos y reportar un problema), para que la barra superior quede
// solo con lo esencial.
export default function Configuracion({ user, onCerrar, onReportar }) {
  return (
    <section className="card configuracion" role="region" aria-labelledby="config-titulo">
      <div className="card-head">
        <h3 id="config-titulo"><Icon name="sliders" /> Configuración</h3>
        <button type="button" className="secondary small" onClick={onCerrar}>Cerrar</button>
      </div>

      <div className="config-seccion">
        <h4>Tu cuenta</h4>
        <dl className="config-datos">
          <dt>Nombre</dt><dd>{user?.nombre}</dd>
          <dt>Correo</dt><dd>{user?.email}</dd>
        </dl>
      </div>

      <SeguridadCuenta embebido />

      {onReportar && (
        <div className="config-seccion">
          <h4>¿Algo no funciona?</h4>
          <p className="muted small">Cuéntanos qué pasó y te avisamos por correo cuando lo revisemos.</p>
          <button type="button" className="secondary" onClick={() => { onCerrar(); onReportar(); }}><Icon name="flag" size={16} />Reportar un problema</button>
        </div>
      )}
    </section>
  );
}
