import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }
}));

import AdminPanel from './AdminPanel.jsx';
import { api } from './services/api.js';

const users = [
  { id: '1', nombre: 'Alfredo', email: 'alfredo@x.cl', rol: 'USUARIO', activo: false },
  { id: '2', nombre: 'Manuel', email: 'manuel@x.cl', rol: 'CLIENTE', activo: true },
  { id: '3', nombre: 'QA Control', email: 'qa@x.cl', rol: 'ADMIN', activo: true },
  { id: 'me', nombre: 'justhyn', email: 'just@x.cl', rol: 'ADMIN', activo: true }
];
const parking = [
  { id: 'p1', nombre: 'Estacionamiento Centro', direccion: 'Centro 1', cupo_maximo: 5, cupos_disponibles: 5, precio_minuto: 10, tarifa_minima: 100, cliente_id: '2', horario: null, tarifas_horario: null, total_tickets: 0, tickets_activos: 0, estado: true },
  { id: 'p2', nombre: 'Estacionamiento Con Historial', direccion: 'Sur 2', cupo_maximo: 8, cupos_disponibles: 8, precio_minuto: 15, tarifa_minima: 200, cliente_id: '2', horario: null, tarifas_horario: null, total_tickets: 3, tickets_activos: 1, estado: false }
];

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation(url => {
    if (url === '/admin/users') return Promise.resolve({ data: users });
    if (url === '/admin/parking') return Promise.resolve({ data: parking });
    if (url === '/admin/params') return Promise.resolve({ data: [] });
    return Promise.resolve({ data: [] });
  });
  api.delete.mockResolvedValue({ data: { ok: true } });
  api.patch.mockResolvedValue({ data: {} });
});
afterEach(() => vi.restoreAllMocks());

describe('AdminPanel — filtro de usuarios', () => {
  test('busca por nombre/email y filtra por rol y estado, con contador', async () => {
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);

    // Parte mostrando los 4 usuarios.
    expect(await screen.findByText('Alfredo')).toBeInTheDocument();
    expect(screen.getByText(/Mostrando/)).toHaveTextContent('Mostrando 4 de 4');

    // Buscar "manuel" deja solo esa fila.
    await user.type(screen.getByLabelText('Buscar usuarios'), 'manuel');
    expect(screen.getByText(/Mostrando/)).toHaveTextContent('Mostrando 1 de 4');
    expect(screen.getByText('Manuel')).toBeInTheDocument();
    expect(screen.queryByText('Alfredo')).not.toBeInTheDocument();

    // Limpiar y filtrar por estado Inactivo deja solo a Alfredo.
    await user.clear(screen.getByLabelText('Buscar usuarios'));
    await user.selectOptions(screen.getByLabelText('Filtrar por estado'), 'INACTIVO');
    expect(screen.getByText(/Mostrando/)).toHaveTextContent('Mostrando 1 de 4');
    expect(screen.getByText('Alfredo')).toBeInTheDocument();
    expect(screen.queryByText('Manuel')).not.toBeInTheDocument();

    // Filtrar por rol CLIENTE (con estado de nuevo en Todos) deja solo a Manuel.
    await user.selectOptions(screen.getByLabelText('Filtrar por estado'), 'TODOS');
    await user.selectOptions(screen.getByLabelText('Filtrar por rol'), 'CLIENTE');
    expect(screen.getByText(/Mostrando/)).toHaveTextContent('Mostrando 1 de 4');
    expect(screen.getByText('Manuel')).toBeInTheDocument();
    expect(screen.queryByText('QA Control')).not.toBeInTheDocument();
  });

  test('un filtro sin coincidencias muestra el mensaje vacío', async () => {
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);
    await screen.findByText('Alfredo');
    await user.type(screen.getByLabelText('Buscar usuarios'), 'zzzzz');
    expect(screen.getByText(/Ningún usuario coincide/)).toBeInTheDocument();
    expect(screen.getByText(/Mostrando/)).toHaveTextContent('Mostrando 0 de 4');
  });
});

describe('AdminPanel — eliminar estacionamiento', () => {
  test('elimina uno sin movimientos tras confirmar; el que tiene tickets queda deshabilitado', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);

    await user.click(await screen.findByRole('tab', { name: /estacionamientos/i }));
    expect(await screen.findByText('Estacionamiento Centro')).toBeInTheDocument();

    // El que tiene historial no se puede eliminar: botón deshabilitado.
    const eliminarHistorial = screen.getByRole('button', { name: /eliminar estacionamiento con historial/i });
    expect(eliminarHistorial).toBeDisabled();

    // El que no tiene movimientos sí: click → confirm → DELETE al endpoint correcto.
    await user.click(screen.getByRole('button', { name: /eliminar estacionamiento centro/i }));
    expect(window.confirm).toHaveBeenCalled();
    expect(api.delete).toHaveBeenCalledWith('/admin/parking/p1');
  });

  test('si se cancela la confirmación no se llama al backend', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);

    await user.click(await screen.findByRole('tab', { name: /estacionamientos/i }));
    await screen.findByText('Estacionamiento Centro');
    await user.click(screen.getByRole('button', { name: /eliminar estacionamiento centro/i }));
    expect(api.delete).not.toHaveBeenCalled();
  });
});

describe('AdminPanel — desactivar estacionamiento', () => {
  test('desactiva uno activo tras confirmar', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);
    await user.click(await screen.findByRole('tab', { name: /estacionamientos/i }));
    await user.click(await screen.findByRole('button', { name: 'Desactivar Estacionamiento Centro' }));
    expect(window.confirm).toHaveBeenCalled();
    expect(api.patch).toHaveBeenCalledWith('/admin/parking/p1/estado', { estado: false });
  });

  test('uno desactivado muestra la etiqueta y se activa sin pedir confirmación', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);
    await user.click(await screen.findByRole('tab', { name: /estacionamientos/i }));
    expect(await screen.findByText('Desactivado')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Activar Estacionamiento Con Historial' }));
    expect(window.confirm).not.toHaveBeenCalled();
    expect(api.patch).toHaveBeenCalledWith('/admin/parking/p2/estado', { estado: true });
  });

  test('si se cancela la confirmación no se desactiva', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);
    await user.click(await screen.findByRole('tab', { name: /estacionamientos/i }));
    await user.click(await screen.findByRole('button', { name: 'Desactivar Estacionamiento Centro' }));
    expect(api.patch).not.toHaveBeenCalled();
  });
});

describe('AdminPanel — alta por invitación', () => {
  test('el formulario no pide contraseña y avisa que se envió la invitación', async () => {
    api.post.mockResolvedValue({ data: { id: 'n1', email: 'nueva@x.cl', invitacion: 'enviada' } });
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);
    await screen.findByText('Alfredo');

    expect(screen.queryByLabelText('Contraseña')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Nombre'), 'Nueva Persona');
    await user.type(screen.getByLabelText('Email'), 'nueva@x.cl');
    await user.click(screen.getByRole('button', { name: /crear usuario/i }));

    expect(api.post).toHaveBeenCalledWith('/admin/users', { nombre: 'Nueva Persona', email: 'nueva@x.cl', rol: 'USUARIO' });
    expect(await screen.findByRole('status')).toHaveTextContent(/enviamos un enlace de activación a nueva@x.cl/i);
  });

  test('si el correo falla, lo dice para que el admin reenvíe la invitación', async () => {
    api.post.mockResolvedValue({ data: { id: 'n1', email: 'nueva@x.cl', invitacion: 'fallida' } });
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);
    await screen.findByText('Alfredo');
    await user.type(screen.getByLabelText('Nombre'), 'Nueva Persona');
    await user.type(screen.getByLabelText('Email'), 'nueva@x.cl');
    await user.click(screen.getByRole('button', { name: /crear usuario/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudo enviar el correo/i);
  });

  test('una cuenta pendiente se marca y permite reenviar la invitación', async () => {
    api.get.mockImplementation(url => {
      if (url === '/admin/users') return Promise.resolve({ data: [...users, { id: 'p', nombre: 'Pendiente', email: 'pend@x.cl', rol: 'CLIENTE', activo: true, pendiente_activacion: true }] });
      return Promise.resolve({ data: [] });
    });
    api.post.mockResolvedValue({ data: { invitacion: 'enviada' } });
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);
    const fila = (await screen.findByText('Pendiente')).closest('tr');
    expect(within(fila).getByText('Sin activar')).toBeInTheDocument();
    await user.click(within(fila).getByRole('button', { name: /reenviar invitación/i }));
    expect(api.post).toHaveBeenCalledWith('/admin/users/p/invitacion');
    expect(await within(fila).findByText(/invitación reenviada/i)).toBeInTheDocument();
    // Las cuentas ya activas no muestran el botón.
    const activa = screen.getByText('Manuel').closest('tr');
    expect(within(activa).queryByRole('button', { name: /reenviar invitación/i })).not.toBeInTheDocument();
  });
});

describe('AdminPanel — verificación en dos pasos', () => {
  test('muestra quién la tiene y permite restablecerla tras confirmar', async () => {
    api.get.mockImplementation(url => {
      if (url === '/admin/users') return Promise.resolve({ data: [...users, { id: 'm', nombre: 'Con MFA', email: 'mfa@x.cl', rol: 'CLIENTE', activo: true, mfa_activo: true }] });
      return Promise.resolve({ data: [] });
    });
    api.post.mockResolvedValue({ data: { mensaje: 'ok' } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'me' }} />);
    const fila = (await screen.findByText('Con MFA')).closest('tr');
    expect(within(fila).getByText('2 pasos')).toBeInTheDocument();
    await user.click(within(fila).getByRole('button', { name: /restablecer 2 pasos/i }));
    expect(api.post).toHaveBeenCalledWith('/admin/users/m/mfa/restablecer');
  });

  test('tiene la pestaña Liquidaciones', async () => {
    const user = userEvent.setup();
    render(<AdminPanel user={{ id: 'yo', rol: 'ADMIN' }} />);
    await user.click(screen.getByRole('tab', { name: /liquidaciones/i }));
    expect(await screen.findByRole('heading', { name: /liquidaciones mensuales/i })).toBeInTheDocument();
  });
});
