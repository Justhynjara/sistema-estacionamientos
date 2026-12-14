// RUT chileno: cuerpo de 7 u 8 dígitos y dígito verificador (0-9 o K) calculado con módulo 11.
// Acepta puntos, guion y espacios al escribirlo; se guarda normalizado como "12345678-5".
export function normalizarRut(valor) {
  const limpio = String(valor ?? '').replace(/[.\s-]/g, '').toUpperCase();
  if (!/^\d{7,8}[\dK]$/.test(limpio)) return null;
  return `${limpio.slice(0, -1)}-${limpio.slice(-1)}`;
}

export function digitoVerificador(cuerpo) {
  let suma = 0, factor = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const resto = 11 - (suma % 11);
  return resto === 11 ? '0' : resto === 10 ? 'K' : String(resto);
}

export function rutValido(valor) {
  const rut = normalizarRut(valor);
  if (!rut) return false;
  const [cuerpo, dv] = rut.split('-');
  return digitoVerificador(cuerpo) === dv;
}
