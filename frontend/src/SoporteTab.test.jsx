import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./services/api.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

import SoporteTab from './SoporteTab.jsx';
import { api } from './services/api.js';

const ID = '11111111-2222-3333-4444-555555555555';
const LISTA = [{ id: ID, categoria: 'CONSULTA', asunto: 'Duda con la liquidación', jiraKey: 'SOP-14', estado: 'EN_CURSO', createdAt: '2026-12-20T15:00:00Z' }];
const DETALLE = {
  id: ID, categoria: 'CONSULTA', asunto: 'Duda con la liquidación', detalle: 'No entiendo la comisión.', jiraKey: 'SOP-14',
  estado: 'EN_CURSO', createdAt: '2026-12-20T15:00:00Z',
  mensajes: [{ autor: 'SOPORTE', texto: 'Hola, la comisión es el 20 %.', createdAt: '2026-12-20T16:00:00Z' }]
};

function apiCon({ lista = LISTA, detalle = DETALLE } = {}) {
  api.get.mockImplementation(url => {
    if (url === '/reportes/mios') return Promise.resolve({ data: lista });
    if (url === `/reportes/${ID}`) return Promise.resolve({ data: detalle });
    if (url === '/parking/mine') return Promise.resolve({ data: [{ id: 'p1', nombre: 'Manuel montt' }] });
    return Promise.reject(new Error(`no esperado ${url}`));
  });
}

describe('pestaña Soporte del dueño', () => {
  beforeEach(() => vi.clearAllMocks());

  test('lista mis solicitudes con número, asunto y estado', async () => {
    apiCon();
    render(<SoporteTab />);
    const item = await screen.findByRole('button', { name: /SOP-14.*duda con la liquidación/i });
    expect(within(item).getByText('En curso')).toBeInTheDocument();
  });

  test('sin solicitudes, invita a crear la primera', async () => {
    apiCon({ lista: [] });
    render(<SoporteTab />);
    expect(await screen.findByText(/aún no tienes solicitudes/i)).toBeInTheDocument();
  });

  test('abrir una solicitud muestra la conversación: el mensaje original y la respuesta de soporte', async () => {
    apiCon();
    const user = userEvent.setup();
    render(<SoporteTab />);
    await user.click(await screen.findByRole('button', { name: /SOP-14/i }));
    const conv = await screen.findByRole('log', { name: /conversación/i });
    expect(within(conv).getByText('No entiendo la comisión.')).toBeInTheDocument();
    expect(within(conv).getByText('Hola, la comisión es el 20 %.')).toBeInTheDocument();
    expect(within(conv).getAllByText(/^tú$/i).length).toBeGreaterThan(0);
    expect(within(conv).getByText(/^soporte$/i)).toBeInTheDocument();
  });

  test('responder envía el mensaje y lo agrega a la conversación', async () => {
    apiCon();
    api.post.mockResolvedValue({ data: { id: 'm1', autor: 'USUARIO', texto: 'Gracias, ¿desde cuándo?', createdAt: '2026-12-20T17:00:00Z' } });
    const user = userEvent.setup();
    render(<SoporteTab />);
    await user.click(await screen.findByRole('button', { name: /SOP-14/i }));
    await user.type(await screen.findByLabelText(/tu respuesta/i), '  Gracias, ¿desde cuándo?  ');
    await user.click(screen.getByRole('button', { name: /enviar respuesta/i }));
    expect(api.post).toHaveBeenCalledWith(`/reportes/${ID}/mensajes`, { texto: 'Gracias, ¿desde cuándo?' });
    const conv = screen.getByRole('log', { name: /conversación/i });
    expect(await within(conv).findByText('Gracias, ¿desde cuándo?')).toBeInTheDocument();
    expect(screen.getByLabelText(/tu respuesta/i)).toHaveValue('');
  });

  test('si falla el envío, avisa y conserva lo escrito', async () => {
    apiCon();
    api.post.mockRejectedValue({ response: { data: { error: 'Enviaste muchos mensajes en la última hora.' } } });
    const user = userEvent.setup();
    render(<SoporteTab />);
    await user.click(await screen.findByRole('button', { name: /SOP-14/i }));
    await user.type(await screen.findByLabelText(/tu respuesta/i), 'Hola');
    await user.click(screen.getByRole('button', { name: /enviar respuesta/i }));
    expect(await screen.findByText(/muchos mensajes/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/tu respuesta/i)).toHaveValue('Hola');
  });

  test('«Nueva solicitud» abre el formulario con el tipo «Consulta o solicitud»', async () => {
    apiCon();
    const user = userEvent.setup();
    render(<SoporteTab />);
    await user.click(await screen.findByRole('button', { name: /nueva solicitud/i }));
    const tipo = await screen.findByLabelText(/categoría/i);
    expect(within(tipo).getByRole('option', { name: 'Consulta o solicitud' })).toBeInTheDocument();
    expect(screen.getByLabelText(/estacionamiento \(opcional\)/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /volver/i }));
    expect(await screen.findByRole('button', { name: /SOP-14/i })).toBeInTheDocument();
  });
});
