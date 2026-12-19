import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('./utils/webpay.js', () => ({ redirectToWebpay: vi.fn() }));

import PagosTab from './PagosTab.jsx';
import { api } from './services/api.js';
import { redirectToWebpay } from './utils/webpay.js';

const pendiente = {
  id: '11111111-1111-4111-8111-111111111111', periodo: '2026-11', estado: 'PENDIENTE',
  cobrado_tickets: 1250000, cantidad_tickets: 410, cobrado_reservas: 4300, cantidad_reservas: 43,
  ingresos: 1254300, porcentaje: 20, comision: 250860, saldo: 246560, detalle: []
};
const aFavor = { ...pendiente, id: '22222222-2222-4222-8222-222222222222', periodo: '2026-10', estado: 'A_FAVOR_DUENO', cobrado_tickets: 0, cobrado_reservas: 500, ingresos: 500, comision: 100, saldo: -400 };
const enCurso = { periodo: '2026-12', ingresos: 380000, comision_estimada: 76000, saldo_estimado: 75000 };

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: { liquidaciones: [pendiente, aFavor], enCurso } });
});

describe('PagosTab', () => {
  test('muestra el desglose y el total a pagar de una liquidación pendiente', async () => {
    render(<PagosTab />);
    expect(await screen.findByRole('heading', { name: /liquidación de noviembre 2026/i })).toBeInTheDocument();
    expect(screen.getAllByText('Cobrado en tus recintos')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Comisión 20 % (IVA incluido)')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Menos reservas ya recaudadas')[0]).toBeInTheDocument();
    expect(screen.getByText('Total a pagar')).toBeInTheDocument();
    expect(screen.getByText('$246.560')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/liquidaciones');
  });

  test('Pagar con Webpay lleva a la URL que entrega el servidor', async () => {
    api.post.mockResolvedValue({ data: { url: 'https://webpay.test/pagar', token: 'tok' } });
    render(<PagosTab />);
    await userEvent.click(await screen.findByRole('button', { name: /pagar con webpay/i }));
    expect(api.post).toHaveBeenCalledWith(`/liquidaciones/${pendiente.id}/pagar`);
    expect(redirectToWebpay).toHaveBeenCalledWith('https://webpay.test/pagar', 'tok');
  });

  test('a favor del dueño muestra que Estacionados le transferirá', async () => {
    render(<PagosTab />);
    expect(await screen.findByText(/estacionados te transferirá \$400/i)).toBeInTheDocument();
  });

  test('muestra el mes en curso como estimado', async () => {
    render(<PagosTab />);
    expect(await screen.findByText(/llevas \$380\.000/i)).toBeInTheDocument();
    expect(screen.getByText(/comisión estimada \$76\.000/i)).toBeInTheDocument();
  });

  test('avisa el resultado al volver de Webpay', async () => {
    render(<PagosTab avisoPago="pagada" />);
    expect(await screen.findByRole('status')).toHaveTextContent(/pago recibido/i);
  });

  test('un error del servidor al pagar se muestra', async () => {
    api.post.mockRejectedValue({ response: { data: { error: 'Esta liquidación no tiene un saldo pendiente de pago' } } });
    render(<PagosTab />);
    await userEvent.click(await screen.findByRole('button', { name: /pagar con webpay/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no tiene un saldo pendiente');
  });
});

describe('PagosTab — arriendos mensuales', () => {
  test('la liquidación muestra la línea de arriendos mensuales cuando los hay', async () => {
    api.get.mockResolvedValue({ data: { liquidaciones: [{ ...pendiente, cobrado_arriendos: 90000, cantidad_arriendos: 2 }], enCurso } });
    render(<PagosTab />);
    expect(await screen.findByText('Arriendos mensuales (2)')).toBeInTheDocument();
    expect(screen.getByText('$90.000')).toBeInTheDocument();
  });

  test('sin arriendos no aparece la línea', async () => {
    render(<PagosTab />);
    await screen.findAllByText(/liquidación de/i);
    expect(screen.queryByText(/arriendos mensuales/i)).not.toBeInTheDocument();
  });
});
