import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

import ArriendosTab from './ArriendosTab.jsx';
import { api } from './services/api.js';

const parking = [{ id: 'p1', nombre: 'Parking Centro', cupos_disponibles: 4 }];
const vigente = { id: 'a1', estacionamiento_id: 'p1', estacionamiento_nombre: 'Parking Centro', cliente_nombre: 'Ana Pérez', patente: 'AB1234', patente2: 'BCD12', valor_mensual: 45000, pagado_hasta: '2027-01-18', estado: 'ACTIVO', vigente: true, dias_restantes: 30 };
const porVencer = { ...vigente, id: 'a2', cliente_nombre: 'Luis Rojas', patente: 'BBCD12', patente2: null, dias_restantes: 3, pagado_hasta: '2026-12-22' };
const vencido = { ...vigente, id: 'a3', cliente_nombre: 'Rosa Díaz', patente: 'XY9876', patente2: null, vigente: false, dias_restantes: -2, pagado_hasta: '2026-12-17' };

describe('ArriendosTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({ data: [vigente, porVencer, vencido] });
  });

  test('lista los arriendos con su estado: vigente, por vencer y vencido', async () => {
    render(<ArriendosTab parking={parking} />);
    const fila = async nombre => (await screen.findByText(nombre)).closest('tr');
    expect(within(await fila('Ana Pérez')).getByText(/vigente hasta 18-01-2027/i)).toBeInTheDocument();
    expect(within(await fila('Luis Rojas')).getByText(/vence en 3 días/i)).toBeInTheDocument();
    expect(within(await fila('Rosa Díaz')).getByText(/vencido el 17-12-2026/i)).toBeInTheDocument();
    expect(within(await fila('Ana Pérez')).getByText('AB1234 · BCD12')).toBeInTheDocument();
  });

  test('crear un arriendo envía los datos y el medio del primer pago', async () => {
    api.post.mockResolvedValue({ data: { ...vigente, id: 'a9' } });
    const user = userEvent.setup();
    render(<ArriendosTab parking={parking} />);
    await user.click(await screen.findByRole('button', { name: /nuevo arriendo/i }));
    await user.type(screen.getByLabelText(/nombre del cliente/i), 'Pedro Soto');
    await user.type(screen.getByLabelText(/^patente$/i), 'gh-1234');
    await user.type(screen.getByLabelText(/valor mensual/i), '40000');
    await user.selectOptions(screen.getByLabelText(/medio del primer pago/i), 'TRANSFERENCIA');
    await user.click(screen.getByRole('button', { name: /guardar arriendo/i }));
    expect(api.post).toHaveBeenCalledWith('/arriendos', {
      estacionamiento_id: 'p1', cliente_nombre: 'Pedro Soto', cliente_email: '', patente: 'GH1234', patente2: '', valor_mensual: 40000, metodo_pago: 'TRANSFERENCIA'
    });
  });

  test('muestra el error del servidor al crear', async () => {
    api.post.mockRejectedValue({ response: { data: { error: 'No quedan cupos libres para asegurar un espacio mensual' } } });
    const user = userEvent.setup();
    render(<ArriendosTab parking={parking} />);
    await user.click(await screen.findByRole('button', { name: /nuevo arriendo/i }));
    await user.type(screen.getByLabelText(/nombre del cliente/i), 'Pedro Soto');
    await user.type(screen.getByLabelText(/^patente$/i), 'GH1234');
    await user.type(screen.getByLabelText(/valor mensual/i), '40000');
    await user.click(screen.getByRole('button', { name: /guardar arriendo/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no quedan cupos libres/i);
  });

  test('registrar el pago de un mes y terminar un arriendo', async () => {
    api.post.mockResolvedValue({ data: {} });
    const user = userEvent.setup();
    render(<ArriendosTab parking={parking} />);
    const fila = (await screen.findByText('Rosa Díaz')).closest('tr');
    await user.click(within(fila).getByRole('button', { name: /registrar pago/i }));
    await user.selectOptions(within(fila).getByLabelText(/medio de pago/i), 'DEBITO');
    await user.click(within(fila).getByRole('button', { name: /confirmar pago de \$45\.000/i }));
    expect(api.post).toHaveBeenCalledWith('/arriendos/a3/pagos', { metodo_pago: 'DEBITO' });

    await user.click(within(fila).getByRole('button', { name: /terminar/i }));
    await user.click(within(fila).getByRole('button', { name: /sí, terminar/i }));
    expect(api.post).toHaveBeenCalledWith('/arriendos/a3/terminar');
  });
});
