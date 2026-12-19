// Error de negocio: su mensaje está escrito para el usuario ("Sin cupos disponibles", "Este ticket
// no pertenece a uno de tus estacionamientos") y se puede mostrar tal cual. Cualquier otro error
// (base de datos, Transbank, un bug) puede traer detalles internos —direcciones, consultas, rutas—
// y nunca se responde: pasa al manejador global, que lo registra y contesta un mensaje genérico.
export class ErrorNegocio extends Error {
  // status opcional (403, 404, 409…); sin él, la ruta decide (400 por defecto).
  constructor(mensaje, status = null) {
    super(mensaje);
    this.name = 'ErrorNegocio';
    this.status = status;
  }
}

// Para los catch de las rutas: responde el mensaje solo si es de negocio; si no, lo relanza.
export function responderErrorNegocio(res, err, status = 400) {
  if (err instanceof ErrorNegocio) return res.status(err.status ?? status).json({ error: err.message });
  throw err;
}
