import QRCode from 'qrcode';
import { qrPayload } from './qr.js';

// El comprobante se arma como HTML en una ventana del mismo origen que la app: cualquier texto que
// venga de datos (nombre y dirección del estacionamiento, que pueden llegar desde el formulario
// público de postulación; la patente; el código) se escapa para que no pueda inyectar scripts.
const escapar = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Imprime un comprobante para impresoras térmicas de 58 mm (48 mm imprimibles; en una de 80 mm sale igual, más angosto)
// conectadas como impresora del sistema operativo (USB o red), usando el diálogo de impresión
// del navegador. El usuario debe elegir esa impresora una vez; el navegador recuerda la elección.
export async function imprimirTicket({
  nombreEstacionamiento,
  direccion,
  codigo,
  detalle = [], // [[etiqueta, valor], ...]
  pie = 'Gracias por su preferencia',
  // El celular ignora el tamaño de hoja y arma una página carta que la térmica después achica. Con
  // termica, todo se mide como fracción del ancho de la hoja: al achicarla queda del tamaño correcto.
  termica = false
}) {
  // Abrir la ventana ANTES de cualquier await: los navegadores bloquean popups
  // que no ocurren de forma síncrona dentro del gesto de clic del usuario.
  const win = window.open('', 'imprimir_ticket', 'width=340,height=600');
  if (!win) {
    alert('El navegador bloqueó la ventana de impresión. Habilita las ventanas emergentes para este sitio e intenta de nuevo.');
    return;
  }
  win.document.write('<!doctype html><title>Ticket</title><body style="font-family:sans-serif;padding:20px">Generando comprobante…</body>');

  let qrDataUrl = '';
  try { qrDataUrl = await QRCode.toDataURL(qrPayload(codigo), { width: 300, margin: 1, errorCorrectionLevel: 'L' }); } catch { /* sin QR si falla */ }

  const filas = detalle
    .map(([k, v]) => `<div class="fila"><span>${escapar(k)}</span><span>${escapar(v)}</span></div>`)
    .join('');

  win.document.open();
  win.document.write(`<!doctype html><html><head><title>Ticket</title>
    <style>
      @page { margin: 0; }
      :root { --mm: 1mm; }
      ${termica ? '@media print { :root { --mm: calc(100vw / 58); } }' : ''}
      * { box-sizing: border-box; }
      body { font-family: 'Courier New', monospace; width: calc(48 * var(--mm)); margin: 0 auto; padding: calc(2 * var(--mm)) 0; font-size: calc(2.9 * var(--mm)); overflow-wrap: break-word; color: #000; }
      h1 { font-size: calc(3.7 * var(--mm)); text-align: center; margin: 0 0 calc(.5 * var(--mm)); }
      p { margin: calc(.5 * var(--mm)) 0; }
      .center { text-align: center; }
      .linea { border-top: 1px dashed #000; margin: calc(2 * var(--mm)) 0; }
      .fila { display: flex; justify-content: space-between; gap: calc(1.5 * var(--mm)); margin: calc(.8 * var(--mm)) 0; }
      .fila span:last-child { text-align: right; }
      img { display: block; width: calc(42 * var(--mm)); height: calc(42 * var(--mm)); margin: calc(2 * var(--mm)) auto; break-inside: avoid; }
      .codigo { text-align: center; font-size: calc(2.6 * var(--mm)); word-break: break-all; margin-top: calc(1 * var(--mm)); }
    </style>
    </head><body>
      <h1>${escapar(nombreEstacionamiento || 'Estacionamiento')}</h1>
      ${direccion ? `<p class="center">${escapar(direccion)}</p>` : ''}
      <div class="linea"></div>
      ${filas}
      <div class="linea"></div>
      ${qrDataUrl ? `<img src="${qrDataUrl}" alt="Código QR del ticket ${escapar(codigo)}"/>` : ''}
      <p class="codigo">${escapar(codigo)}</p>
      <div class="linea"></div>
      <p class="center">${escapar(pie)}</p>
      <p class="center">${new Date().toLocaleString('es-CL')}</p>
    </body></html>`);
  win.document.close();

  setTimeout(() => {
    try {
      // CSS no admite "58mm auto": sin un alto concreto el navegador ignora el tamaño y usa el papel
      // por defecto. Se mide el ticket ya dibujado para que la hoja termine donde termina el texto.
      const alto = Math.ceil(win.document.body.getBoundingClientRect().height * 25.4 / 96) + 4;
      const hoja = win.document.createElement('style');
      hoja.textContent = `@page { size: 58mm ${alto}mm; margin: 0; }`;
      win.document.head.appendChild(hoja);
      win.focus();
      win.print();
    } catch { /* usuario cerró la ventana */ }
  }, 350);
}
