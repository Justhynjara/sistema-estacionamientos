import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AvisoCobro from './AvisoCobro.jsx';

describe('AvisoCobro', () => {
  test('suspendido: muestra el texto como alerta y lleva a pagar', async () => {
    const onIrAPagar = vi.fn();
    render(<AvisoCobro aviso={{ tipo: 'SUSPENDIDO', texto: 'Tus estacionamientos están suspendidos por no pago.' }} onIrAPagar={onIrAPagar} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Tus estacionamientos están suspendidos por no pago.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ir a pagar' }));
    expect(onIrAPagar).toHaveBeenCalled();
  });

  test('un aviso que no es urgente se muestra como estado, sin alerta', () => {
    render(<AvisoCobro aviso={{ tipo: 'VENCE_PRONTO', texto: 'Tu liquidación de enero 2027 vence en 3 días.' }} onIrAPagar={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('vence en 3 días');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('sin aviso no muestra nada', () => {
    const { container } = render(<AvisoCobro aviso={null} onIrAPagar={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
