import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('./QRCode.jsx', () => ({ default: ({ value, label }) => <div role="img" aria-label={label} data-valor={value} /> }));

import SeguridadCuenta from './SeguridadCuenta.jsx';
import { api } from './services/api.js';

const CODIGOS = Array.from({ length: 10 }, (_, i) => `AAAA-BBB${i}`);

describe('SeguridadCuenta — verificación en dos pasos', () => {
  beforeEach(() => vi.clearAllMocks());

  test('activar: muestra el QR y la clave, pide un código y entrega los códigos de respaldo', async () => {
    api.get.mockResolvedValue({ data: { mfaActivo: false } });
    api.post.mockImplementation(url => {
      if (url === '/auth/mfa/configurar') return Promise.resolve({ data: { secreto: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', otpauth: 'otpauth://totp/Estacionados:a?secret=X' } });
      if (url === '/auth/mfa/activar') return Promise.resolve({ data: { codigosRespaldo: CODIGOS } });
      return Promise.reject(new Error('no esperado'));
    });
    const user = userEvent.setup();
    render(<SeguridadCuenta onCerrar={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /activar verificación en dos pasos/i }));
    expect(await screen.findByRole('img', { name: /código qr para tu app de autenticación/i })).toHaveAttribute('data-valor', 'otpauth://totp/Estacionados:a?secret=X');
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Código de 6 dígitos'), '123456');
    await user.click(screen.getByRole('button', { name: /^activar$/i }));

    expect(api.post).toHaveBeenCalledWith('/auth/mfa/activar', { codigo: '123456' });
    const lista = await screen.findByRole('list', { name: /códigos de respaldo/i });
    expect(within(lista).getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getByText(/no volverás a ver estos códigos/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /ya los guardé/i }));
    expect(await screen.findByText(/verificación en dos pasos activa/i)).toBeInTheDocument();
  });

  test('un código incorrecto al activar se avisa sin perder el QR', async () => {
    api.get.mockResolvedValue({ data: { mfaActivo: false } });
    api.post.mockImplementation(url => {
      if (url === '/auth/mfa/configurar') return Promise.resolve({ data: { secreto: 'JBSWY3DPEHPK3PXP', otpauth: 'otpauth://x' } });
      return Promise.reject({ response: { data: { error: 'El código no coincide.' } } });
    });
    const user = userEvent.setup();
    render(<SeguridadCuenta onCerrar={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /activar verificación en dos pasos/i }));
    await user.type(await screen.findByLabelText('Código de 6 dígitos'), '000000');
    await user.click(screen.getByRole('button', { name: /^activar$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El código no coincide.');
    expect(screen.getByRole('img', { name: /código qr/i })).toBeInTheDocument();
  });

  test('desactivar pide contraseña y código', async () => {
    api.get.mockResolvedValue({ data: { mfaActivo: true } });
    api.post.mockResolvedValue({ data: { mensaje: 'ok' } });
    const user = userEvent.setup();
    render(<SeguridadCuenta onCerrar={vi.fn()} />);
    expect(await screen.findByText(/verificación en dos pasos activa/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^desactivar$/i }));
    await user.type(screen.getByLabelText('Tu contraseña'), 'clave12345');
    await user.type(screen.getByLabelText('Código de la app o de respaldo'), '123456');
    await user.click(screen.getByRole('button', { name: /confirmar desactivación/i }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/desactivar', { password: 'clave12345', codigo: '123456' });
    expect(await screen.findByRole('button', { name: /activar verificación en dos pasos/i })).toBeInTheDocument();
  });
});
