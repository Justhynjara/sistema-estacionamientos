import { useEffect } from 'react';
import { obtenerSocket } from '../services/socket.js';

const PANEL_POR_ROL = { CLIENTE: 'duenio', ADMIN: 'admin', SOPORTE: 'soporte' };

// En qué sección está esta pestaña, para el contador "En vivo" del administrador. Solo la sección:
// nunca se envía quién es la persona.
export function seccionActual({ user, ticketCodigo, vista } = {}) {
  if (vista) return 'otra'; // legales, postular, recuperar clave, iniciar sesión
  if (ticketCodigo && user?.rol !== 'CLIENTE') return 'ticket';
  if (user) return PANEL_POR_ROL[user.rol] || 'otra';
  return 'busqueda';
}

// Informa la sección al servidor y la vuelve a informar si la conexión se cae y se recupera (el
// servidor la ve como una conexión nueva).
export function usePresencia(seccion) {
  useEffect(() => {
    const socket = obtenerSocket();
    const enviar = () => socket.emit('presencia', seccion);
    enviar();
    socket.on('connect', enviar);
    return () => socket.off('connect', enviar);
  }, [seccion]);
}
