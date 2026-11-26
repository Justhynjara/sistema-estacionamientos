import pino from 'pino';

// pino-http registra los encabezados de cada petición: sin esto, el JWT (Authorization), la cookie
// de sesión y la que entrega el login quedaban escritos en los logs de Render, y cualquiera con
// acceso a ellos podía suplantar a ese usuario durante 8 horas.
export const RUTAS_REDACTADAS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie'
];

export function crearLogger(destino) {
  const opciones = {
    level: process.env.LOG_LEVEL || 'info',
    redact: { paths: RUTAS_REDACTADAS, censor: '[oculto]' }
  };
  if (destino) return pino(opciones, destino);
  return pino({
    ...opciones,
    transport: process.env.NODE_ENV === 'production' ? undefined : { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } }
  });
}

export const logger = crearLogger();
