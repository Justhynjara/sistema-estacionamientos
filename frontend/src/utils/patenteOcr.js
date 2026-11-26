// Convierte lo que lee el OCR de una placa en una patente chilena válida, o null.
// Formatos: BBBB·12 (patente nueva: 4 letras sin vocales + 2 dígitos) y AB·1234 (antigua: 2 letras +
// 4 dígitos). El OCR confunde caracteres parecidos (0/O, 8/B, 1/I…); como cada posición solo admite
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

export function extraerPatente(texto) {
  if (typeof texto !== 'string' || !texto) return null;
  const limpio = texto.slice(0, MAX_ENTRADA).toUpperCase().replace(/CHILE/g, '').replace(/[^A-Z0-9]/g, '');
  for (let i = 0; i + 6 <= limpio.length; i++) {
    const ventana = limpio.slice(i, i + 6);
    const nueva = ajustar(ventana, 'LLLLDD', true);
    const antigua = ajustar(ventana, 'LLDDDD', false);
    if (nueva && antigua) return (antigua.sustituciones < nueva.sustituciones ? antigua : nueva).texto;
    if (nueva || antigua) return (nueva || antigua).texto;
  }
  return null;
}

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
