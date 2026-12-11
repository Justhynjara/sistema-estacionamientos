import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }
}));
// El mapa real (Leaflet) no corre en jsdom: se reemplaza por un botón que entrega una ubicación.
vi.mock('./LocationPicker.jsx', () => ({
  default: ({ onChange }) => <button type="button" onClick={() => onChange({ lat: -34.98, lng: -71.24 })}>Marcar en el mapa</button>
}));

import SolicitudesTab from './SolicitudesTab.jsx';
import { api } from './services/api.js';

const base = {
  id: 's1', nombre_establecimiento: 'Parking Centro', nombre_solicitante: 'Ana', email: 'ana@x.cl', direccion: 'Prat 1',
  latitud: -34.98, longitud: -71.24, precio_minuto: 20, tarifa_minima: 0, cupo_estimado: 30, estado: 'APROBADA',
  cliente_id: 'u1', cliente_email: 'ana@x.cl', cuenta_activada: false
};

function preparar(s) {
  api.get.mockImplementation(url => Promise.resolve({ data: url === '/solicitudes' ? [s] : { ...s, fotos: [] } }));
}

beforeEach(() => {
  vi.clearAllMocks();
  api.post.mockResolvedValue({ data: { id: 'p1' } });
});

describe('SolicitudesTab — el admin solo crea el estacionamiento', () => {
  test('muestra la cuenta designada y crea el estacionamiento con el cupo que fija el admin', async () => {
    preparar(base);
    const user = userEvent.setup();
    render(<SolicitudesTab />);
    await user.click(await screen.findByRole('button', { name: 'Ver detalle' }));

    expect(screen.getByText(/Pendiente de activar/)).toBeInTheDocument();
    const cupo = screen.getByLabelText('Cupo máximo aprobado');
    expect(cupo).toHaveValue(30);
    await user.clear(cupo);
    await user.type(cupo, '25');
    await user.click(screen.getByRole('button', { name: /Crear estacionamiento/ }));

    expect(api.post).toHaveBeenCalledWith('/solicitudes/s1/estacionamiento', { cupo_maximo: 25 });
  });

  test('si la postulación no trae ubicación, exige marcarla en el mapa', async () => {
    preparar({ ...base, latitud: null, longitud: null });
    const user = userEvent.setup();
    render(<SolicitudesTab />);
    await user.click(await screen.findByRole('button', { name: 'Ver detalle' }));

    await user.click(screen.getByRole('button', { name: /Crear estacionamiento/ }));
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Marca la ubicación');

    await user.click(screen.getByRole('button', { name: 'Marcar en el mapa' }));
    await user.click(screen.getByRole('button', { name: /Crear estacionamiento/ }));
    expect(api.post).toHaveBeenCalledWith('/solicitudes/s1/estacionamiento', { cupo_maximo: 30, latitud: -34.98, longitud: -71.24 });
  });

  test('muestra el error de la API', async () => {
    preparar(base);
    api.post.mockRejectedValue({ response: { data: { error: 'La postulación no tiene una cuenta de dueño activa.' } } });
    const user = userEvent.setup();
    render(<SolicitudesTab />);
    await user.click(await screen.findByRole('button', { name: 'Ver detalle' }));
    await user.click(screen.getByRole('button', { name: /Crear estacionamiento/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('no tiene una cuenta de dueño activa');
  });
});
