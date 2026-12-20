import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({ api: { get: vi.fn(), post: vi.fn() }, guardarSesionNativa: vi.fn() }));
vi.mock('./QRCode.jsx', () => ({ default: () => null }));

import SeguridadCuenta from './SeguridadCuenta.jsx';
import { api, guardarSesionNativa } from './services/api.js';

async function llenar(user, { actual = 'claveVieja1', nueva = 'claveNueva22', confirmar = nueva } = {}) {
  await user.type(await screen.findByLabelText('Contraseña actual'), actual);
  await user.type(screen.getByLabelText('Nueva contraseña'), nueva);
  await user.type(screen.getByLabelText('Confirmar nueva contraseña'), confirmar);
}

describe('SeguridadCuenta — cambiar contraseña', () => {
  beforeEach(() => vi.clearAllMocks());

  test('sin verificación en dos pasos: pide la actual y la nueva, y avisa al terminar', async () => {
    api.get.mockResolvedValue({ data: { mfaActivo: false } });
    api.post.mockResolvedValue({ data: { mensaje: 'ok', token: 'tok-nuevo' } });
    const user = userEvent.setup();
    render(<SeguridadCuenta />);

    await llenar(user);
    expect(screen.queryByLabelText('Código de verificación')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /guardar contraseña/i }));

    expect(api.post).toHaveBeenCalledWith('/auth/change-password', { passwordActual: 'claveVieja1', passwordNueva: 'claveNueva22' });
    expect(guardarSesionNativa).toHaveBeenCalledWith('tok-nuevo');
    expect(await screen.findByText(/contraseña actualizada/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Contraseña actual')).toHaveValue('');
  });

  test('con verificación en dos pasos activa: exige además el código de la app', async () => {
    api.get.mockResolvedValue({ data: { mfaActivo: true } });
    api.post.mockResolvedValue({ data: { token: 't' } });
    const user = userEvent.setup();
    render(<SeguridadCuenta />);

    await llenar(user);
    const codigo = screen.getByLabelText('Código de verificación');
    expect(codigo).toBeRequired();
    await user.type(codigo, ' 123456 ');
    await user.click(screen.getByRole('button', { name: /guardar contraseña/i }));

    expect(api.post).toHaveBeenCalledWith('/auth/change-password', { passwordActual: 'claveVieja1', passwordNueva: 'claveNueva22', codigo: '123456' });
  });

  test('si las nuevas no coinciden no envía nada', async () => {
    api.get.mockResolvedValue({ data: { mfaActivo: false } });
    const user = userEvent.setup();
    render(<SeguridadCuenta />);

    await llenar(user, { confirmar: 'otraDistinta9' });
    await user.click(screen.getByRole('button', { name: /guardar contraseña/i }));

    expect(await screen.findByText(/no coinciden/i)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('muestra el error del servidor (clave actual o código incorrecto)', async () => {
    api.get.mockResolvedValue({ data: { mfaActivo: true } });
    api.post.mockRejectedValue({ response: { data: { error: 'El código no es correcto' } } });
    const user = userEvent.setup();
    render(<SeguridadCuenta />);

    await llenar(user);
    await user.type(screen.getByLabelText('Código de verificación'), '000000');
    await user.click(screen.getByRole('button', { name: /guardar contraseña/i }));

    expect(await screen.findByText('El código no es correcto')).toBeInTheDocument();
  });
});
