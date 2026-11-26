import { describe, it, expect } from 'vitest';
import { extraerPatente, Estabilizador } from './patenteOcr.js';

describe('extraerPatente', () => {
  it('acepta los dos formatos chilenos', () => {
    expect(extraerPatente('BBCD12')).toBe('BBCD12');
    expect(extraerPatente('AB1234')).toBe('AB1234');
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
