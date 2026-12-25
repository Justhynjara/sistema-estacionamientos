import { useCallback, useEffect, useState } from 'react';

// Pasos del panel del dueño, de afuera hacia adentro. Cada paso abierto es una entrada del historial
// del navegador, así el «atrás» del teléfono vuelve a la pantalla anterior en vez de salir del sitio.
const NIVELES = ['tab', 'parking', 'emitir', 'cobro'];
const leer = () => window.history.state?.dueno || {};

// Devuelve [valor, abrir, cerrar]. abrir agrega un paso (y descarta los pasos más internos);
// cerrar deshace el paso con «atrás» si está en el historial, para no apilar entradas repetidas.
export function usePantalla(clave, inicial = null) {
  const [valor, setValor] = useState(() => leer()[clave] ?? inicial);

  useEffect(() => {
    const alVolver = () => setValor(leer()[clave] ?? inicial);
    window.addEventListener('popstate', alVolver);
    return () => window.removeEventListener('popstate', alVolver);
  }, [clave, inicial]);

  const abrir = useCallback(nuevo => {
    const actual = leer();
    setValor(nuevo);
    if (actual[clave] === nuevo) return;
    const dueno = {};
    for (const k of NIVELES.slice(0, NIVELES.indexOf(clave))) if (actual[k] !== undefined) dueno[k] = actual[k];
    dueno[clave] = nuevo;
    window.history.pushState({ ...(window.history.state || {}), dueno }, '', window.location.href);
  }, [clave]);

  const cerrar = useCallback(() => {
    if (leer()[clave] != null) window.history.back();
    else setValor(inicial);
  }, [clave, inicial]);

  return [valor, abrir, cerrar];
}
