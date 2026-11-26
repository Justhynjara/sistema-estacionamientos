import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { extraerPatente, Estabilizador } from './utils/patenteOcr.js';

// Proporción de una placa chilena (36 × 13 cm aprox.). El recuadro de la pantalla y el recorte que
// se lee usan la misma proporción para que "lo que ves en el recuadro" sea exactamente lo que se lee.
const PROPORCION_PLACA = 3.4;
const ANCHO_RECUADRO = 0.8; // fracción del ancho del video
const ANCHO_LECTURA = 640; // px del recorte que se entrega al OCR

// Rutas a los recursos copiados en public/tesseract (scripts/copiar-tesseract.mjs). Nunca un CDN:
// el lector funciona sin depender de terceros y nadie más se entera de que se está leyendo una placa.
function rutasTesseract() {
  const base = `${import.meta.env.BASE_URL || '/'}tesseract/`;
  return { workerPath: `${base}worker.min.js`, corePath: `${base}core`, langPath: `${base}lang` };
}

// Lector de patentes con la cámara trasera. Todo ocurre en el teléfono: la imagen no se envía a
// ningún servidor. Llama onResult una sola vez, cuando la misma patente se lee dos veces seguidas.
export default function PatenteScanner({ onResult, onClose, intervalo = 700 }) {
  const videoRef = useRef(null);
  const [error, setError] = useState('');
  const [listo, setListo] = useState(false);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  useEffect(() => {
    let activo = true;
    let stream = null;
    let worker = null;
    let timer = null;
    const estabilizador = new Estabilizador(2);
    const canvas = document.createElement('canvas');

    function fallar(mensaje) { if (activo) setError(mensaje); }

    // Recorta solo la zona del recuadro y la pasa a escala de grises: menos ruido para el OCR y
    // nada fuera de la placa (otros autos, carteles) se interpreta como texto.
    function recortar(video) {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) return null;
      const sw = vw * ANCHO_RECUADRO, sh = Math.min(vh, sw / PROPORCION_PLACA);
      const sx = (vw - sw) / 2, sy = (vh - sh) / 2;
      canvas.width = ANCHO_LECTURA;
      canvas.height = Math.round(ANCHO_LECTURA / PROPORCION_PLACA);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      ctx.putImageData(img, 0, 0);
      return canvas;
    }

    async function ciclo() {
      if (!activo || !worker || !videoRef.current) return;
      try {
        const recorte = recortar(videoRef.current);
        if (recorte) {
          const { data } = await worker.recognize(recorte);
          if (!activo) return;
          const confirmada = estabilizador.agregar(extraerPatente(data?.text));
          if (confirmada) { activo = false; onResultRef.current(confirmada); return; }
        }
      } catch { /* cuadro ilegible: se sigue intentando */ }
      // setTimeout y no requestAnimationFrame: cada lectura tarda cientos de ms y no deben solaparse.
      if (activo) timer = setTimeout(ciclo, intervalo);
    }

    async function iniciar() {
      if (!navigator.mediaDevices?.getUserMedia) {
        fallar('Este navegador no permite usar la cámara. Abre el sitio en Chrome o Safari actualizados, o escribe la patente a mano.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (!activo) { stream.getTracks().forEach(t => t.stop()); return; }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (e) {
        fallar(e?.name === 'NotAllowedError'
          ? 'No diste permiso para usar la cámara. Actívalo en la configuración del navegador para este sitio o escribe la patente a mano.'
          : 'No se pudo acceder a la cámara. Revisa los permisos del navegador o escribe la patente a mano.');
        return;
      }
      try {
        // tesseract.js es CommonJS: según el empaquetador, createWorker llega directo o en default.
        const mod = await import('tesseract.js');
        const createWorker = mod.createWorker || mod.default?.createWorker;
        // workerBlobURL: false carga el worker desde nuestro origen (no desde un blob:), lo que
        // permite una Content-Security-Policy estricta.
        const w = await createWorker('eng', 1, { ...rutasTesseract(), gzip: true, workerBlobURL: false });
        if (!activo) { w.terminate(); return; }
        worker = w;
        await worker.setParameters({
          tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
          tessedit_pageseg_mode: '7' // una sola línea de texto
        });
        if (!activo) return;
        setListo(true);
        ciclo();
      } catch {
        fallar('No se pudo cargar el lector de patentes. Revisa tu conexión o escribe la patente a mano.');
      }
    }
    iniciar();

    return () => {
      activo = false;
      clearTimeout(timer);
      stream?.getTracks().forEach(t => t.stop());
      worker?.terminate();
    };
  }, [intervalo]);

  return (
    <div className="card centrado patente-scanner">
      <div className="card-head">
        <h3><Icon name="camera" /> Leer patente con cámara</h3>
        <button type="button" className="secondary small" onClick={onClose}>Cerrar</button>
      </div>
      {error && <p className="badge off" role="alert" style={{ marginTop: 10 }}>{error}</p>}
      {!error && (
        <div className="patente-visor">
          <video ref={videoRef} muted playsInline aria-label="Vista de la cámara" />
          <div className="patente-recuadro" aria-hidden="true" />
        </div>
      )}
      {!error && (
        <p className="muted small" role="status" style={{ marginTop: 10 }}>
          {listo ? 'Encuadra la placa dentro del recuadro, con buena luz.' : 'Preparando lector…'}
        </p>
      )}
    </div>
  );
}
