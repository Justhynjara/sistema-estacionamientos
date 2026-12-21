import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({ api: { get: vi.fn(), patch: vi.fn() } }));

import LiquidacionesTab from './LiquidacionesTab.jsx';
import { api } from './services/api.js';

const base = { periodo: '2026-11', cobrado_tickets: 15000, cantidad_tickets: 2, cobrado_reservas: 300, cantidad_reservas: 3, ingresos: 15300, porcentaje: 20, comision: 3060 };
const pendiente = { ...base, id: 'a1', cliente_nombre: 'Ana Dueña', cliente_email: 'ana@x.cl', saldo: 2760, estado: 'PENDIENTE', cobranza: 'SUSPENDIDA', vence_en: '2026-12-11' };
const aFavor = { ...base, id: 'b2', cliente_nombre: 'Beto Dueño', cliente_email: 'beto@x.cl', saldo: -400, estado: 'A_FAVOR_DUENO', cobranza: 'AL_DIA', vence_en: '2026-12-11' };

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: [pendiente, aFavor] });
  api.patch.mockResolvedValue({ data: {} });
});

const filaDe = nombre => screen.getByText(nombre).closest('tr');

describe('LiquidacionesTab', () => {
  test('lista las liquidaciones del mes con su estado', async () => {
    render(<LiquidacionesTab />);
    expect(await screen.findByText('Ana Dueña')).toBeInTheDocument();
    expect(within(filaDe('Ana Dueña')).getByText('Pendiente')).toBeInTheDocument();
    expect(within(filaDe('Ana Dueña')).getByText('$2.760')).toBeInTheDocument();
    expect(within(filaDe('Beto Dueño')).getByText('A favor del dueño')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/liquidaciones/admin', { params: { periodo: expect.stringMatching(/^\d{4}-\d{2}$/) } });
  });

  test('muestra el estado de cobranza y el vencimiento', async () => {
    render(<LiquidacionesTab />);
    await screen.findByText('Ana Dueña');
    expect(within(filaDe('Ana Dueña')).getByText('Suspendida')).toBeInTheDocument();
    expect(within(filaDe('Ana Dueña')).getByText('Vence 11-12-2026')).toBeInTheDocument();
    expect(within(filaDe('Beto Dueño')).getByText('Al día')).toBeInTheDocument();
  });

  test('marcar pagada pide confirmación en la página y llama al PATCH', async () => {
    const user = userEvent.setup();
    render(<LiquidacionesTab />);
    await screen.findByText('Ana Dueña');
    await user.click(within(filaDe('Ana Dueña')).getByRole('button', { name: /marcar pagada/i }));
    expect(api.patch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /confirmar/i }));
    expect(api.patch).toHaveBeenCalledWith('/liquidaciones/admin/a1', { estado: 'PAGADA' });
  });

  test('marcar transferida solo aparece en las que son a favor del dueño', async () => {
    render(<LiquidacionesTab />);
    await screen.findByText('Ana Dueña');
    expect(within(filaDe('Ana Dueña')).queryByRole('button', { name: /marcar transferida/i })).not.toBeInTheDocument();
    expect(within(filaDe('Beto Dueño')).getByRole('button', { name: /marcar transferida/i })).toBeInTheDocument();
    expect(within(filaDe('Beto Dueño')).queryByRole('button', { name: /marcar pagada/i })).not.toBeInTheDocument();
  });
});
