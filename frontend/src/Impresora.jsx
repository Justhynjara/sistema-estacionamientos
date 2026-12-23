import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { imprimirTicket } from './utils/print.js';
import { compartirTicket, puedeCompartirImagen } from './utils/ticketImagen.js';
import { CAMBIO_IMPRESORA, armarTicket, conectarImpresora, enviarAImpresora, impresoraConectada, impresoraSoportada, quitarImpresora } from './utils/impresora.js';

// Donde se puede, el ticket sale directo en la térmica (la primera vez pide elegirla: en el diálogo del
// sistema no aparece si no tiene controlador). En el resto se usa el diálogo del navegador.
// En el celular también se puede pasar como imagen de 58 mm a una app de impresión.
// Impresión automática (justo después de emitir o cobrar): solo si la térmica ya fue elegida antes,
// porque sin un clic el navegador no deja abrir el selector ni el diálogo de impresión.
// Devuelve true si el ticket salió; false si no hay impresora o falló (queda el botón para imprimir).
export async function imprimirDirecto(datos) {
  try {
    const puerto = await impresoraConectada();
    if (!puerto) return false;
    await enviarAImpresora(puerto, armarTicket(datos));
    return true;
  } catch { return false; }
}

export function BotonImprimir({ datos, children, className, iconSize }) {
  const [estado, setEstado] = useState(''); // '' | enviando | sinElegir | error | errorImagen
  const porNavegador = () => imprimirTicket({ ...datos, termica: true });
  async function compartir() {
    setEstado('');
    try { await compartirTicket(datos); } catch { setEstado('errorImagen'); }
  }
  // En el iPhone (y celulares sin conexión directa) el diálogo del navegador solo ofrece AirPrint en
  // hoja carta, que no llega a la térmica Bluetooth: ahí el botón manda la imagen a la app de impresión.
  const soloApp = !impresoraSoportada() && puedeCompartirImagen();
  async function imprimir() {
    if (soloApp) return compartir();
    if (!impresoraSoportada()) return porNavegador();
    try {
      let puerto = await impresoraConectada();
      if (!puerto) {
        if (!await conectarImpresora()) return setEstado('sinElegir');
        puerto = await impresoraConectada();
      }
      setEstado('enviando');
      await enviarAImpresora(puerto, armarTicket(datos));
      setEstado('');
    } catch { setEstado('error'); }
  }
  return (
    <>
      <button type="button" className={className} onClick={imprimir} disabled={estado === 'enviando'}>
        {estado === 'enviando' ? <span className="spinner" /> : <Icon name="printer" size={iconSize} />}{children}
      </button>
      {!soloApp && puedeCompartirImagen() && <button type="button" className="secondary small" onClick={compartir}>Enviar a app de impresión</button>}
      {estado === 'errorImagen' && <span className="small" role="alert">No se pudo enviar el ticket a la app de impresión. Intenta de nuevo.</span>}
      {(estado === 'error' || estado === 'sinElegir') && (
        <>
          <button type="button" className="secondary small" onClick={() => { setEstado(''); porNavegador(); }}>Usar otra impresora</button>
          <span className="small" role="alert">{estado === 'error'
            ? 'No se pudo imprimir. Revisa que la impresora esté encendida, cerca y con papel, e intenta de nuevo.'
            : 'No elegiste impresora. Si no aparece en la lista, enciéndela y empareja su Bluetooth con este equipo.'}</span>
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
    const revisar = () => impresoraConectada().then(p => vigente && setConectada(!!p));
    revisar();
    window.addEventListener(CAMBIO_IMPRESORA, revisar);
    return () => { vigente = false; window.removeEventListener(CAMBIO_IMPRESORA, revisar); };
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
