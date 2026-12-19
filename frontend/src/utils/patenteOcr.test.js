import { describe, it, expect } from 'vitest';
import { extraerPatente, Estabilizador, esPatenteValida } from './patenteOcr.js';

describe('extraerPatente', () => {
  it('acepta los dos formatos chilenos', () => {
    expect(extraerPatente('BBCD12')).toBe('BBCD12');
    expect(extraerPatente('AB1234')).toBe('AB1234');
  });

  it('lee patentes de moto (5 caracteres) y prefiere la de auto si caben las dos', () => {
    expect(extraerPatente('BCD·12')).toBe('BCD12');
    expect(extraerPatente('AB 123')).toBe('AB123');
    expect(extraerPatente('AB1234')).toBe('AB1234');
    expect(extraerPatente('BBCD12')).toBe('BBCD12');
  });

  it('quita separadores y la palabra CHILE', () => {
    expect(extraerPatente('BB·CD·12')).toBe('BBCD12');
    expect(extraerPatente('bb-cd 12\nCHILE')).toBe('BBCD12');
    expect(extraerPatente('CHILE BB.CD-12')).toBe('BBCD12');
  });

  it('corrige confusiones según la posición', () => {
    expect(extraerPatente('BBCDI2')).toBe('BBCD12');
    expect(extraerPatente('8BCD12')).toBe('BBCD12');
    expect(extraerPatente('A8 1234')).toBe('AB1234');
    expect(extraerPatente('ABI2O4')).toBe('AB1204');
  });

  it('rechaza lo que no es una patente', () => {
    for (const t of ['', 'CL', 'CHILE', 'ABC', '123456', 'ABCDEFGH', null, undefined]) {
      expect(extraerPatente(t)).toBeNull();
    }
  });

  it('no acepta textos enormes (corta antes de procesar)', () => {
    expect(extraerPatente('X'.repeat(10000))).toBeNull();
  });
});

describe('esPatenteValida', () => {
  it('acepta autos de 6 y motos de 5, y nada más', () => {
    for (const p of ['AB1234', 'BBCD12', 'AB123', 'BCD12']) expect(esPatenteValida(p)).toBe(true);
    for (const p of ['ABC123', 'A1234', 'AB12345', '123456', 'ABCDEF', '']) expect(esPatenteValida(p)).toBe(false);
  });
});

describe('Estabilizador', () => {
  it('confirma tras dos lecturas iguales seguidas', () => {
    const e = new Estabilizador();
    expect(e.agregar('BBCD12')).toBeNull();
    expect(e.agregar('BBCD12')).toBe('BBCD12');
  });

  it('una lectura distinta o vacía reinicia la cuenta', () => {
    const e = new Estabilizador();
    e.agregar('BBCD12');
    expect(e.agregar('BBCD13')).toBeNull();
    expect(e.agregar(null)).toBeNull();
    expect(e.agregar('BBCD13')).toBeNull();
    expect(e.agregar('BBCD13')).toBe('BBCD13');
  });

  it('reiniciar borra lo acumulado', () => {
    const e = new Estabilizador();
    e.agregar('BBCD12');
    e.reiniciar();
    expect(e.agregar('BBCD12')).toBeNull();
  });
});
