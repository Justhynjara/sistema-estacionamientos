import { presencia } from '../services/presencia.service.js';

export function registerSockets(io){
  io.on('connection',socket=>{
    // Conectados en vivo (panel de administración): la web informa en qué sección está cada
    // pestaña. Solo se cuenta; no se guarda nada que identifique a la persona.
    presencia.conectar(socket.id);
    socket.on('presencia',seccion=>presencia.seccion(socket.id,seccion));
    socket.on('disconnect',()=>presencia.desconectar(socket.id));

    socket.on('joinParking',id=>socket.join(`parking:${id}`));
    socket.on('leaveParking',id=>socket.leave(`parking:${id}`));
  });
}
