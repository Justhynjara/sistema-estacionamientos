import { useEffect, useRef, useState } from 'react';
import { api } from './services/api.js';
import Icon from './Icon.jsx';

const REFRESCO_MS = 2000;
const SECCIONES = [
  ['busqueda', 'Búsqueda'],
  ['ticket', 'Ticket escaneado'],
  ['duenio', 'Panel de dueños'],
  ['admin', 'Administración'],
  ['soporte', 'Soporte'],
  ['otra', 'Otras páginas']
];
const fmt = new Intl.NumberFormat('es-CL');
const hora = iso => (iso ? new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '—');

// Gráfico de los últimos 30 minutos en SVG propio (una línea y su área), sin librerías.
function Grafico({ historial }) {
  const W = 600, H = 120;
  if (historial.length < 2) {
    return <p className="muted small" role="img" aria-label="Conectados en los últimos 30 minutos: aún sin datos suficientes">Juntando datos para el gráfico…</p>;
  }
  const max = Math.max(10, ...historial.map(m => m.valor)) * 1.1;
  const paso = W / (historial.length - 1);
  const puntos = historial.map((m, i) => `${Math.round(i * paso)},${Math.round(H - 2 - (m.valor / max) * (H - 10))}`).join(' ');
  return (
    <svg className="envivo-grafico" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
      aria-label={`Conectados en los últimos 30 minutos: de ${historial[0].valor} a ${historial.at(-1).valor}`}>
      <polygon className="area" points={`0,${H} ${puntos} ${W},${H}`} />
      <polyline className="linea" points={puntos} />
    </svg>
  );
}

// Pestaña "En vivo" del panel de administración: cuántas conexiones tiene la web ahora y en qué
// secciones. Solo conteos; el servidor no guarda nada que identifique a las personas.
export default function EnVivoTab() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const vivo = useRef(true);

  async function cargar() {
    try {
      const r = await api.get('/admin/presencia');
      if (vivo.current) { setDatos(r.data); setError(''); }
    } catch {
      if (vivo.current) setError('No pudimos actualizar los datos. Reintentando…');
    }
  }

  useEffect(() => {
    vivo.current = true;
    cargar();
    const id = setInterval(cargar, REFRESCO_MS);
    return () => { vivo.current = false; clearInterval(id); };
  }, []);

  async function reiniciarMaximo() {
    try { await api.post('/admin/presencia/reiniciar-maximo'); await cargar(); }
    catch { setError('No se pudo reiniciar el máximo.'); }
  }

  const total = datos?.total ?? 0;
  return (
    <div className="card envivo">
      <div className="card-head">
        <h3><span className="envivo-punto" aria-hidden="true" /> En vivo</h3>
        <button type="button" className="secondary small" onClick={reiniciarMaximo}><Icon name="refresh" size={16} />Reiniciar máximo</button>
      </div>
      {error && <p className="badge warn" role="alert">{error}</p>}

      <div className="envivo-cifras">
        <div className="envivo-cifra principal">
          <span className="etiqueta">Conectados ahora</span>
          <span className="valor" data-testid="conectados" aria-live="polite">{datos ? fmt.format(total) : '—'}</span>
        </div>
        <div className="envivo-cifra" data-testid="maximo">
          <span className="etiqueta">Máximo de la sesión</span>
          <span className="valor">{datos ? fmt.format(datos.maximo.valor) : '—'}</span>
          <span className="muted small">{datos?.maximo.en ? `a las ${hora(datos.maximo.en)}` : '—'}</span>
        </div>
      </div>

      <p className="muted small envivo-subtitulo">Últimos 30 minutos</p>
      <Grafico historial={datos?.historial || []} />
      <div className="envivo-eje muted small"><span>hace 30 min</span><span>ahora</span></div>

      <p className="muted small envivo-subtitulo" id="envivo-donde">Dónde están</p>
      <ul className="envivo-secciones" aria-labelledby="envivo-donde">
        {SECCIONES.map(([clave, etiqueta]) => {
          const n = datos?.porSeccion?.[clave] ?? 0;
          return (
            <li key={clave}>
              <span>{etiqueta}</span>
              <span className="barra" aria-hidden="true"><span style={{ width: `${total ? Math.round((n / total) * 100) : 0}%` }} /></span>
              <span className="mono">{fmt.format(n)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
