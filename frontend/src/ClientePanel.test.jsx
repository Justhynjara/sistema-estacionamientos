import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn() }
}));

// El lector real usa la cámara y tesseract; aquí se reemplaza por un botón que entrega una lectura.
vi.mock('./PatenteScanner.jsx', () => ({
  default: ({ onResult, onClose }) => (
    <div>
      <button type="button" onClick={() => onResult('BBCD12')}>simular lectura</button>
      <button type="button" onClick={onClose}>Cerrar lector</button>
    </div>
  )
}));

// La impresión directa en la térmica se reemplaza por un espía: devuelve true si "hay impresora".
vi.mock('./Impresora.jsx', async importOriginal => ({ ...(await importOriginal()), imprimirDirecto: vi.fn(() => Promise.resolve(true)) }));

import ClientePanel from './ClientePanel.jsx';
import { api } from './services/api.js';
import { imprimirDirecto } from './Impresora.jsx';

// Los pasos del panel viven en el historial del navegador: cada prueba parte de una página nueva.
beforeEach(() => window.history.replaceState(null, '', '/'));

const parking = [{ id: 'p1', nombre: 'Parking Centro', direccion: 'Centro', precio_minuto: 25, tarifa_minima: 500, cupo_maximo: 10, cupos_disponibles: 5 }];
const activo = { id: 't1', codigo_qr: 'QR-1', patente: 'AB1234', fecha_entrada: new Date().toISOString(), estado: 'ACTIVO', estacionamiento_id: 'p1', estacionamiento_nombre: 'Parking Centro', precio_minuto: 25, tarifa_minima: 500 };

// Antes de ver la tabla de vehículos hay que abrir el estacionamiento desde la lista (el flujo ya
// no muestra todo mezclado). Luego hay dos botones "Cobrar" (uno por fila de la tabla, otro
// para cobrar por código manual); este helper hace click en el de la fila.
async function abrirParkingYCobrarDeLaFila(user) {
  await user.click(await screen.findByRole('button', { name: /abrir parking centro/i }));
  await screen.findByText('AB1234');
  const botones = screen.getAllByRole('button', { name: /^cobrar$/i });
  await user.click(botones[0]);
}

describe('ClientePanel — cobro sin Webpay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation(url => {
      if (url === '/parking/mine') return Promise.resolve({ data: parking });
      if (url === '/tickets/active') return Promise.resolve({ data: [activo] });
      return Promise.resolve({ data: [] });
    });
  });

  test('el cobro pide elegir método (efectivo/débito/crédito) antes de mostrar el monto recibido', async () => {
    api.post.mockImplementation((url) => {
      if (url === '/tickets/quote') {
        return Promise.resolve({ data: { monto: 3000, descuentoReserva: 0, patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada } });
      }
    });
    const user = userEvent.setup();
    render(<ClientePanel />);

    await abrirParkingYCobrarDeLaFila(user);

    expect(await screen.findByText('Total a pagar: $3.000')).toBeInTheDocument();
    expect(screen.queryByLabelText('Monto recibido')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^efectivo$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^débito$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^crédito$/i })).toBeInTheDocument();
    // No hay ningún botón de Webpay: el cobro del dueño ya no pasa por ahí.
    expect(screen.queryByText(/webpay/i)).not.toBeInTheDocument();
  });

  test('cobro con tarjeta: no pide monto recibido y cierra el ticket con el método elegido', async () => {
    api.post.mockImplementation((url, body) => {
      if (url === '/tickets/quote') {
        return Promise.resolve({ data: { monto: 3000, descuentoReserva: 0, cotizacion: 'COT-1', patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada } });
      }
      if (url === '/tickets/close') {
        return Promise.resolve({ data: { estado: 'CERRADO', monto: 3000, codigo_qr: body.codigo_qr, metodo_pago: body.metodo_pago, patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada, descuentoReserva: 0 } });
      }
    });
    const user = userEvent.setup();
    render(<ClientePanel />);

    await abrirParkingYCobrarDeLaFila(user);
    await screen.findByText('Total a pagar: $3.000');
    await user.click(screen.getByRole('button', { name: /^débito$/i }));

    expect(screen.queryByLabelText('Monto recibido')).not.toBeInTheDocument();
    const confirmar = screen.getByRole('button', { name: /confirmar cobro con débito/i });
    await user.click(confirmar);

    expect(await screen.findByText(/cobro registrado \(débito\): \$3\.000/i)).toBeInTheDocument();
    // Se manda la cotización firmada: así el servidor cobra lo que el dueño le dijo al cliente.
    expect(api.post).toHaveBeenCalledWith('/tickets/close', { codigo_qr: 'QR-1', metodo_pago: 'DEBITO', cotizacion: 'COT-1', estacionamiento_id: 'p1' });
    // La cotización también dice desde qué estacionamiento se cobra.
    expect(api.post).toHaveBeenCalledWith('/tickets/quote', { codigo_qr: 'QR-1', estacionamiento_id: 'p1' });
  });

  test('un QR de otro estacionamiento avisa que no corresponde y no deja cobrar', async () => {
    api.post.mockImplementation(url => url === '/tickets/quote'
      ? Promise.reject({ response: { data: { error: 'Este ticket no corresponde a este estacionamiento: es de «Parking Norte».' } } })
      : Promise.resolve({ data: {} }));
    const user = userEvent.setup();
    render(<ClientePanel />);
    await abrirParkingYCobrarDeLaFila(user);

    expect(await screen.findByText(/no corresponde a este estacionamiento: es de «parking norte»/i)).toBeInTheDocument();
    expect(screen.queryByText(/total a pagar/i)).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalledWith('/tickets/close', expect.anything());
  });

  test('al confirmar el cobro el comprobante se imprime de inmediato', async () => {
    api.post.mockImplementation((url, body) => {
      if (url === '/tickets/quote') return Promise.resolve({ data: { monto: 3000, descuentoReserva: 0, cotizacion: 'COT-1', patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada } });
      if (url === '/tickets/close') return Promise.resolve({ data: { estado: 'CERRADO', monto: 3000, codigo_qr: body.codigo_qr, metodo_pago: body.metodo_pago, patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada, descuentoReserva: 0 } });
    });
    const user = userEvent.setup();
    render(<ClientePanel />);
    await abrirParkingYCobrarDeLaFila(user);
    await screen.findByText('Total a pagar: $3.000');
    await user.click(screen.getByRole('button', { name: /^débito$/i }));
    expect(imprimirDirecto).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /confirmar cobro con débito/i }));

    expect(await screen.findByText(/comprobante enviado a la impresora/i)).toBeInTheDocument();
    expect(imprimirDirecto).toHaveBeenCalledTimes(1);
    const datos = imprimirDirecto.mock.calls[0][0];
    expect(datos.codigo).toBe('QR-1');
    expect(datos.detalle).toContainEqual(['Total a pagar', '$3.000']);
    expect(datos.detalle).toContainEqual(['Método de pago', 'Débito']);
    // Se puede reimprimir si se acabó el papel.
    expect(screen.getByRole('button', { name: /imprimir comprobante/i })).toBeInTheDocument();
  });

  test('cobro en efectivo: exige un monto recibido suficiente antes de habilitar confirmar', async () => {
    api.post.mockImplementation((url) => {
      if (url === '/tickets/quote') {
        return Promise.resolve({ data: { monto: 3000, descuentoReserva: 0, patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada, minutos: 120, precio_minuto: 25, tarifa_minima: 500 } });
      }
    });
    const user = userEvent.setup();
    render(<ClientePanel />);

    await abrirParkingYCobrarDeLaFila(user);
    await screen.findByText('Total a pagar: $3.000');
    await user.click(screen.getByRole('button', { name: /^efectivo$/i }));

    const input = screen.getByLabelText('Monto recibido');
    const confirmar = screen.getByRole('button', { name: /confirmar cobro/i });
    expect(confirmar).toBeDisabled();

    await user.type(input, '2000');
    expect(confirmar).toBeDisabled();
    expect(screen.getByText(/falta: \$1\.000/i)).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, '5000');
    expect(confirmar).not.toBeDisabled();
    expect(screen.getByText(/vuelto: \$2\.000/i)).toBeInTheDocument();
  });
  describe('QR abierto por el dueño con sesión iniciada (escaneo con la cámara del teléfono)', () => {
    const quote = { data: { monto: 3000, descuentoReserva: 0, patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada, minutos: 120, precio_minuto: 25, tarifa_minima: 500 } };

    test('un ticket activo abre directo el cobro, con tiempo y tarifa', async () => {
      api.get.mockImplementation(url => {
        if (url === '/parking/mine') return Promise.resolve({ data: parking });
        if (url === '/tickets/active') return Promise.resolve({ data: [activo] });
        if (url === '/tickets/publico/QR-1') return Promise.resolve({ data: { estado: 'ACTIVO' } });
        return Promise.resolve({ data: [] });
      });
      api.post.mockImplementation(url => (url === '/tickets/quote' ? Promise.resolve(quote) : undefined));
      const consumido = vi.fn();

      render(<ClientePanel ticketInicial="QR-1" onTicketConsumido={consumido} />);

      expect(await screen.findByText('Total a pagar: $3.000')).toBeInTheDocument();
      expect(screen.getByText(/2 h estacionado · Tarifa \$25\/min · mínimo \$500/)).toBeInTheDocument();
      expect(api.post).toHaveBeenCalledWith('/tickets/quote', { codigo_qr: 'QR-1' });
      expect(consumido).toHaveBeenCalled();
    });

    test('también entiende el enlace completo del QR, no solo el código', async () => {
      api.get.mockImplementation(url => {
        if (url === '/parking/mine') return Promise.resolve({ data: parking });
        if (url === '/tickets/active') return Promise.resolve({ data: [] });
        if (url === '/tickets/publico/QR-1') return Promise.resolve({ data: { estado: 'ACTIVO' } });
        return Promise.resolve({ data: [] });
      });
      api.post.mockImplementation(url => (url === '/tickets/quote' ? Promise.resolve(quote) : undefined));

      render(<ClientePanel ticketInicial="https://estacionamientos-web.onrender.com/?ticket=QR-1" />);

      expect(await screen.findByText('Total a pagar: $3.000')).toBeInTheDocument();
      expect(api.post).toHaveBeenCalledWith('/tickets/quote', { codigo_qr: 'QR-1' });
    });

    test('una reserva no se cobra: deja el código listo para validarla', async () => {
      api.get.mockImplementation(url => {
        if (url === '/parking/mine') return Promise.resolve({ data: parking });
        if (url === '/tickets/active') return Promise.resolve({ data: [] });
        if (url === '/tickets/publico/RES-1') return Promise.resolve({ data: { estado: 'RESERVADO' } });
        return Promise.resolve({ data: [] });
      });

      render(<ClientePanel ticketInicial="RES-1" />);

      expect(await screen.findByText(/reserva encontrada/i)).toBeInTheDocument();
      expect(screen.getByLabelText('Código del ticket o reserva')).toHaveValue('RES-1');
      expect(api.post).not.toHaveBeenCalled();
    });

    test('un ticket ya cerrado avisa que ya fue cobrado', async () => {
      api.get.mockImplementation(url => {
        if (url === '/parking/mine') return Promise.resolve({ data: parking });
        if (url === '/tickets/active') return Promise.resolve({ data: [] });
        if (url === '/tickets/publico/OLD-1') return Promise.resolve({ data: { estado: 'CERRADO' } });
        return Promise.resolve({ data: [] });
      });

      render(<ClientePanel ticketInicial="OLD-1" />);

      expect(await screen.findByText(/ya fue cobrado y cerrado/i)).toBeInTheDocument();
    });
  });

  test('si pasan más de 3 minutos desde la cotización, vuelve a cotizar en vez de cobrar otro monto', async () => {
    const T0 = new Date('2026-03-10T15:00:00Z').getTime();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(T0);
    api.post.mockImplementation(url => {
      if (url === '/tickets/quote') {
        return Promise.resolve({ data: { monto: 3000, descuentoReserva: 0, cotizacion: 'COT-1', patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada } });
      }
    });
    const user = userEvent.setup();
    render(<ClientePanel />);

    await abrirParkingYCobrarDeLaFila(user);
    await screen.findByText('Total a pagar: $3.000');
    await user.click(screen.getByRole('button', { name: /^débito$/i }));

    dateNow.mockReturnValue(T0 + 4 * 60000);
    await user.click(screen.getByRole('button', { name: /confirmar cobro con débito/i }));

    expect(await screen.findByText(/el monto se actualizó/i)).toBeInTheDocument();
    expect(api.post.mock.calls.filter(([u]) => u === '/tickets/quote')).toHaveLength(2);
    expect(api.post.mock.calls.some(([u]) => u === '/tickets/close')).toBe(false);
    dateNow.mockRestore();
  });
});

describe('ClientePanel — dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('se refresca solo cada 20s, sin esperar a que el dueño cambie el filtro', async () => {
    // Timers reales: el polling usa setInterval real y RTL no combina bien su espera con fake timers.
    const dashboard = { totalTickets: 1, totalCobrado: 3000, horaPico: null, flujoPorHora: Array.from({ length: 24 }, (_, hora) => ({ hora, entradas: 0 })), tickets: [] };
    api.get.mockImplementation(url => {
      if (url === '/parking/mine') return Promise.resolve({ data: parking });
      if (url === '/tickets/dashboard') return Promise.resolve({ data: dashboard });
      return Promise.resolve({ data: [] });
    });
    const user = userEvent.setup();
    render(<ClientePanel />);

    await user.click(await screen.findByRole('tab', { name: /dashboard de tickets/i }));
    await screen.findByText('$3.000');
    expect(api.get.mock.calls.filter(([u]) => u === '/tickets/dashboard')).toHaveLength(1);

    await new Promise(resolve => setTimeout(resolve, 20500));
    expect(api.get.mock.calls.filter(([u]) => u === '/tickets/dashboard')).toHaveLength(2);
  }, 25000);

  test('muestra el desglose por medio de pago, el promedio, la permanencia y los abonos online', async () => {
    const dashboard = {
      totalTickets: 4, totalCobrado: 6000, cobros: 3, ticketPromedio: 2000, permanenciaPromedioMin: 95,
      cobradoPorMetodo: { EFECTIVO: 1000, DEBITO: 2000, CREDITO: 3000, SIN_REGISTRO: 0 },
      abonosReservas: { cantidad: 2, monto: 200 }, vehiculosDentro: 1,
      horaPico: { hora: 9, entradas: 3 },
      flujoPorHora: Array.from({ length: 24 }, (_, hora) => ({ hora, entradas: hora === 9 ? 3 : 0 })),
      tickets: []
    };
    api.get.mockImplementation(url => {
      if (url === '/parking/mine') return Promise.resolve({ data: parking });
      if (url === '/tickets/dashboard') return Promise.resolve({ data: dashboard });
      return Promise.resolve({ data: [] });
    });
    const user = userEvent.setup();
    render(<ClientePanel />);
    await user.click(await screen.findByRole('tab', { name: /dashboard de tickets/i }));

    await screen.findByText('$6.000');
    expect(screen.getByText(/3 cobros · promedio \$2\.000/)).toBeInTheDocument();
    expect(screen.getByText('$1.000')).toBeInTheDocument();
    expect(screen.getByText('$2.000')).toBeInTheDocument();
    expect(screen.getByText('$3.000')).toBeInTheDocument();
    expect(screen.getByText('1 h 35 min')).toBeInTheDocument();
    expect(screen.getByText('1 dentro ahora')).toBeInTheDocument();
    expect(screen.getByText(/\$200 en 2 abonos de reserva pagados online/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /mayor flujo entre las 9:00 y las 10:00, con 3 vehículos/i })).toBeInTheDocument();
  });

  test('si falla la carga muestra un error y permite reintentar', async () => {
    let falla = true;
    const dashboard = { totalTickets: 0, totalCobrado: 0, horaPico: null, flujoPorHora: Array.from({ length: 24 }, (_, hora) => ({ hora, entradas: 0 })), tickets: [] };
    api.get.mockImplementation(url => {
      if (url === '/parking/mine') return Promise.resolve({ data: parking });
      if (url === '/tickets/dashboard') return falla ? Promise.reject(new Error('red')) : Promise.resolve({ data: dashboard });
      return Promise.resolve({ data: [] });
    });
    const user = userEvent.setup();
    render(<ClientePanel />);
    await user.click(await screen.findByRole('tab', { name: /dashboard de tickets/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudieron cargar los datos del dashboard/i);
    falla = false;
    await user.click(screen.getByRole('button', { name: /reintentar/i }));
    await screen.findByText('$0');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('ClientePanel — emitir e imprimir al instante', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    imprimirDirecto.mockResolvedValue(true);
    api.get.mockImplementation(url => {
      if (url === '/parking/mine') return Promise.resolve({ data: parking });
      if (url === '/tickets/active') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    api.post.mockImplementation((url, body) => url === '/tickets'
      ? Promise.resolve({ data: { codigo_qr: 'QR-NUEVO', patente: body.patente, fecha_entrada: new Date().toISOString() } })
      : Promise.resolve({ data: {} }));
  });

  async function abrirEmision(user) {
    render(<ClientePanel />);
    await user.click(await screen.findByRole('button', { name: /abrir parking centro/i }));
    await user.click(await screen.findByRole('button', { name: /emitir ticket en parking centro/i }));
  }

  test('al leer la patente con la cámara emite el ticket y lo imprime sin más botones', async () => {
    const user = userEvent.setup();
    await abrirEmision(user);
    await user.click(screen.getByRole('button', { name: /leer con cámara/i }));
    await user.click(await screen.findByRole('button', { name: 'simular lectura' }));

    expect(await screen.findByText(/ticket enviado a la impresora/i)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/tickets', { estacionamiento_id: 'p1', patente: 'BBCD12' });
    expect(imprimirDirecto).toHaveBeenCalledTimes(1);
    const datos = imprimirDirecto.mock.calls[0][0];
    expect(datos.codigo).toBe('QR-NUEVO');
    expect(datos.detalle).toContainEqual(['Patente', 'BBCD12']);
    expect(screen.getByRole('button', { name: /imprimir ticket/i })).toBeInTheDocument();
  });

  test('si la emisión por cámara falla, deja la patente leída y el motivo para corregir', async () => {
    api.post.mockRejectedValue({ response: { data: { error: 'Ese vehículo ya está dentro' } } });
    const user = userEvent.setup();
    await abrirEmision(user);
    await user.click(screen.getByRole('button', { name: /leer con cámara/i }));
    await user.click(await screen.findByRole('button', { name: 'simular lectura' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Ese vehículo ya está dentro');
    expect(screen.getByLabelText('Patente del vehículo')).toHaveValue('BBCD12');
    expect(imprimirDirecto).not.toHaveBeenCalled();
  });

  test('a mano: escribir la patente no emite; Confirmar emite e imprime de inmediato', async () => {
    const user = userEvent.setup();
    await abrirEmision(user);
    await user.type(screen.getByLabelText('Patente del vehículo'), 'ab1234');
    expect(api.post).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /confirmar emisión/i }));

    expect(await screen.findByText(/ticket enviado a la impresora/i)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/tickets', { estacionamiento_id: 'p1', patente: 'AB1234' });
    expect(imprimirDirecto).toHaveBeenCalledTimes(1);
  });

  test('a mano: Enter en la patente cuenta como Confirmar', async () => {
    const user = userEvent.setup();
    await abrirEmision(user);
    await user.type(screen.getByLabelText('Patente del vehículo'), 'ab1234{Enter}');

    expect(await screen.findByText(/ticket enviado a la impresora/i)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  test('sin impresora conectada emite igual y deja el botón para imprimir', async () => {
    imprimirDirecto.mockResolvedValue(false);
    const user = userEvent.setup();
    await abrirEmision(user);
    await user.type(screen.getByLabelText('Patente del vehículo'), 'ab1234{Enter}');

    expect(await screen.findByText(/ticket emitido en parking centro/i)).toBeInTheDocument();
    expect(screen.queryByText(/enviado a la impresora/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /imprimir ticket/i })).toBeInTheDocument();
  });

  test('cerrar el lector deja escribir la patente a mano', async () => {
    const user = userEvent.setup();
    await abrirEmision(user);
    await user.click(screen.getByRole('button', { name: /leer con cámara/i }));
    await user.click(await screen.findByRole('button', { name: 'Cerrar lector' }));

    expect(screen.queryByRole('button', { name: 'simular lectura' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Patente del vehículo'), 'ab1234');
    expect(screen.getByLabelText('Patente del vehículo')).toHaveValue('ab1234');
    expect(api.post).not.toHaveBeenCalled();
  });

  test('al volver de Webpay abre la pestaña Pagos con el aviso del resultado', async () => {
    api.get.mockImplementation(url => {
      if (url === '/liquidaciones') return Promise.resolve({ data: { liquidaciones: [], enCurso: { periodo: '2026-12', ingresos: 0, comision_estimada: 0, saldo_estimado: 0 } } });
      if (url === '/parking/mine') return Promise.resolve({ data: parking });
      return Promise.resolve({ data: [] });
    });
    render(<ClientePanel tabInicial="pagos" avisoPago="pagada" />);
    expect(screen.getByRole('tab', { name: /pagos/i })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('status')).toHaveTextContent(/pago recibido/i);
  });
});

describe('ClientePanel — arriendos mensuales', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation(url => {
      if (url === '/parking/mine') return Promise.resolve({ data: parking });
      if (url === '/tickets/active') return Promise.resolve({ data: [activo] });
      return Promise.resolve({ data: [] });
    });
  });

  async function emitir(user, respuesta) {
    api.post.mockResolvedValue({ data: { codigo_qr: 'QR-9', patente: 'AB1234', fecha_entrada: new Date().toISOString(), ...respuesta } });
    render(<ClientePanel />);
    await user.click(await screen.findByRole('button', { name: /abrir parking centro/i }));
    await user.click(await screen.findByRole('button', { name: /emitir ticket en parking centro/i }));
    await user.type(screen.getByLabelText('Patente del vehículo'), 'AB1234');
    await user.click(screen.getByRole('button', { name: /confirmar emisión/i }));
  }

  test('con arriendo vigente, la entrada avisa en verde que no se cobra', async () => {
    const user = userEvent.setup();
    await emitir(user, { arriendo: { estado: 'VIGENTE', cliente_nombre: 'Ana Pérez', pagado_hasta: '2027-01-18' } });
    expect(await screen.findByText(/arriendo mensual vigente hasta el 18-01-2027 \(ana pérez\) — no se cobra/i)).toBeInTheDocument();
  });

  test('con arriendo vencido, avisa en amarillo que se cobra como auto normal', async () => {
    const user = userEvent.setup();
    await emitir(user, { arriendo: { estado: 'VENCIDO', cliente_nombre: 'Ana Pérez', pagado_hasta: '2026-12-10' } });
    expect(await screen.findByText(/arriendo mensual vencido el 10-12-2026: se cobra como auto normal/i)).toBeInTheDocument();
  });

  test('la salida de un auto con arriendo se confirma sin cobro y se registra como Mensual', async () => {
    api.post.mockImplementation((url, body) => {
      if (url === '/tickets/quote') return Promise.resolve({ data: { monto: 0, mensual: true, minutos: 40, patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', fecha_entrada: activo.fecha_entrada } });
      if (url === '/tickets/close') return Promise.resolve({ data: { estado: 'CERRADO', monto: 0, codigo_qr: body.codigo_qr, metodo_pago: 'MENSUAL', patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', fecha_entrada: activo.fecha_entrada } });
    });
    const user = userEvent.setup();
    render(<ClientePanel />);
    await abrirParkingYCobrarDeLaFila(user);
    expect(await screen.findByText(/arriendo mensual — no se cobra/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^efectivo$/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /registrar salida/i }));
    expect(api.post).toHaveBeenCalledWith('/tickets/close', { codigo_qr: 'QR-1', metodo_pago: 'MENSUAL', cotizacion: undefined, estacionamiento_id: 'p1' });
    expect(await screen.findByText(/salida registrada \(arriendo mensual\)/i)).toBeInTheDocument();
  });

  test('el panel tiene la pestaña Arriendos mensuales', async () => {
    render(<ClientePanel />);
    expect(screen.getByRole('tab', { name: /arriendos mensuales/i })).toBeInTheDocument();
  });
});

describe('ClientePanel — botón atrás del teléfono', () => {
  const dashboard = { totalTickets: 1, totalCobrado: 3000, horaPico: null, flujoPorHora: Array.from({ length: 24 }, (_, hora) => ({ hora, entradas: 0 })), tickets: [] };
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
    api.get.mockImplementation(url => {
      if (url === '/parking/mine') return Promise.resolve({ data: parking });
      if (url === '/tickets/active') return Promise.resolve({ data: [activo] });
      if (url === '/tickets/dashboard') return Promise.resolve({ data: dashboard });
      return Promise.resolve({ data: [] });
    });
    api.post.mockImplementation(url => url === '/tickets/quote'
      ? Promise.resolve({ data: { monto: 3000, descuentoReserva: 0, cotizacion: 'COT-1', patente: 'AB1234', estacionamiento_nombre: 'Parking Centro', estacionamiento_direccion: 'Centro', fecha_entrada: activo.fecha_entrada } })
      : Promise.resolve({ data: {} }));
  });

  const atras = () => act(() => { window.history.back(); });

  test('dentro de un estacionamiento, atrás vuelve a la lista', async () => {
    const user = userEvent.setup();
    render(<ClientePanel />);
    await user.click(await screen.findByRole('button', { name: /abrir parking centro/i }));
    await screen.findByText('AB1234');
    await atras();
    expect(await screen.findByRole('button', { name: /abrir parking centro/i })).toBeInTheDocument();
    expect(screen.queryByText(/volver a mis estacionamientos/i)).not.toBeInTheDocument();
  });

  test('emitiendo un ticket, atrás cancela la emisión y queda en el estacionamiento', async () => {
    const user = userEvent.setup();
    render(<ClientePanel />);
    await user.click(await screen.findByRole('button', { name: /abrir parking centro/i }));
    await user.click(await screen.findByRole('button', { name: /emitir ticket en parking centro/i }));
    expect(screen.getByLabelText('Patente del vehículo')).toBeInTheDocument();
    await atras();
    await waitFor(() => expect(screen.queryByLabelText('Patente del vehículo')).not.toBeInTheDocument());
    expect(screen.getByText(/volver a mis estacionamientos/i)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalledWith('/tickets', expect.anything());
  });

  test('cobrando, atrás cancela el cobro sin cobrar', async () => {
    const user = userEvent.setup();
    render(<ClientePanel />);
    await abrirParkingYCobrarDeLaFila(user);
    await screen.findByText('Total a pagar: $3.000');
    await atras();
    await waitFor(() => expect(screen.queryByText('Total a pagar: $3.000')).not.toBeInTheDocument());
    expect(screen.getByText('AB1234')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalledWith('/tickets/close', expect.anything());
  });

  test('cambiar de pestaña y volver atrás regresa a la pestaña anterior', async () => {
    const user = userEvent.setup();
    render(<ClientePanel />);
    await screen.findByRole('button', { name: /abrir parking centro/i });
    await user.click(screen.getByRole('tab', { name: /dashboard/i }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /abrir parking centro/i })).not.toBeInTheDocument());
    await atras();
    expect(await screen.findByRole('button', { name: /abrir parking centro/i })).toBeInTheDocument();
  });

  test('los botones de la página siguen funcionando y no dejan pasos repetidos', async () => {
    const user = userEvent.setup();
    render(<ClientePanel />);
    await user.click(await screen.findByRole('button', { name: /abrir parking centro/i }));
    await user.click(await screen.findByRole('button', { name: /volver a mis estacionamientos/i }));
    expect(await screen.findByRole('button', { name: /abrir parking centro/i })).toBeInTheDocument();
    // «Volver» deshace el paso en vez de apilar otro: un «atrás» extra no reabre el estacionamiento.
    await waitFor(() => expect(window.history.state?.dueno?.parking).toBeUndefined());
    await atras();
    await new Promise(r => setTimeout(r, 50));
    expect(screen.getByRole('button', { name: /abrir parking centro/i })).toBeInTheDocument();
  });
});
