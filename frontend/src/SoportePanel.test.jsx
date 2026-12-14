import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }
}));

import SoportePanel, { resumenRevision } from './SoportePanel.jsx';
import { api } from './services/api.js';

const solicitud = {
  id: 's1', nombre_establecimiento: 'Parking Centro', nombre_solicitante: 'Ana Pérez', email: 'ana@x.cl',
  direccion: 'Prat 1', precio_minuto: 20, tarifa_minima: 0, cupo_estimado: 30, estado: 'PENDIENTE', fotos: [], created_at: '2026-12-01'
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation(url => Promise.resolve({ data: url === '/solicitudes' ? [solicitud] : solicitud }));
  api.patch.mockResolvedValue({ data: { id: 's1', estado: 'APROBADA', cuenta: 'creada', notificacion: 'enviada', invitacion: 'enviada' } });
});

async function abrir(user) {
  render(<SoportePanel />);
  await user.click(await screen.findByRole('button', { name: 'Revisar' }));
  await screen.findByLabelText('Correo de la cuenta del dueño');
}

describe('SoportePanel — cuenta del dueño al aprobar', () => {
  test('por defecto crea la cuenta con el nombre y el correo del postulante', async () => {
    const user = userEvent.setup();
    await abrir(user);

    expect(screen.getByLabelText('Nombre de la cuenta del dueño')).toHaveValue('Ana Pérez');
    await user.click(screen.getByRole('button', { name: /Aprobar/ }));

    expect(api.patch).toHaveBeenCalledWith('/solicitudes/s1/revision', {
      estado: 'APROBADA', comentario: null, cuenta: { nombre: 'Ana Pérez', email: 'ana@x.cl' }
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Se creó la cuenta de ana@x.cl');
  });

  test('soporte puede designar otro correo para la cuenta', async () => {
    const user = userEvent.setup();
    await abrir(user);

    const correo = screen.getByLabelText('Correo de la cuenta del dueño');
    await user.clear(correo);
    await user.type(correo, 'encargada@x.cl');
    await user.click(screen.getByRole('button', { name: /Aprobar/ }));

    expect(api.patch.mock.calls[0][1].cuenta).toEqual({ nombre: 'Ana Pérez', email: 'encargada@x.cl' });
  });

  test('puede aprobar sin crear la cuenta', async () => {
    const user = userEvent.setup();
    await abrir(user);

    await user.click(screen.getByRole('checkbox'));
    expect(screen.queryByLabelText('Correo de la cuenta del dueño')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Aprobar/ }));

    expect(api.patch.mock.calls[0][1].cuenta).toBe(false);
  });

  test('no envía si el correo designado no es válido', async () => {
    const user = userEvent.setup();
    await abrir(user);

    const correo = screen.getByLabelText('Correo de la cuenta del dueño');
    await user.clear(correo);
    await user.type(correo, 'sin-arroba');
    await user.click(screen.getByRole('button', { name: /Aprobar/ }));

    expect(api.patch).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Revisa el nombre y el correo');
  });
});

describe('resumenRevision', () => {
  test('marca como problema un conflicto de cuenta o un correo que falló', () => {
    expect(resumenRevision({ estado: 'APROBADA', cuenta: 'conflicto', notificacion: 'enviada', invitacion: null }, 'x@x.cl').problema).toBe(true);
    expect(resumenRevision({ estado: 'RECHAZADA', cuenta: null, notificacion: 'fallida', invitacion: null }, '').texto).toMatch(/avísale por teléfono/);
    expect(resumenRevision({ estado: 'APROBADA', cuenta: 'existente', notificacion: 'enviada', invitacion: null }, 'x@x.cl').problema).toBe(false);
    expect(resumenRevision({ estado: 'APROBADA', cuenta: 'creada', notificacion: 'enviada', invitacion: 'enviada', tipoEnvio: 'contrato' }, 'x@x.cl').texto).toMatch(/Se envió el contrato: al firmarlo, recibirá el enlace de activación/);
  });
});
