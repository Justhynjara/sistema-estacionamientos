import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './services/api.js';
import Icon from './Icon.jsx';
import ReportarProblema, { NOMBRE_CATEGORIA, NOMBRE_ESTADO, CLASE_ESTADO } from './ReportarProblema.jsx';

// Pestaña «Soporte» del dueño: sus solicitudes (tickets de Jira) y la conversación de cada una. Las
// respuestas del equipo vienen de los comentarios de Jira; lo que el dueño contesta se sube como
// comentario. Ver y responder solo funciona sobre solicitudes propias (lo valida el servidor).

const MAX_MENSAJE = 2000;
const fecha = iso => new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });
const fechaHora = iso => new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const mensajeError = (err, porDefecto) => err?.response?.data?.detalles?.[0]?.mensaje || err?.response?.data?.error || porDefecto;

function Estado({ estado }) {
  return <span className={`badge ${CLASE_ESTADO[estado] || 'info'}`}>{NOMBRE_ESTADO[estado] || estado}</span>;
}

function Conversacion({ id, onVolver }) {
  const [sol, setSol] = useState(null);
  const [error, setError] = useState('');
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const finRef = useRef(null);

  const cargar = useCallback(() => api.get(`/reportes/${id}`)
    .then(r => { setSol(r.data); setError(''); })
    .catch(err => setError(mensajeError(err, 'No pudimos cargar la solicitud. Intenta de nuevo.'))), [id]);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { finRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [sol?.mensajes?.length]);

  async function responder(e) {
    e.preventDefault();
    const limpio = texto.trim();
    if (!limpio) return;
    setEnviando(true); setError('');
    try {
      const r = await api.post(`/reportes/${id}/mensajes`, { texto: limpio });
      setSol(s => ({ ...s, mensajes: [...(s?.mensajes || []), r.data] }));
      setTexto('');
    } catch (err) {
      setError(mensajeError(err, 'No pudimos enviar tu respuesta. Intenta de nuevo en unos minutos.'));
    } finally { setEnviando(false); }
  }

  return (
    <section className="card soporte-conversacion" aria-labelledby="conv-titulo">
      <div className="card-head">
        <button type="button" className="secondary small" onClick={onVolver}><Icon name="arrowLeft" size={16} />Mis solicitudes</button>
        <button type="button" className="secondary small" onClick={cargar}><Icon name="refresh" size={16} />Actualizar</button>
      </div>
      {error && <p className="badge off" role="alert">{error}</p>}
      {!sol && !error && <p className="muted" role="status">Cargando…</p>}
      {sol && <>
        <h3 id="conv-titulo"><span className="mono">{sol.jiraKey || 'Sin número aún'}</span> · {sol.asunto}</h3>
        <p className="muted small">{NOMBRE_CATEGORIA[sol.categoria] || sol.categoria} · enviada el {fecha(sol.createdAt)} · <Estado estado={sol.estado} /></p>

        <ol className="soporte-mensajes" role="log" aria-label="Conversación">
          <li className="mensaje propio">
            <span className="autor">Tú</span>
            <p>{sol.detalle}</p>
            <time className="muted small" dateTime={sol.createdAt}>{fechaHora(sol.createdAt)}</time>
          </li>
          {sol.mensajes.map((m, i) => (
            <li key={m.id || `${m.createdAt}-${i}`} className={`mensaje ${m.autor === 'USUARIO' ? 'propio' : 'soporte'}`}>
              <span className="autor">{m.autor === 'USUARIO' ? 'Tú' : 'Soporte'}</span>
              <p>{m.texto}</p>
              <time className="muted small" dateTime={m.createdAt}>{fechaHora(m.createdAt)}</time>
            </li>
          ))}
          <li ref={finRef} aria-hidden="true" className="fin" />
        </ol>
        {sol.mensajes.every(m => m.autor !== 'SOPORTE') && <p className="muted small">Aún no hay respuesta del equipo. Te avisaremos por correo cuando respondan.</p>}

        <form className="soporte-responder" onSubmit={responder}>
          <label htmlFor="conv-texto">Tu respuesta</label>
          <textarea id="conv-texto" rows={3} maxLength={MAX_MENSAJE} value={texto} onChange={e => setTexto(e.target.value)} />
          <div className="row-form">
            <button type="submit" disabled={enviando || !texto.trim()}>{enviando && <span className="spinner" />}Enviar respuesta</button>
            <span className="muted small">{texto.length}/{MAX_MENSAJE}</span>
          </div>
        </form>
      </>}
    </section>
  );
}

export default function SoporteTab() {
  const [vista, setVista] = useState('lista'); // lista | nueva | <id de la solicitud>
  const [lista, setLista] = useState(null);
  const [aviso, setAviso] = useState('');

  const cargar = () => api.get('/reportes/mios').then(r => setLista(r.data || [])).catch(() => setLista([]));
  useEffect(() => { if (vista === 'lista') cargar(); }, [vista]);

  if (vista === 'nueva') {
    return <ReportarProblema rol="CLIENTE" titulo="Nueva solicitud a soporte" mostrarLista={false}
      onCerrar={() => setVista('lista')}
      onEnviado={r => { setAviso(r?.jiraKey ? `Recibimos tu solicitud ${r.jiraKey}. Te avisaremos por correo cuando soporte responda.` : 'Recibimos tu solicitud. Te avisaremos por correo cuando soporte responda.'); setVista('lista'); }} />;
  }
  if (vista !== 'lista') return <Conversacion id={vista} onVolver={() => setVista('lista')} />;

  return (
    <section className="card soporte" aria-labelledby="soporte-titulo">
      <div className="card-head">
        <h3 id="soporte-titulo"><Icon name="chat" /> Soporte</h3>
        <button type="button" onClick={() => { setAviso(''); setVista('nueva'); }}><Icon name="plus" size={16} />Nueva solicitud</button>
      </div>
      <p className="muted">¿Necesitas algo? Escríbenos y responderemos aquí mismo. Cada solicitud tiene su número para hacer seguimiento.</p>
      {aviso && <p className="badge ok" role="status">{aviso}</p>}
      <h4>Mis solicitudes</h4>
      {lista === null && <p className="muted" role="status">Cargando…</p>}
      {lista?.length === 0 && <p className="muted">Aún no tienes solicitudes. Usa «Nueva solicitud» para escribirnos.</p>}
      {lista?.length > 0 && (
        <ul className="soporte-lista">
          {lista.map(s => (
            <li key={s.id}>
              <button type="button" className="soporte-item" onClick={() => setVista(s.id)}>
                <span className="mono">{s.jiraKey || '—'}</span>
                <span className="asunto">{s.asunto}</span>
                <span className="muted small">{NOMBRE_CATEGORIA[s.categoria] || s.categoria} · {fecha(s.createdAt)}</span>
                <Estado estado={s.estado} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
