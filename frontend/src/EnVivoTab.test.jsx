import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, within } from '@testing-library/react';

vi.mock('./services/api.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

import EnVivoTab from './EnVivoTab.jsx';
import { api } from './services/api.js';

const resumen = total => ({
  total,
  porSeccion: { busqueda: total - 20, ticket: 5, duenio: 9, admin: 4, soporte: 2, otra: 0 },
  maximo: { valor: 318, en: '2026-12-10T22:42:00.000Z' },
  historial: [{ en: '2026-12-10T22:40:00.000Z', valor: 100 }, { en: '2026-12-10T22:40:10.000Z', valor: total }]
});

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('EnVivoTab', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    api.get.mockResolvedValue({ data: resumen(312) });
    api.post.mockResolvedValue({ data: { ok: true } });
  });
  afterEach(() => vi.useRealTimers());

  test('muestra los conectados, el máximo con su hora y dónde están', async () => {
    render(<EnVivoTab />);
    await flush();
    expect(screen.getByTestId('conectados')).toHaveTextContent('312');
    const max = screen.getByTestId('maximo');
    expect(max).toHaveTextContent('318');
    expect(max).toHaveTextContent(/\d{2}:\d{2}/);
    const donde = screen.getByRole('list', { name: /dónde están/i });
    for (const etiqueta of ['Búsqueda', 'Ticket escaneado', 'Panel de dueños', 'Administración', 'Soporte', 'Otras páginas']) {
      expect(within(donde).getByText(etiqueta)).toBeInTheDocument();
    }
    expect(within(donde).getByText('292')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /conectados en los últimos 30 minutos/i })).toBeInTheDocument();
    expect(document.body.textContent.toLowerCase()).not.toContain('simulad');
  });

  test('se actualiza solo cada 2 segundos', async () => {
    render(<EnVivoTab />);
    await flush();
    api.get.mockResolvedValue({ data: resumen(340) });
    await act(async () => { vi.advanceTimersByTime(2000); });
    await flush();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('conectados')).toHaveTextContent('340');
  });

  test('"Reiniciar máximo" llama al servidor y vuelve a cargar', async () => {
    render(<EnVivoTab />);
    await flush();
    await act(async () => { screen.getByRole('button', { name: /reiniciar máximo/i }).click(); });
    await flush();
    expect(api.post).toHaveBeenCalledWith('/admin/presencia/reiniciar-maximo');
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  test('si falla la conexión avisa sin perder los últimos datos', async () => {
    render(<EnVivoTab />);
    await flush();
    api.get.mockRejectedValue(new Error('red'));
    await act(async () => { vi.advanceTimersByTime(2000); });
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(/no pudimos actualizar/i);
    expect(screen.getByTestId('conectados')).toHaveTextContent('312');
  });

  test('deja de consultar al cerrar la pestaña', async () => {
    const { unmount } = render(<EnVivoTab />);
    await flush();
    unmount();
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});
