import { describe, test, expect } from 'vitest';
import { seccionActual } from './presencia.js';

describe('seccionActual', () => {
  test('sin sesión, la página principal es la búsqueda', () => {
    expect(seccionActual({ user: null })).toBe('busqueda');
  });

  test('el ticket escaneado sin sesión de dueño es "ticket"', () => {
    expect(seccionActual({ user: null, ticketCodigo: 'abc' })).toBe('ticket');
    expect(seccionActual({ user: { rol: 'ADMIN' }, ticketCodigo: 'abc' })).toBe('ticket');
  });

  test('con sesión, la sección es el panel de su rol', () => {
    expect(seccionActual({ user: { rol: 'CLIENTE' } })).toBe('duenio');
    expect(seccionActual({ user: { rol: 'CLIENTE' }, ticketCodigo: 'abc' })).toBe('duenio');
    expect(seccionActual({ user: { rol: 'ADMIN' } })).toBe('admin');
    expect(seccionActual({ user: { rol: 'SOPORTE' } })).toBe('soporte');
    expect(seccionActual({ user: { rol: 'USUARIO' } })).toBe('otra');
  });

  test('legales, postular, recuperar clave e iniciar sesión cuentan como otras páginas', () => {
    for (const vista of ['legal', 'postular', 'reset', 'login']) {
      expect(seccionActual({ user: null, vista })).toBe('otra');
    }
  });
});
