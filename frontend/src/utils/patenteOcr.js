// Convierte lo que lee el OCR de una placa en una patente chilena válida, o null.
// Formatos de auto (6): BBBB·12 (nueva: 4 letras sin vocales + 2 dígitos) y AB·1234 (antigua: 2
// letras + 4 dígitos). De moto (5): BBB·12 (nueva) y AB·123 (antigua). Se prueba primero como auto,
// porque toda patente de auto contiene una "de moto" dentro (AB1234 → AB123). El OCR confunde caracteres parecidos (0/O, 8/B, 1/I…); como cada posición solo admite
// letra o dígito, se corrige según dónde está el carácter.

const A_LETRA = { 0: 'O', 1: 'I', 2: 'Z', 4: 'A', 5: 'S', 6: 'G', 7: 'T', 8: 'B' };
const A_DIGITO = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', A: '4', S: '5', G: '6', T: '7', B: '8' };
const VOCALES = new Set(['A', 'E', 'I', 'O', 'U']);
const MAX_SUSTITUCIONES = 2;
// Una placa no tiene más que unas pocas decenas de caracteres; se corta antes de procesar para que
// un resultado raro del OCR no cueste más de la cuenta.
const MAX_ENTRADA = 64;

// patron: 'L' = letra, 'D' = dígito. Devuelve { texto, sustituciones } o null.
function ajustar(ventana, patron, sinVocales) {
  let texto = '';
  let sustituciones = 0;
  let letrasOriginales = 0;
  for (let i = 0; i < patron.length; i++) {
    const c = ventana[i];
    if (patron[i] === 'L') {
      let letra = c;
      if (/[0-9]/.test(c)) { letra = A_LETRA[c]; sustituciones++; } else letrasOriginales++;
      if (!letra || (sinVocales && VOCALES.has(letra))) return null;
      texto += letra;
    } else {
      let digito = c;
      if (/[A-Z]/.test(c)) { digito = A_DIGITO[c]; sustituciones++; }
      if (!digito) return null;
      texto += digito;
    }
  }
  // Si todas las "letras" salieron de dígitos, era un número cualquiera, no una patente.
  if (sustituciones > MAX_SUSTITUCIONES || letrasOriginales === 0) return null;
  return { texto, sustituciones };
}

function buscar(limpio, largo, patronNueva, patronAntigua) {
  for (let i = 0; i + largo <= limpio.length; i++) {
    const ventana = limpio.slice(i, i + largo);
    const nueva = ajustar(ventana, patronNueva, true);
    const antigua = ajustar(ventana, patronAntigua, false);
    if (nueva && antigua) return (antigua.sustituciones < nueva.sustituciones ? antigua : nueva).texto;
    if (nueva || antigua) return (nueva || antigua).texto;
  }
  return null;
}

export function extraerPatente(texto) {
  if (typeof texto !== 'string' || !texto) return null;
  const limpio = texto.slice(0, MAX_ENTRADA).toUpperCase().replace(/CHILE/g, '').replace(/[^A-Z0-9]/g, '');
  return buscar(limpio, 6, 'LLLLDD', 'LLDDDD') || buscar(limpio, 5, 'LLLDD', 'LLDDD');
}

// Misma regla que el servidor (backend/src/validation/common.schema.js).
export const esPatenteValida = p =>
  typeof p === 'string' && /^(?:[A-Z]{2}\d{4}|[A-Z]{4}\d{2}|[A-Z]{2}\d{3}|[A-Z]{3}\d{2})$/.test(p);
export const MENSAJE_PATENTE = 'Patente inválida: autos AB1234 o BBCD12, motos AB123 o BCD12.';

// Una sola lectura puede salir mal mientras la cámara se mueve; se acepta cuando se repite.
export class Estabilizador {
  constructor(repeticiones = 2) {
    this.repeticiones = repeticiones;
    this.reiniciar();
  }

  agregar(patente) {
    if (!patente || patente !== this.ultima) {
      this.ultima = patente || null;
      this.veces = patente ? 1 : 0;
    } else {
      this.veces++;
    }
    return this.veces >= this.repeticiones ? this.ultima : null;
  }

  reiniciar() {
    this.ultima = null;
    this.veces = 0;
  }
}
