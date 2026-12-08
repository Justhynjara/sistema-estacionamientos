import { qrPayload } from './qr.js';

// Impresión directa a una impresora térmica de 58 mm (ESC/POS) por Web Serial: sin controlador ni
// diálogo de impresión. Existe en Chrome y Edge de escritorio y en Chrome reciente para Android;
// en el resto (iPhone, Firefox) se usa print.js o ticketImagen.js.
const ANCHO = 32; // caracteres por línea en 58 mm con la letra normal
const ESPERA_MS = 15000;

// Códigos iguales en CP437 y CP850, las dos tablas que traen estas impresoras de fábrica. Lo que no
// está aquí se imprime sin tilde.
const TABLA = { á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a, É: 0x90, '¿': 0xa8, '¡': 0xad };

// Deja solo texto imprimible. El nombre y la dirección pueden venir del formulario público de
// postulación: sin quitar los caracteres de control, podrían colar comandos a la impresora.
export function limpiar(texto) {
  return [...String(texto ?? '').normalize('NFC').replace(/[—–·]/g, '-').replace(/\s+/g, ' ')]
    .map(c => {
      if (TABLA[c] || (c >= ' ' && c <= '~')) return c;
      const base = c.normalize('NFD')[0];
      if (base >= ' ' && base <= '~') return base;
      return c < ' ' || (c >= '\x7f' && c <= '\x9f') ? '' : '?';
    })
    .join('').trim();
}

const codificar = texto => [...texto].map(c => TABLA[c] || c.charCodeAt(0));

export function partir(texto, ancho = ANCHO) {
  const lineas = [];
  let linea = '';
  for (let palabra of limpiar(texto).split(' ')) {
    if (linea && linea.length + 1 + palabra.length > ancho) { lineas.push(linea); linea = ''; }
    while (palabra.length > ancho) { lineas.push(palabra.slice(0, ancho)); palabra = palabra.slice(ancho); }
    linea = linea ? `${linea} ${palabra}` : palabra;
  }
  if (linea) lineas.push(linea);
  return lineas;
}

export function fila(etiqueta, valor) {
  const e = limpiar(etiqueta);
  const v = limpiar(valor);
  if (e.length + 1 + v.length <= ANCHO) return [e + v.padStart(ANCHO - e.length)];
  return [...partir(e), ...partir(v).map(l => l.padStart(ANCHO))];
}

export function armarTicket({ nombreEstacionamiento, direccion, codigo, detalle = [], pie = 'Gracias por su preferencia' }) {
  const b = [];
  const lineas = ls => ls.forEach(l => b.push(...codificar(l), 0x0a));
  const raya = () => lineas(['-'.repeat(ANCHO)]);
  const qr = [...new TextEncoder().encode(qrPayload(codigo))];
  const largo = qr.length + 3;

  b.push(0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 0); // reiniciar, salir del modo chino, tabla CP437
  b.push(0x1b, 0x61, 1, 0x1b, 0x45, 1, 0x1d, 0x21, 0x01); // centrado, negrita, doble alto
  lineas(partir(nombreEstacionamiento || 'Estacionamiento'));
  b.push(0x1d, 0x21, 0, 0x1b, 0x45, 0);
  if (direccion) lineas(partir(direccion));
  raya();
  b.push(0x1b, 0x61, 0);
  detalle.forEach(([k, v]) => lineas(fila(k, v)));
  raya();
  b.push(0x1b, 0x61, 1);
  b.push(0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 50, 0); // QR modelo 2
  b.push(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, 6); // 6 puntos por módulo
  b.push(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 48); // corrección L
  b.push(0x1d, 0x28, 0x6b, largo & 255, largo >> 8, 0x31, 0x50, 48, ...qr);
  b.push(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 48, 0x0a);
  lineas(partir(codigo));
  raya();
  lineas(partir(pie));
  lineas(partir(new Date().toLocaleString('es-CL')));
  b.push(0x0a, 0x0a, 0x0a); // avanza para cortar a mano
  return new Uint8Array(b);
}

export const CAMBIO_IMPRESORA = 'impresora-cambio';

export const impresoraSoportada = () => typeof navigator !== 'undefined' && !!navigator.serial;

// El navegador recuerda el permiso por sitio: la impresora conectada es el puerto ya autorizado.
export async function impresoraConectada() {
  if (!impresoraSoportada()) return null;
  try { return (await navigator.serial.getPorts())[0] || null; } catch { return null; }
}

// Debe llamarse desde un clic: abre el selector del navegador. Devuelve false si se cancela.
export async function conectarImpresora() {
  let puerto;
  try { puerto = await navigator.serial.requestPort(); } catch (e) {
    if (e.name === 'NotFoundError') return false;
    throw e;
  }
  for (const otro of await navigator.serial.getPorts()) if (otro !== puerto) await otro.forget();
  window.dispatchEvent(new Event(CAMBIO_IMPRESORA));
  return true;
}

export async function quitarImpresora() {
  for (const p of await navigator.serial.getPorts()) await p.forget();
  window.dispatchEvent(new Event(CAMBIO_IMPRESORA));
}

export async function enviarAImpresora(puerto, bytes) {
  await puerto.open({ baudRate: 9600 });
  const escritor = puerto.writable.getWriter();
  let reloj;
  try {
    // close() espera a que salga todo lo pendiente; si la impresora deja de responder, se aborta.
    const envio = escritor.write(bytes).then(() => escritor.close());
    const limite = new Promise((_, no) => { reloj = setTimeout(() => no(new Error('La impresora no responde')), ESPERA_MS); });
    await Promise.race([envio, limite]);
  } catch (e) {
    escritor.abort().catch(() => {});
    throw e;
  } finally {
    clearTimeout(reloj);
    escritor.releaseLock();
    await puerto.close().catch(() => {});
  }
}
