import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn() }
}));

import FirmaContrato from './FirmaContrato.jsx';
import { api } from './services/api.js';

const contrato = {
  version: '1.0',
  titulo: 'Contrato de uso de la plataforma Estacionados para operadores de estacionamientos',
  secciones: [
    { titulo: 'Tercera. Responsabilidad sobre los vehículos', parrafos: ['El Operador es el único responsable de la guarda y custodia de los vehículos.'] }
  ]
};

beforeEach(() => {
  vi.clearAllMocks();
  api.post.mockImplementation(url => url === '/contratos/publico/ver'
    ? Promise.resolve({ data: { contrato, nombre: 'Ana Dueña', email: 'ana@x.cl' } })
    : Promise.resolve({ data: { version: '1.0', copia: 'enviada', invitacion: 'enviada' } }));
});

describe('FirmaContrato', () => {
  test('desde el enlace muestra el contrato con el nombre del postulante ya escrito', async () => {
    render(<FirmaContrato token={'a'.repeat(64)} />);
    expect(await screen.findByRole('heading', { name: 'Tercera. Responsabilidad sobre los vehículos' })).toBeInTheDocument();
    expect(screen.getByLabelText('Nombre completo')).toHaveValue('Ana Dueña');
    expect(api.post).toHaveBeenCalledWith('/contratos/publico/ver', { token: 'a'.repeat(64) });
  });

  test('trae escritos el RUT y la empresa que el dueño dio al postular', async () => {
    api.post.mockResolvedValueOnce({ data: { contrato, nombre: 'Ana Dueña', prellenado: { rut: '11111111-1', razon_social: 'Parking Sur SpA', rut_empresa: '76086428-5' } } });
    render(<FirmaContrato token={'b'.repeat(64)} />);
    expect(await screen.findByLabelText('RUT')).toHaveValue('11111111-1');
    expect(screen.getByLabelText('Razón social de la empresa')).toHaveValue('Parking Sur SpA');
    expect(screen.getByLabelText('RUT de la empresa')).toHaveValue('76086428-5');
  });

  test('no deja firmar sin marcar la aceptación', async () => {
    const user = userEvent.setup();
    render(<FirmaContrato token={'a'.repeat(64)} />);
    await user.type(await screen.findByLabelText('RUT'), '11.111.111-1');
    await user.click(screen.getByRole('button', { name: /Firmar contrato/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Debes aceptar el contrato');
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  test('al firmar avisa que llegan la copia y el enlace de activación', async () => {
    const user = userEvent.setup();
    render(<FirmaContrato token={'a'.repeat(64)} />);
    await user.type(await screen.findByLabelText('RUT'), '11.111.111-1');
    await user.click(screen.getByRole('checkbox', { name: /Leí el contrato completo/ }));
    await user.click(screen.getByRole('button', { name: /Firmar contrato/ }));
    expect(await screen.findByRole('heading', { name: 'Contrato firmado' })).toBeInTheDocument();
    expect(screen.getByText(/enlace para crear tu contraseña/)).toBeInTheDocument();
    expect(api.post).toHaveBeenLastCalledWith('/contratos/publico/firmar', { token: 'a'.repeat(64), nombre: 'Ana Dueña', rut: '11.111.111-1', acepto: true });
  });

  test('muestra junto al campo el error que devuelve el servidor', async () => {
    const user = userEvent.setup();
    api.post.mockImplementation(url => url === '/contratos/publico/ver'
      ? Promise.resolve({ data: { contrato, nombre: 'Ana Dueña', email: 'ana@x.cl' } })
      : Promise.reject({ response: { data: { detalles: [{ campo: 'rut', mensaje: 'RUT inválido: revisa el número y el dígito verificador' }] } } }));
    render(<FirmaContrato token={'a'.repeat(64)} />);
    await user.type(await screen.findByLabelText('RUT'), '12.345.678-K');
    await user.click(screen.getByRole('checkbox', { name: /Leí el contrato completo/ }));
    await user.click(screen.getByRole('button', { name: /Firmar contrato/ }));
    expect(await screen.findByText(/RUT inválido/)).toBeInTheDocument();
    expect(screen.getByLabelText('RUT')).toHaveAttribute('aria-invalid', 'true');
  });

  test('con sesión iniciada firma y vuelve al panel', async () => {
    const user = userEvent.setup();
    const onListo = vi.fn();
    api.get.mockResolvedValue({ data: { pendiente: true, contrato, nombre: 'Dueño Antiguo' } });
    render(<FirmaContrato onListo={onListo} onSalir={() => {}} />);
    await user.type(await screen.findByLabelText('RUT'), '11.111.111-1');
    await user.click(screen.getByRole('checkbox', { name: /Leí el contrato completo/ }));
    await user.click(screen.getByRole('button', { name: /Firmar contrato/ }));
    expect(api.post).toHaveBeenCalledWith('/contratos/mio/firmar', { nombre: 'Dueño Antiguo', rut: '11.111.111-1', acepto: true });
    await vi.waitFor(() => expect(onListo).toHaveBeenCalled());
  });

  test('un enlace vencido muestra el motivo', async () => {
    api.post.mockRejectedValue({ response: { data: { error: 'El enlace del contrato no es válido o ya venció. Pide uno nuevo a soporte.' } } });
    render(<FirmaContrato token={'b'.repeat(64)} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('ya venció');
  });
});
