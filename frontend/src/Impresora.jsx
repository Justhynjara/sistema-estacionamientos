import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { imprimirTicket } from './utils/print.js';
import { compartirTicket, puedeCompartirImagen } from './utils/ticketImagen.js';
import { armarTicket, conectarImpresora, enviarAImpresora, impresoraConectada, impresoraSoportada, quitarImpresora } from './utils/impresora.js';

// Con una impresora térmica conectada, el ticket sale directo; si no, por el diálogo del navegador.
// En el celular también se puede pasar como imagen de 58 mm a una app de impresión.
export function BotonImprimir({ datos, children, className, iconSize }) {
  const [estado, setEstado] = useState(''); // '' | enviando | error | errorImagen
  const porNavegador = () => imprimirTicket({ ...datos, termica: true });
  async function compartir() {
    setEstado('');
    try { await compartirTicket(datos); } catch { setEstado('errorImagen'); }
  }
  async function imprimir() {
    if (!impresoraSoportada()) return porNavegador();
    const puerto = await impresoraConectada();
    if (!puerto) return porNavegador();
    setEstado('enviando');
    try { await enviarAImpresora(puerto, armarTicket(datos)); setEstado(''); } catch { setEstado('error'); }
  }
  return (
    <>
      <button type="button" className={className} onClick={imprimir} disabled={estado === 'enviando'}>
        {estado === 'enviando' ? <span className="spinner" /> : <Icon name="printer" size={iconSize} />}{children}
      </button>
      {puedeCompartirImagen() && <button type="button" className="secondary small" onClick={compartir}>Enviar a app de impresión</button>}
      {estado === 'errorImagen' && <span className="small" role="alert">No se pudo compartir el ticket. Intenta con el botón de imprimir.</span>}
      {estado === 'error' && (
        <>
          <button type="button" className="secondary small" onClick={() => { setEstado(''); porNavegador(); }}>Usar otra impresora</button>
          <span className="small" role="alert">No se pudo imprimir. Revisa que la impresora esté encendida, cerca y con papel, e intenta de nuevo.</span>
        </>
      )}
    </>
  );
}

export function ConexionImpresora() {
  const [conectada, setConectada] = useState(null); // null: aún no se sabe
  const [error, setError] = useState('');
  useEffect(() => {
    let vigente = true;
    impresoraConectada().then(p => vigente && setConectada(!!p));
    return () => { vigente = false; };
  }, []);
  // Brave, Firefox y otros no permiten la conexión directa. En el celular queda la app de impresión.
  if (!impresoraSoportada()) {
    return puedeCompartirImagen() ? null : <p className="muted small" style={{ margin: '14px 0 0' }}>Para imprimir directo en una impresora térmica, abre esta página en Chrome o Edge.</p>;
  }
  if (conectada === null) return null;

  async function conectar() {
    setError('');
    try { if (await conectarImpresora()) setConectada(true); } catch { setError('El navegador no permitió conectar la impresora.'); }
  }
  async function quitar() {
    setError('');
    try { await quitarImpresora(); setConectada(false); } catch { setError('No se pudo quitar la impresora.'); }
  }
  return (
    <div className="row-form" style={{ marginTop: 14, alignItems: 'center' }}>
      <span className="muted small" role="status">{conectada ? 'Impresora de tickets elegida: imprime directo.' : 'Imprime tickets directo en una impresora térmica de 58 mm.'}</span>
      <button type="button" className="secondary small" onClick={conectar}><Icon name="printer" size={16} />{conectada ? 'Cambiar impresora' : 'Conectar impresora'}</button>
      {conectada && <button type="button" className="secondary small" onClick={quitar}>Quitar impresora</button>}
      {error && <span className="small" role="alert">{error}</span>}
    </div>
  );
}
