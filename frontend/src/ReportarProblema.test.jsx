import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

import ReportarProblema from './ReportarProblema.jsx';
import { api } from './services/api.js';

const LISTA = [
  { id: 'r1', categoria: 'PAGO', asunto: 'No me cobró', jiraKey: 'SOP-12', estado: 'EN_CURSO', createdAt: '2026-12-16T15:00:00Z' },
  { id: 'r2', categoria: 'CUENTA', asunto: 'No puedo entrar', jiraKey: null, estado: 'RECIBIDO', createdAt: '2026-12-16T16:00:00Z' }
];

function mockGet({ reportes = LISTA, recintos = [] } = {}) {
  api.get.mockImplementation(url => {
    if (url === '/reportes/mios') return Promise.resolve({ data: reportes });
    if (url === '/parking/mine') return Promise.resolve({ data: recintos });
    return Promise.reject(new Error(`no esperado: ${url}`));
  });
}

async function completar(user, { asunto = 'El pago no se registró', detalle = 'Pagué con Webpay y el ticket sigue activo.' } = {}) {
  await user.selectOptions(screen.getByLabelText('Categoría'), 'PAGO');
  await user.type(screen.getByLabelText('Asunto'), asunto);
  await user.type(screen.getByLabelText('Detalle'), detalle);
}

describe('ReportarProblema', () => {
  beforeEach(() => vi.clearAllMocks());

  test('conductor ve el campo de código y no el selector de estacionamiento', async () => {
    mockGet();
    render(<ReportarProblema rol="USUARIO" onCerrar={vi.fn()} />);
    expect(await screen.findByLabelText(/código del ticket o reserva/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^estacionamiento/i)).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/parking/mine');
  });

  test('dueño elige entre sus estacionamientos', async () => {
    mockGet({ recintos: [{ id: 'e1', nombre: 'Recinto Centro' }, { id: 'e2', nombre: 'Recinto Norte' }] });
    render(<ReportarProblema rol="CLIENTE" onCerrar={vi.fn()} />);
    const sel = await screen.findByLabelText(/^estacionamiento/i);
    expect(await screen.findByRole('option', { name: 'Recinto Norte' })).toBeInTheDocument();
    expect(sel).toBeInTheDocument();
    expect(screen.queryByLabelText(/código del ticket o reserva/i)).not.toBeInTheDocument();
  });

  test('asunto muy corto: muestra el error y no llama a la API', async () => {
    mockGet();
    const user = userEvent.setup();
    render(<ReportarProblema rol="USUARIO" onCerrar={vi.fn()} />);
    await completar(user, { asunto: 'abc' });
    await user.click(screen.getByRole('button', { name: /enviar reporte/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/asunto/i);
    expect(api.post).not.toHaveBeenCalled();
  });

  test('envío correcto: confirma, manda los datos y recarga la lista', async () => {
    mockGet();
    api.post.mockResolvedValue({ data: { id: 'r3', jiraKey: 'SOP-13', estado: 'RECIBIDO' } });
    const user = userEvent.setup();
    render(<ReportarProblema rol="USUARIO" onCerrar={vi.fn()} />);
    await completar(user);
    await user.type(screen.getByLabelText(/código del ticket o reserva/i), 'ABC123');
    await user.click(screen.getByRole('button', { name: /enviar reporte/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/recibimos tu reporte/i);
    expect(screen.getByRole('status')).toHaveTextContent('SOP-13');
    expect(api.post).toHaveBeenCalledWith('/reportes', {
      categoria: 'PAGO', asunto: 'El pago no se registró', detalle: 'Pagué con Webpay y el ticket sigue activo.', referencia: 'ABC123'
    });
    expect(api.get.mock.calls.filter(c => c[0] === '/reportes/mios').length).toBe(2);
    expect(screen.getByLabelText('Asunto')).toHaveValue('');
  });

  test('Mis reportes muestra número y estado, y "Recibido" sin número para los pendientes', async () => {
    mockGet();
    render(<ReportarProblema rol="USUARIO" onCerrar={vi.fn()} />);
    expect(await screen.findByText('SOP-12')).toBeInTheDocument();
    expect(screen.getByText('En curso')).toBeInTheDocument();
    expect(screen.getByText('Recibido')).toBeInTheDocument();
    expect(screen.getByText('No puedo entrar')).toBeInTheDocument();
  });

  test('error de la API (por ejemplo, demasiados reportes) se muestra tal cual', async () => {
    mockGet({ reportes: [] });
    api.post.mockRejectedValue({ response: { status: 429, data: { error: 'Ya enviaste varios reportes en la última hora.' } } });
    const user = userEvent.setup();
    render(<ReportarProblema rol="USUARIO" onCerrar={vi.fn()} />);
    await completar(user);
    await user.click(screen.getByRole('button', { name: /enviar reporte/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ya enviaste varios reportes en la última hora.');
  });
});
