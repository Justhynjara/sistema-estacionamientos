import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { useReservaConfig } from './utils/reservaConfig.js';
import { formatCLP } from './utils/tarifa.js';

// El monto y la duración de la reserva vienen de los parámetros del sistema (ver useReservaConfig).
const crearFAQ = ({ monto, ttl }) => [
  {
    pregunta: '¿Cómo busco un estacionamiento?',
    keywords: ['buscar', 'busco', 'encontrar', 'cerca', 'cupo', 'disponible', 'mapa'],
    respuesta: 'Escribe tu ubicación de partida (o usa tu GPS) y tu destino, luego presiona "Buscar estacionamientos". Verás los estacionamientos cercanos con cupos disponibles, distancia y tarifa (precio por minuto y valor base mínimo).'
  },
  {
    pregunta: '¿Cómo reservo un cupo?',
    // 'reserv' (raíz) en vez de 'reservar'/'reserva' sueltos: así también matchea "reservo",
    // "reservando", etc. Sin esto, preguntar literalmente "¿Cómo reservo un cupo?" empataba
    // en puntaje con la FAQ de "buscar" (por la keyword 'cupo') y ganaba la que aparece primero.
    keywords: ['reserv', 'cupo', 'apartar'],
    respuesta: `En la tarjeta del estacionamiento presiona "Reservar · ${monto}", ingresa la patente de tu vehículo y confirma. Se te pedirá un micropago de ${monto} CLP por Webpay para validar que la reserva es real — una vez aprobado, tu reserva queda activa por ${ttl} minutos y el cobro por minuto empieza a correr, porque el cupo ya es solo tuyo. Si llegas a tiempo, ese monto se descuenta de lo que pagues al salir; si no, no se reembolsa.`
  },
  {
    pregunta: `¿Por qué me cobran ${monto} al reservar?`,
    // Sin 'cobran' suelto: "¿cuánto cobran por hora?" es una pregunta de tarifa, no del micropago.
    keywords: ['micropago', 'cobran al reservar', 'cobran por reservar', 'por que', 'porqué', 'reserva pagada', 'pago reserva'],
    respuesta: `Es un micropago mínimo de ${monto} CLP para evitar reservas falsas que ocupen cupos sin intención real de llegar. Si validas tu reserva a tiempo, el cupo queda para ti y ese monto se descuenta de tu pago final; si no llegas dentro de los ${ttl} minutos, la reserva se libera automáticamente y el monto no se reembolsa.`
  },
  {
    pregunta: '¿Cuánto dura mi reserva?',
    keywords: ['duracion', 'dura', 'minutos', 'expira', 'vence', 'tiempo reserva'],
    respuesta: `Las reservas duran ${ttl} minutos desde que se confirma el pago. Si no validas tu llegada dentro de ese tiempo, el cupo se libera automáticamente para otros usuarios.`
  },
  {
    pregunta: '¿Cómo pago al salir del estacionamiento?',
    keywords: ['pagar', 'pago', 'salir', 'cobro', 'efectivo', 'tarjeta', 'debito', 'credito', 'cuanto cuesta', 'cuanto cobran', 'por hora', 'tarifa', 'precio', 'valor'],
    respuesta: 'Al salir, el encargado del estacionamiento te cobra directamente: en efectivo (te calculará el vuelto) o con tarjeta de débito/crédito en su propio POS. El monto se calcula por los minutos que estuviste dentro y el precio por minuto del lugar, con un valor base mínimo. Si escaneas el QR de tu ticket con la cámara del teléfono, verás cuánto llevas estacionado y cuánto pagarías en ese momento.'
  },
  {
    pregunta: '¿Cómo descargo o imprimo mi ticket/comprobante?',
    keywords: ['descargar', 'imprimir', 'comprobante', 'ticket', 'qr'],
    respuesta: 'En la pantalla de tu ticket o reserva confirmada verás los botones "Descargar QR" e "Imprimir". Puedes guardar el código QR como imagen o imprimir el comprobante desde el navegador.'
  },
  {
    pregunta: 'Olvidé mi contraseña',
    keywords: ['contraseña', 'clave', 'password', 'olvide', 'olvidé', 'recuperar'],
    respuesta: 'Si eres dueño de un estacionamiento o administrador, en la pantalla de inicio de sesión presiona "¿Olvidaste tu contraseña?" e ingresa tu email — te enviaremos un enlace para definir una nueva.'
  },
  {
    id: 'ser_cliente',
    pregunta: '¿Quieres ser cliente?',
    keywords: ['registrar', 'dueño', 'dueno', 'ser cliente', 'quiero ser cliente', 'agregar estacionamiento', 'publicar mi estacionamiento', 'sumar mi estacionamiento', 'postul', 'unirme', 'sumarme', 'tengo un estacionamiento', 'mi estacionamiento'],
    respuesta: 'Puedes postular tu estacionamiento para sumarlo al sistema. Nuestro equipo de soporte revisará tus datos y fotos para validar que cumple los requisitos; si es aprobado, un administrador te creará un usuario y correo de acceso, y luego un equipo coordinará contigo la instalación y configuración en terreno.'
  },
  {
    pregunta: '¿Necesito crear una cuenta para reservar?',
    keywords: ['cuenta', 'registro', 'registrarme', 'crear usuario', 'necesito iniciar sesion'],
    respuesta: 'No. Buscar y reservar un cupo no requiere cuenta ni inicio de sesión — solo necesitas tu ubicación, destino y la patente de tu vehículo. Solo los dueños de estacionamientos y administradores necesitan iniciar sesión.'
  }
];

const SALUDO = { rol: 'bot', texto: '¡Hola! Soy el asistente de Estacionados. Puedes preguntarme sobre cómo buscar, reservar o pagar un estacionamiento.' };
const FALLBACK = 'No tengo una respuesta exacta para eso. Prueba con alguna de las preguntas frecuentes de abajo, o si es algo puntual de tu reserva, contacta directamente al estacionamiento con tu código de comprobante.';

function normalizar(texto) {
  return texto
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function buscarMejorMatch(texto, FAQ) {
  const t = normalizar(texto);
  let mejor = null, mejorScore = 0;
  for (const item of FAQ) {
    let score = 0;
    for (const kw of item.keywords) {
      if (t.includes(normalizar(kw))) score++;
    }
    if (score > mejorScore) { mejorScore = score; mejor = item; }
  }
  return mejor;
}

export default function ChatBot({ onAbrirSolicitud }) {
  const cfg = useReservaConfig();
  const FAQ = crearFAQ({ monto: formatCLP(cfg.monto), ttl: cfg.ttl_min });
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState([SALUDO]);
  const [texto, setTexto] = useState('');
  const finRef = useRef(null);

  useEffect(() => {
    if (abierto) finRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [mensajes, abierto]);

  // Escape cierra el asistente, como cualquier diálogo.
  useEffect(() => {
    if (!abierto) return;
    const onKey = e => { if (e.key === 'Escape') setAbierto(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [abierto]);

  function enviar(pregunta) {
    const p = (pregunta ?? texto).trim();
    if (!p) return;
    const match = buscarMejorMatch(p, FAQ);
    const botMsg = match
      ? { rol: 'bot', texto: match.respuesta, accion: match.id === 'ser_cliente' ? 'ser_cliente' : null }
      : { rol: 'bot', texto: FALLBACK };
    setMensajes(m => [...m, { rol: 'user', texto: p }, botMsg]);
    setTexto('');
  }

  function onSubmit(e) {
    e.preventDefault();
    enviar();
  }

  return (
    <>
      <button
        type="button"
        className="chatbot-toggle"
        onClick={() => setAbierto(a => !a)}
        aria-label={abierto ? 'Cerrar asistente' : 'Abrir asistente'}
        title="¿Dudas? Pregúntale al asistente"
      >
        <Icon name={abierto ? 'x' : 'chat'} size={24} />
      </button>

      {abierto && (
        <div className="chatbot-panel" role="dialog" aria-label="Asistente">
          <div className="chatbot-header">
            <span><Icon name="chat" />Asistente</span>
            <button type="button" onClick={() => setAbierto(false)}>Cerrar</button>
          </div>
          <div className="chatbot-messages" aria-live="polite">
            {mensajes.map((m, i) => (
              <div key={i}>
                <div className={'chatbot-msg ' + m.rol}>{m.texto}</div>
                {m.accion === 'ser_cliente' && (
                  <button type="button" className="small" onClick={onAbrirSolicitud}><Icon name="clipboard" size={16} />Completar solicitud</button>
                )}
              </div>
            ))}
            <div ref={finRef} />
          </div>
          <div className="chatbot-suggestions">
            <button type="button" onClick={() => enviar('¿Quieres ser cliente?')}>¿Quieres ser cliente?</button>
            {FAQ.filter(f => f.id !== 'ser_cliente').slice(0, 3).map((f, i) => (
              <button key={i} type="button" onClick={() => enviar(f.pregunta)}>{f.pregunta}</button>
            ))}
          </div>
          <form className="chatbot-input" onSubmit={onSubmit}>
            <input
              placeholder="Escribe tu pregunta..."
              aria-label="Escribe tu pregunta"
              value={texto}
              onChange={e => setTexto(e.target.value)}
            />
            <button type="submit">Enviar</button>
          </form>
        </div>
      )}
    </>
  );
}
