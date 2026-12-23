import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./utils/print.js', () => ({ imprimirTicket: vi.fn() }));
vi.mock('./utils/ticketImagen.js', () => ({ compartirTicket: vi.fn(), puedeCompartirImagen: vi.fn(() => false) }));
import { imprimirTicket } from './utils/print.js';
import { compartirTicket, puedeCompartirImagen } from './utils/ticketImagen.js';
import { BotonImprimir, ConexionImpresora, imprimirDirecto } from './Impresora.jsx';
import { armarTicket, fila, limpiar, partir } from './utils/impresora.js';

const datos = { nombreEstacionamiento: 'Parking', codigo: 'abc', detalle: [['Patente', 'BCDF12']] };

function puertoFalso({ falla } = {}) {
  const enviados = [];
  return {
    enviados,
    open: vi.fn(() => (falla ? Promise.reject(new DOMException('x', 'NetworkError')) : Promise.resolve())),
    close: vi.fn(() => Promise.resolve()),
    forget: vi.fn(() => Promise.resolve()),
    writable: { getWriter: () => ({ write: async b => { enviados.push(...b); }, close: async () => {}, abort: async () => {}, releaseLock() {} }) }
  };
}
function conSerial(serial) { Object.defineProperty(navigator, 'serial', { value: serial, configurable: true }); }

beforeEach(() => vi.clearAllMocks());
afterEach(() => { delete navigator.serial; });

describe('formato del ticket ESC/POS', () => {
  test('quita los caracteres de control: un nombre no puede colar comandos a la impresora', () => {
    expect(limpiar('Par\x1b@king\x1d(k\x00 \x9b')).toBe('Par@king(k');
    const normal = armarTicket({ ...datos, nombreEstacionamiento: 'AB' });
    const malo = armarTicket({ ...datos, nombreEstacionamiento: 'A\x1b\x1d\x10B' });
    const controles = t => [...t].filter(b => [0x1b, 0x1d, 0x10].includes(b)).length;
    expect(controles(malo)).toBe(controles(normal));
  });

  test('conserva tildes y ñ, y reemplaza lo que la impresora no tiene', () => {
    expect(limpiar('Curicó — Ñuñoa · ÁREA 😀')).toBe('Curicó - Ñuñoa - AREA ?');
    expect([...armarTicket({ ...datos, nombreEstacionamiento: 'ó' })]).toContain(0xa2);
  });

  test('ninguna línea pasa de 32 caracteres', () => {
    expect(fila('Patente', 'BCDF12')).toEqual(['Patente' + ' '.repeat(19) + 'BCDF12']);
    const largas = [...partir('Comprobante de pago — Gracias por su preferencia'), ...partir('x'.repeat(70)), ...fila('Descuento reserva pagada', '-$100.000.000')];
    expect(Math.max(...largas.map(l => l.length))).toBeLessThanOrEqual(32);
    expect(partir('x'.repeat(70)).join('')).toBe('x'.repeat(70));
  });

  test('el QR lleva el enlace completo del ticket', () => {
    expect(String.fromCharCode(...armarTicket(datos))).toContain('/?ticket=abc');
  });
});

describe('BotonImprimir', () => {
  test('sin Web Serial usa el diálogo del navegador', async () => {
    const user = userEvent.setup();
    render(<BotonImprimir datos={datos}>Imprimir ticket</BotonImprimir>);
    await user.click(screen.getByRole('button', { name: 'Imprimir ticket' }));
    expect(imprimirTicket).toHaveBeenCalledOnce();
  });

  test('la primera vez pide elegir la impresora y luego imprime; si se cancela, ofrece otra', async () => {
    const p = puertoFalso();
    let elegidos = [];
    const requestPort = vi.fn().mockRejectedValueOnce(new DOMException('x', 'NotFoundError')).mockImplementationOnce(async () => { elegidos = [p]; return p; });
    conSerial({ getPorts: async () => elegidos, requestPort });
    const user = userEvent.setup();
    render(<><ConexionImpresora /><BotonImprimir datos={datos}>Imprimir ticket</BotonImprimir></>);
    await user.click(screen.getByRole('button', { name: 'Imprimir ticket' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no elegiste impresora/i);
    expect(screen.getByRole('button', { name: 'Usar otra impresora' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Imprimir ticket' }));
    await vi.waitFor(() => expect(String.fromCharCode(...p.enviados)).toContain('BCDF12'));
    expect(await screen.findByRole('button', { name: 'Cambiar impresora' })).toBeInTheDocument();
    expect(imprimirTicket).not.toHaveBeenCalled();
  });

  test('con impresora conectada envía el ticket directo y cierra el puerto', async () => {
    const p = puertoFalso();
    conSerial({ getPorts: async () => [p] });
    render(<BotonImprimir datos={datos}>Imprimir ticket</BotonImprimir>);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Imprimir ticket' }));
    await vi.waitFor(() => expect(p.close).toHaveBeenCalled());
    expect(String.fromCharCode(...p.enviados)).toContain('BCDF12');
    expect(imprimirTicket).not.toHaveBeenCalled();
  });

  test('si la impresora está apagada avisa y ofrece otra impresora', async () => {
    conSerial({ getPorts: async () => [puertoFalso({ falla: true })] });
    const user = userEvent.setup();
    render(<BotonImprimir datos={datos}>Imprimir ticket</BotonImprimir>);
    await user.click(screen.getByRole('button', { name: 'Imprimir ticket' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/encendida/);
    await user.click(screen.getByRole('button', { name: 'Usar otra impresora' }));
    expect(imprimirTicket).toHaveBeenCalledWith({ ...datos, termica: true });
  });
});

describe('ticket como imagen en el celular', () => {
  afterEach(() => puedeCompartirImagen.mockReturnValue(false));

  test('en un computador sin compartir, no ofrece la app de impresión', () => {
    render(<BotonImprimir datos={datos}>Imprimir ticket</BotonImprimir>);
    expect(screen.queryByRole('button', { name: /app de impresión/ })).not.toBeInTheDocument();
  });

  test('en el celular sin conexión directa, «Imprimir ticket» va directo a la app de impresión (no al diálogo carta)', async () => {
    puedeCompartirImagen.mockReturnValue(true);
    render(<BotonImprimir datos={datos}>Imprimir ticket</BotonImprimir>);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole('button', { name: /imprimir ticket/i }));
    expect(compartirTicket).toHaveBeenCalledWith(datos);
    expect(imprimirTicket).not.toHaveBeenCalled();
  });

  test('si compartir falla, avisa', async () => {
    puedeCompartirImagen.mockReturnValue(true);
    compartirTicket.mockRejectedValueOnce(new Error('x'));
    render(<BotonImprimir datos={datos}>Imprimir ticket</BotonImprimir>);
    await userEvent.setup().click(screen.getByRole('button', { name: /imprimir ticket/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudo enviar el ticket a la app de impresión/i);
  });

  test('en un celular que sí conecta directo, conserva los dos caminos', () => {
    puedeCompartirImagen.mockReturnValue(true);
    conSerial({ getPorts: vi.fn(() => Promise.resolve([])), requestPort: vi.fn() });
    render(<BotonImprimir datos={datos}>Imprimir ticket</BotonImprimir>);
    expect(screen.getByRole('button', { name: /imprimir ticket/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /app de impresión/ })).toBeInTheDocument();
  });
});

describe('ConexionImpresora', () => {
  test('en un navegador sin conexión directa indica cuál usar', () => {
    render(<ConexionImpresora />);
    expect(screen.getByText(/abre esta página en Chrome o Edge/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('conectar reemplaza la impresora anterior, y cancelar el selector no es un error', async () => {
    const vieja = puertoFalso();
    const nueva = puertoFalso();
    const requestPort = vi.fn().mockRejectedValueOnce(new DOMException('x', 'NotFoundError')).mockResolvedValueOnce(nueva);
    const getPorts = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([vieja, nueva]);
    conSerial({ requestPort, getPorts });
    const user = userEvent.setup();
    render(<ConexionImpresora />);
    const boton = await screen.findByRole('button', { name: 'Conectar impresora' });
    await user.click(boton);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(boton);
    expect(await screen.findByRole('button', { name: 'Cambiar impresora' })).toBeInTheDocument();
    expect(vieja.forget).toHaveBeenCalled();
    expect(nueva.forget).not.toHaveBeenCalled();
  });
});

describe('imprimirDirecto (impresión automática sin tocar botones)', () => {
  test('sin soporte de conexión directa devuelve false y no abre el diálogo del navegador', async () => {
    expect(await imprimirDirecto(datos)).toBe(false);
    expect(imprimirTicket).not.toHaveBeenCalled();
  });

  test('sin impresora elegida devuelve false y nunca pide elegir una', async () => {
    const requestPort = vi.fn();
    conSerial({ getPorts: vi.fn(() => Promise.resolve([])), requestPort });
    expect(await imprimirDirecto(datos)).toBe(false);
    expect(requestPort).not.toHaveBeenCalled();
  });

  test('con la impresora ya elegida envía el ticket y devuelve true', async () => {
    const puerto = puertoFalso();
    conSerial({ getPorts: vi.fn(() => Promise.resolve([puerto])), requestPort: vi.fn() });
    expect(await imprimirDirecto(datos)).toBe(true);
    expect(puerto.enviados).toEqual(Array.from(armarTicket(datos)));
  });

  test('si la impresora falla devuelve false en vez de romper la emisión', async () => {
    conSerial({ getPorts: vi.fn(() => Promise.resolve([puertoFalso({ falla: true })])), requestPort: vi.fn() });
    expect(await imprimirDirecto(datos)).toBe(false);
  });
});
