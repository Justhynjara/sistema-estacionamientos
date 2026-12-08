import QRCode from 'qrcode';
import { qrPayload } from './qr.js';
import { fila, partir } from './impresora.js';

// Ticket como imagen para pasarlo a una app de impresión (iPhone: Safari no deja usar Bluetooth).
// 384 puntos es el ancho imprimible exacto de una térmica de 58 mm a 203 dpi; se dibuja al doble
// para que no se vea borroso si la app lo redimensiona.
const ANCHO = 384;
const ESCALA = 2;

export function imagenTicket({ nombreEstacionamiento, direccion, codigo, detalle = [], pie = 'Gracias por su preferencia' }) {
  const raya = '-'.repeat(32);
  const normal = t => ({ t, alto: 25, fuente: '20px "Courier New", monospace' });
  const antes = [
    ...partir(nombreEstacionamiento || 'Estacionamiento', 24).map(t => ({ t, alto: 32, fuente: 'bold 26px "Courier New", monospace' })),
    ...partir(direccion || '').map(normal),
    normal(raya),
    ...detalle.flatMap(([k, v]) => fila(k, v)).map(l => ({ ...normal(l), izquierda: true })),
    normal(raya)
  ];
  const despues = [...partir(codigo), raya, ...partir(pie), ...partir(new Date().toLocaleString('es-CL'))].map(normal);

  const { size, data } = QRCode.create(qrPayload(codigo), { errorCorrectionLevel: 'L' }).modules;
  const modulo = Math.floor(300 / size);
  const ladoQR = modulo * size;
  const suma = ls => ls.reduce((s, l) => s + l.alto, 0);

  const canvas = document.createElement('canvas');
  canvas.width = ANCHO * ESCALA;
  canvas.height = (suma(antes) + ladoQR + suma(despues) + 48) * ESCALA;
  const ctx = canvas.getContext('2d');
  ctx.scale(ESCALA, ESCALA);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, ANCHO, canvas.height);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'top';

  let y = 8;
  const escribir = l => {
    ctx.font = l.fuente;
    ctx.textAlign = l.izquierda ? 'left' : 'center';
    ctx.fillText(l.t, l.izquierda ? 0 : ANCHO / 2, y, ANCHO);
    y += l.alto;
  };
  antes.forEach(escribir);
  y += 12;
  const x = Math.floor((ANCHO - ladoQR) / 2);
  data.forEach((negro, i) => { if (negro) ctx.fillRect(x + (i % size) * modulo, y + Math.floor(i / size) * modulo, modulo, modulo); });
  y += ladoQR + 12;
  despues.forEach(escribir);

  // Síncrono a propósito: compartir exige que el clic del usuario siga "vigente".
  const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), c => c.charCodeAt(0));
  return new File([bytes], 'ticket.png', { type: 'image/png' });
}

export function puedeCompartirImagen() {
  if (!window.matchMedia?.('(pointer: coarse)').matches || !navigator.canShare) return false;
  return navigator.canShare({ files: [new File(['x'], 'ticket.png', { type: 'image/png' })] });
}

export async function compartirTicket(datos) {
  try { await navigator.share({ files: [imagenTicket(datos)] }); } catch (e) { if (e.name !== 'AbortError') throw e; }
}
