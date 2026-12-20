import { useEffect, useState } from 'react';
import { api } from './services/api.js';
import QRCodeCanvas from './QRCode.jsx';
import Icon from './Icon.jsx';
import CambiarClave from './CambiarClave.jsx';

// La clave manual se muestra en grupos de 4 (como GitHub), más fácil de copiar a mano.
const agrupar = s => (s || '').match(/.{1,4}/g)?.join(' ') || '';
const mensajeError = (err, porDefecto) => err?.response?.data?.error || porDefecto;

// Verificación en dos pasos de la propia cuenta: activarla (QR + código + códigos de respaldo) o
// desactivarla (contraseña + código). Disponible para todos los roles con sesión. Debajo, el cambio
// de contraseña, que pide además un código cuando la verificación está activa.
// embebido: va dentro de Configuración, sin tarjeta ni botón Cerrar propios.
export default function SeguridadCuenta({ onCerrar, embebido = false }) {
  const [estado, setEstado] = useState('cargando'); // cargando | inactiva | configurando | respaldo | activa | desactivando
  const [config, setConfig] = useState(null);
  const [codigo, setCodigo] = useState('');
  const [password, setPassword] = useState('');
  const [codigos, setCodigos] = useState([]);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    api.get('/auth/me')
      .then(r => setEstado(r.data?.mfaActivo ? 'activa' : 'inactiva'))
      .catch(() => { setEstado('inactiva'); setError('No pudimos leer el estado de tu cuenta. Intenta de nuevo.'); });
  }, []);

  async function empezar() {
    setError(''); setEnviando(true);
    try {
      const r = await api.post('/auth/mfa/configurar');
      setConfig(r.data); setCodigo(''); setEstado('configurando');
    } catch (err) { setError(mensajeError(err, 'No se pudo iniciar la configuración')); }
    finally { setEnviando(false); }
  }

  async function activar(e) {
    e.preventDefault();
    setError(''); setEnviando(true);
    try {
      const r = await api.post('/auth/mfa/activar', { codigo: codigo.trim() });
      setCodigos(r.data.codigosRespaldo || []); setConfig(null); setEstado('respaldo');
    } catch (err) { setError(mensajeError(err, 'El código no coincide')); setCodigo(''); }
    finally { setEnviando(false); }
  }

  async function desactivar(e) {
    e.preventDefault();
    setError(''); setEnviando(true);
    try {
      await api.post('/auth/mfa/desactivar', { password, codigo: codigo.trim() });
      setPassword(''); setCodigo(''); setEstado('inactiva');
    } catch (err) { setError(mensajeError(err, 'No se pudo desactivar')); }
    finally { setEnviando(false); }
  }

  async function copiarCodigos() {
    try { await navigator.clipboard.writeText(codigos.join('\n')); setCopiado(true); }
    catch { setCopiado(false); }
  }

  return (
    <section className={embebido ? 'config-seccion seguridad-cuenta' : 'card seguridad-cuenta'} aria-labelledby="seguridad-titulo">
      {embebido
        ? <h4 id="seguridad-titulo">Verificación en dos pasos</h4>
        : <div className="card-head">
            <h3 id="seguridad-titulo"><Icon name="shield" /> Seguridad de tu cuenta</h3>
            {onCerrar && <button type="button" className="secondary small" onClick={onCerrar}>Cerrar</button>}
          </div>}
      {error && <p className="badge off" role="alert">{error}</p>}

      {estado === 'cargando' && <p className="muted" role="status">Cargando…</p>}

      {estado === 'inactiva' && (
        <>
          <p>Con la <strong>verificación en dos pasos</strong>, además de tu contraseña se te pedirá un código de 6 dígitos de una app en tu teléfono (Google Authenticator, Microsoft Authenticator, Authy o 1Password). Si alguien obtiene tu contraseña, igual no podrá entrar.</p>
          <button type="button" onClick={empezar} disabled={enviando}>{enviando ? <span className="spinner" /> : <Icon name="shield" />}Activar verificación en dos pasos</button>
        </>
      )}

      {estado === 'configurando' && config && (
        <form onSubmit={activar} className="mfa-config">
          <ol className="mfa-pasos">
            <li>Abre tu app de autenticación y escanea este código QR.</li>
          </ol>
          <QRCodeCanvas value={config.otpauth} size={200} label="Código QR para tu app de autenticación" />
          <p className="muted small">¿No puedes escanearlo? Ingresa esta clave en la app:</p>
          <p className="mono mfa-clave">{agrupar(config.secreto)}</p>
          <ol className="mfa-pasos" start={2}>
            <li><label htmlFor="mfa-activar-codigo">Código de 6 dígitos</label> que muestra la app:</li>
          </ol>
          <div className="row-form">
            <input id="mfa-activar-codigo" className="mono" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7}
              value={codigo} onChange={e => setCodigo(e.target.value)} required />
            <button type="submit" disabled={enviando}>{enviando ? <span className="spinner" /> : <Icon name="check" />}Activar</button>
            <button type="button" className="secondary" onClick={() => { setEstado('inactiva'); setConfig(null); setError(''); }}>Cancelar</button>
          </div>
        </form>
      )}

      {estado === 'respaldo' && (
        <>
          <p className="badge ok" role="status">Verificación en dos pasos activada.</p>
          <p><strong>Guarda estos códigos de respaldo</strong> en un lugar seguro (un gestor de contraseñas o papel). Si pierdes el teléfono, cada uno te deja entrar una vez. <strong>No volverás a ver estos códigos.</strong></p>
          <ul className="mfa-respaldo mono" aria-label="Códigos de respaldo">
            {codigos.map(c => <li key={c}>{c}</li>)}
          </ul>
          <div className="row-form">
            <button type="button" className="secondary" onClick={copiarCodigos}><Icon name="copy" />{copiado ? 'Copiados' : 'Copiar códigos'}</button>
            <button type="button" onClick={() => { setCodigos([]); setEstado('activa'); }}>Ya los guardé</button>
          </div>
        </>
      )}

      {estado === 'activa' && (
        <>
          <p><span className="badge ok">Verificación en dos pasos activa</span></p>
          <p className="muted small">Al iniciar sesión se te pedirá el código de tu app. Si pierdes el teléfono, usa un código de respaldo o pide a un administrador que la restablezca.</p>
          <button type="button" className="secondary" onClick={() => { setEstado('desactivando'); setError(''); }}>Desactivar</button>
        </>
      )}

      {estado === 'desactivando' && (
        <form onSubmit={desactivar}>
          <p>Para desactivarla confirma tu contraseña y un código actual.</p>
          <label htmlFor="mfa-des-clave">Tu contraseña</label>
          <input id="mfa-des-clave" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
          <label htmlFor="mfa-des-codigo">Código de la app o de respaldo</label>
          <input id="mfa-des-codigo" className="mono" autoComplete="one-time-code" maxLength={12} value={codigo} onChange={e => setCodigo(e.target.value)} required />
          <div className="row-form" style={{ marginTop: 12 }}>
            <button type="submit" className="danger" disabled={enviando}>{enviando && <span className="spinner" />}Confirmar desactivación</button>
            <button type="button" className="secondary" onClick={() => { setEstado('activa'); setError(''); }}>Cancelar</button>
          </div>
        </form>
      )}

      {estado !== 'cargando' && <CambiarClave mfaActivo={['activa', 'desactivando', 'respaldo'].includes(estado)} />}
    </section>
  );
}
