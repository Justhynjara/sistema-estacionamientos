import { useState } from 'react';
import { api, guardarSesionNativa } from './services/api.js';

// Cambio voluntario de la propia contraseña. Pide la actual y, si la cuenta tiene la verificación
// en dos pasos activa, también un código de la app: así, alguien que solo sepa la contraseña (o
// que encuentre una sesión abierta) no puede cambiarla. El servidor exige lo mismo.
export default function CambiarClave({ mfaActivo }) {
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState('');
  const [listo, setListo] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function guardar(e) {
    e.preventDefault();
    setError(''); setListo(false);
    if (nueva !== confirmar) { setError('Las nuevas contraseñas no coinciden.'); return; }
    setEnviando(true);
    try {
      const body = { passwordActual: actual, passwordNueva: nueva };
      if (mfaActivo) body.codigo = codigo.trim();
      const r = await api.post('/auth/change-password', body);
      // Cambiar la clave cierra las demás sesiones; esta recibe un token nuevo (en la web, por cookie).
      guardarSesionNativa(r.data?.token);
      setActual(''); setNueva(''); setConfirmar(''); setCodigo('');
      setListo(true);
    } catch (err) {
      setError(err?.response?.data?.error || 'No se pudo cambiar la contraseña.');
      setCodigo('');
    } finally { setEnviando(false); }
  }

  return (
    <form onSubmit={guardar} className="cambiar-clave" aria-labelledby="cambiar-clave-titulo">
      <h4 id="cambiar-clave-titulo">Cambiar contraseña</h4>
      {error && <p className="badge off" role="alert">{error}</p>}
      {listo && <p className="badge ok" role="status">Contraseña actualizada. Se cerraron las sesiones abiertas en otros dispositivos.</p>}
      <label htmlFor="cc-actual">Contraseña actual</label>
      <input id="cc-actual" data-clave="" type="password" autoComplete="current-password" value={actual} onChange={e => setActual(e.target.value)} required />
      <label htmlFor="cc-nueva">Nueva contraseña</label>
      <input id="cc-nueva" data-clave="" type="password" autoComplete="new-password" placeholder="Mínimo 8 caracteres" minLength={8} value={nueva} onChange={e => setNueva(e.target.value)} required />
      <label htmlFor="cc-confirmar">Confirmar nueva contraseña</label>
      <input id="cc-confirmar" data-clave="" type="password" autoComplete="new-password" minLength={8} value={confirmar} onChange={e => setConfirmar(e.target.value)} required />
      {mfaActivo && <>
        <label htmlFor="cc-codigo">Código de verificación</label>
        <input id="cc-codigo" className="mono" autoComplete="one-time-code" maxLength={12} placeholder="Código de tu app o de respaldo" value={codigo} onChange={e => setCodigo(e.target.value)} required />
      </>}
      <div className="row-form" style={{ marginTop: 12 }}>
        <button type="submit" disabled={enviando}>{enviando && <span className="spinner" />}Guardar contraseña</button>
      </div>
    </form>
  );
}
