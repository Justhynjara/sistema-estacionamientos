import { io } from 'socket.io-client';
import { API_ORIGIN } from './api.js';

// Una sola conexión en tiempo real para toda la web: la usan los cupos en vivo de la búsqueda y el
// contador de conectados del panel de administración. Abrir una por componente contaría dos veces
// a la misma pestaña.
let socket = null;

export function obtenerSocket() {
  if (!socket) socket = io(API_ORIGIN);
  return socket;
}
