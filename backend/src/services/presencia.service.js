// Conectados en vivo. Cada pestaña abierta de la web mantiene un socket y le dice al servidor en qué
// sección está; aquí solo se cuentan conexiones por sección. No se guarda IP, cookie ni identidad,
// y nada se escribe en la base: al reiniciar el servidor el conteo parte de cero (las pestañas
// abiertas se reconectan solas). Cuenta conexiones, no personas: dos pestañas son dos.

export const SECCIONES = ['busqueda', 'ticket', 'duenio', 'admin', 'soporte', 'otra'];
const SECCION_VALIDA = new Set(SECCIONES);
const MAX_MUESTRAS = 180; // 30 min con una muestra cada 10 s

const normalizar = v => (typeof v === 'string' && SECCION_VALIDA.has(v) ? v : 'otra');

export function crearPresencia({ ahora = () => Date.now() } = {}) {
  const conexiones = new Map(); // id del socket -> sección
  const historial = [];
  let maximo = { valor: 0, en: null };
  const iso = () => new Date(ahora()).toISOString();

  function actualizarMaximo() {
    if (conexiones.size > maximo.valor) maximo = { valor: conexiones.size, en: iso() };
  }

  return {
    conectar(id) {
      conexiones.set(id, 'otra');
      actualizarMaximo();
    },
    // Solo cambia la sección de una conexión existente: un mensaje suelto no crea conexiones.
    seccion(id, valor) {
      if (conexiones.has(id)) conexiones.set(id, normalizar(valor));
    },
    desconectar(id) {
      conexiones.delete(id);
    },
    muestrear() {
      historial.push({ en: iso(), valor: conexiones.size });
      if (historial.length > MAX_MUESTRAS) historial.splice(0, historial.length - MAX_MUESTRAS);
    },
    reiniciarMaximo() {
      maximo = { valor: conexiones.size, en: iso() };
    },
    resumen() {
      const porSeccion = Object.fromEntries(SECCIONES.map(s => [s, 0]));
      for (const s of conexiones.values()) porSeccion[s]++;
      return { total: conexiones.size, porSeccion, maximo: { ...maximo }, historial: historial.map(m => ({ ...m })) };
    }
  };
}

// Instancia única del servidor (Render corre una sola instancia de la API).
export const presencia = crearPresencia();
