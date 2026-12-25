// Datos y utilidades de la demo de la tesis (ambiente demo separado; ver
// docs/superpowers/specs/2026-12-01-demo-en-vivo-design.md). Nada de esto corre en producción.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { base32Decode, codigoTotp } from '../../src/utils/totp.js';

// Dominio reservado para ejemplos (RFC 2606): ningún correo de demo llega a una persona real.
export const DOMINIO_DEMO = 'demo.example.com';

// Estacionamientos ficticios en el centro de Curicó (alrededor de la Plaza de Armas).
export const ESTACIONAMIENTOS_CURICO = [
  { nombre: 'Estacionamiento Plaza de Armas', direccion: 'Merced 350, Curicó', latitud: -34.98262, longitud: -71.23912, cupo_maximo: 40, precio_minuto: 25, tarifa_minima: 500 },
  { nombre: 'Parking Yungay', direccion: 'Yungay 620, Curicó', latitud: -34.98471, longitud: -71.23655, cupo_maximo: 30, precio_minuto: 22, tarifa_minima: 400 },
  { nombre: 'Estacionamiento Calle Estado', direccion: 'Estado 480, Curicó', latitud: -34.98105, longitud: -71.24210, cupo_maximo: 25, precio_minuto: 20, tarifa_minima: 400 },
  { nombre: 'Parking Prat', direccion: 'Arturo Prat 715, Curicó', latitud: -34.98640, longitud: -71.24120, cupo_maximo: 35, precio_minuto: 24, tarifa_minima: 500 },
  { nombre: 'Estacionamiento Peña', direccion: 'Peña 290, Curicó', latitud: -34.97990, longitud: -71.23720, cupo_maximo: 20, precio_minuto: 18, tarifa_minima: 300 },
  { nombre: 'Parking Carmen Centro', direccion: 'Carmen 560, Curicó', latitud: -34.98355, longitud: -71.24460, cupo_maximo: 45, precio_minuto: 26, tarifa_minima: 600 },
  { nombre: 'Estacionamiento Membrillar', direccion: 'Membrillar 410, Curicó', latitud: -34.97830, longitud: -71.24040, cupo_maximo: 18, precio_minuto: 18, tarifa_minima: 300 },
  { nombre: 'Parking Camilo Henríquez', direccion: 'Camilo Henríquez 230, Curicó', latitud: -34.98780, longitud: -71.23480, cupo_maximo: 28, precio_minuto: 21, tarifa_minima: 400 },
  { nombre: 'Estacionamiento Chacabuco', direccion: 'Chacabuco 845, Curicó', latitud: -34.98920, longitud: -71.23990, cupo_maximo: 32, precio_minuto: 20, tarifa_minima: 400 },
  { nombre: 'Parking Argomedo', direccion: 'Argomedo 380, Curicó', latitud: -34.97700, longitud: -71.23400, cupo_maximo: 22, precio_minuto: 19, tarifa_minima: 350 },
  { nombre: 'Estacionamiento Manso de Velasco', direccion: 'Manso de Velasco 1020, Curicó', latitud: -34.99040, longitud: -71.24600, cupo_maximo: 50, precio_minuto: 23, tarifa_minima: 500 },
  { nombre: 'Parking Terminal Curicó', direccion: 'Avenida Camilo Henríquez 40, Curicó', latitud: -34.98520, longitud: -71.22980, cupo_maximo: 60, precio_minuto: 17, tarifa_minima: 300 }
];

const CONSONANTES = 'BCDFGHJKLPRSTVWXYZ';
const LETRAS = 'ABCDEFGHJKLMNPRSTUVWXYZ';
const elegir = (s, rng) => s[Math.floor(rng() * s.length)];
const digitos = (n, rng) => Array.from({ length: n }, () => Math.floor(rng() * 10)).join('');

// Patente chilena al azar: 70 % formato nuevo (BBBB12, sin vocales), 30 % antiguo (AB1234).
export function generarPatente(rng = Math.random) {
  if (rng() < 0.7) return Array.from({ length: 4 }, () => elegir(CONSONANTES, rng)).join('') + digitos(2, rng);
  return elegir(LETRAS, rng) + elegir(LETRAS, rng) + digitos(4, rng);
}

// Seguro contra producción: solo se considera "de demo" una base sin usuarios fuera del dominio de
// demo. Producción (y la base local de desarrollo) tienen usuarios reales, así que nunca califican.
export async function baseEsDemo(pool) {
  const r = await pool.query('SELECT count(*)::int AS n FROM usuarios WHERE email NOT LIKE $1', [`%@${DOMINIO_DEMO}`]);
  return r.rows[0].n === 0;
}

const clave = () => crypto.randomBytes(12).toString('base64url'); // 16 caracteres

// Contraseña de una cuenta de demo derivada de un secreto (DEMO_SEMILLA) con HMAC-SHA256: poblar.mjs y
// el workflow de GitHub que corre simular.mjs calculan la misma clave sin guardar contraseñas en
// ningún lado. Conocer una clave no revela la semilla ni las demás.
export function claveDerivada(semilla, email) {
  if (typeof semilla !== 'string' || semilla.length < 16) throw new Error('DEMO_SEMILLA debe tener al menos 16 caracteres');
  return crypto.createHmac('sha256', semilla).update(`estacionados-demo:${email}`).digest('base64url').slice(0, 20);
}

export const CUENTAS_DEMO = [
  { rol: 'ADMIN', nombre: 'Administración Demo', email: `admin@${DOMINIO_DEMO}` },
  { rol: 'SOPORTE', nombre: 'Soporte Demo', email: `soporte@${DOMINIO_DEMO}` },
  ...Array.from({ length: 8 }, (_, i) => ({ rol: 'CLIENTE', nombre: `Dueño Demo ${i + 1}`, email: `dueno${i + 1}@${DOMINIO_DEMO}` }))
];

// Credenciales de los dueños reconstruidas desde la semilla (lo que usa el workflow de GitHub).
export function credencialesDuenos(semilla) {
  return CUENTAS_DEMO.filter(c => c.rol === 'CLIENTE').map(c => ({ rol: c.rol, email: c.email, password: claveDerivada(semilla, c.email) }));
}

async function borrarDemo(client) {
  const duenos = `SELECT id FROM usuarios WHERE email LIKE '%@${DOMINIO_DEMO}'`;
  const recintos = `SELECT id FROM estacionamientos WHERE cliente_id IN (${duenos})`;
  await client.query(`DELETE FROM payments WHERE estacionamiento_id IN (${recintos})`);
  await client.query(`DELETE FROM tickets WHERE estacionamiento_id IN (${recintos})`);
  await client.query(`DELETE FROM estacionamientos WHERE id IN (${recintos})`);
  await client.query(`DELETE FROM audit_log WHERE usuario_id IN (${duenos})`);
  await client.query(`DELETE FROM usuarios WHERE id IN (${duenos})`);
}

// Crea admin, soporte, 8 dueños, los estacionamientos de Curicó y 14 días de cobros pasados.
// Devuelve las credenciales generadas (el CLI las guarda en un archivo local, nunca en el repo).
export async function poblarDemo(pool, { borrar = false, rng = Math.random, ahora = Date.now(), semilla = null } = {}) {
  if (!(await baseEsDemo(pool))) {
    throw new Error('Esta no es una base de demo: tiene usuarios reales. No se escribió nada.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existentes = await client.query('SELECT count(*)::int AS n FROM usuarios');
    if (existentes.rows[0].n > 0 && !borrar) throw new Error('La demo ya está poblada. Usa --borrar para recrearla.');
    if (borrar) await borrarDemo(client);

    const credenciales = [];
    const duenos = [];
    for (const c of CUENTAS_DEMO) {
      // Con semilla, las claves se pueden reconstruir (workflow de GitHub); sin ella, son al azar.
      const password = semilla ? claveDerivada(semilla, c.email) : clave();
      const r = await client.query(
        'INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES($1,$2,$3,$4) RETURNING id',
        [c.nombre, c.email, await bcrypt.hash(password, 10), c.rol]
      );
      credenciales.push({ rol: c.rol, email: c.email, password });
      if (c.rol === 'CLIENTE') duenos.push(r.rows[0].id);
    }

    let tickets = 0;
    for (const [i, e] of ESTACIONAMIENTOS_CURICO.entries()) {
      const r = await client.query(
        `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,cupo_maximo,cupos_disponibles,precio_minuto,tarifa_minima)
         VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8) RETURNING id`,
        [duenos[i % duenos.length], e.nombre, e.direccion, e.latitud, e.longitud, e.cupo_maximo, e.precio_minuto, e.tarifa_minima]
      );
      const filas = { qr: [], patente: [], entrada: [], salida: [], monto: [], metodo: [] };
      for (let dia = 14; dia >= 1; dia--) {
        const cantidad = 6 + Math.floor(rng() * Math.max(4, e.cupo_maximo * 0.6));
        for (let k = 0; k < cantidad; k++) {
          const entrada = new Date(ahora - dia * 86400000);
          entrada.setHours(8 + Math.floor(rng() * 11), Math.floor(rng() * 60), 0, 0);
          const minutos = 15 + Math.floor(rng() * 225);
          filas.qr.push(crypto.randomBytes(18).toString('hex'));
          filas.patente.push(generarPatente(rng));
          filas.entrada.push(entrada.toISOString());
          filas.salida.push(new Date(entrada.getTime() + minutos * 60000).toISOString());
          filas.monto.push(Math.max(e.tarifa_minima, Math.ceil(minutos * e.precio_minuto)));
          filas.metodo.push(['EFECTIVO', 'DEBITO', 'CREDITO'][Math.floor(rng() * 3)]);
        }
      }
      await client.query(
        `INSERT INTO tickets(estacionamiento_id,codigo_qr,patente,fecha_entrada,fecha_salida,estado,monto,metodo_pago)
         SELECT $1, q, p, en::timestamptz, sa::timestamptz, 'CERRADO', m, mp
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::numeric[], $7::text[]) AS t(q,p,en,sa,m,mp)`,
        [r.rows[0].id, filas.qr, filas.patente, filas.entrada, filas.salida, filas.monto, filas.metodo]
      );
      tickets += filas.qr.length;
    }
    await client.query('COMMIT');
    return { credenciales, estacionamientos: ESTACIONAMIENTOS_CURICO.length, tickets };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Contra producción solo se permiten visitantes: se conectan, buscan y miran estacionamientos (solo
// lectura, nada se escribe en la base). Los autos crean tickets: solo en el ambiente demo o local.
// Devuelve null si está permitido, o el motivo si no.
export function validarDestino({ api, autos, semilla = null }) {
  const esProduccion = /^https:\/\/estacionamientos-api\.onrender\.com\/?$/.test(String(api).trim());
  // En producción los autos entran solo con la cuenta del flujo (flujo.mjs), cuya clave sale de la
  // semilla; el servidor no le deja operar estacionamientos de otros dueños.
  if (esProduccion && autos && !semilla) return 'Para simular autos en producción define DEMO_SEMILLA y crea antes la cuenta del flujo (node scripts/demo/flujo.mjs crear).';
  return null;
}

// Cuenta del flujo de autos en PRODUCCIÓN para el día de la tesis: se crea antes de presentar y se
// borra al terminar (scripts/demo/flujo.mjs). Nombres normales; el correo es de un dominio reservado
// para ejemplos (RFC 2606), así que nunca llega a una persona.
export const CUENTA_FLUJO = { nombre: 'Estacionamientos Centro Curicó', email: 'operaciones.curico@example.com' };

export function credencialesFlujo(semilla) {
  return [{ rol: 'CLIENTE', email: CUENTA_FLUJO.email, password: claveDerivada(semilla, CUENTA_FLUJO.email) }];
}

export async function crearCuentaFlujo(pool, semilla) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existe = await client.query('SELECT 1 FROM usuarios WHERE email=$1', [CUENTA_FLUJO.email]);
    if (existe.rowCount) throw new Error('La cuenta del flujo ya existe. Bórrala antes con: node scripts/demo/flujo.mjs borrar');
    const u = await client.query(
      `INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES($1,$2,$3,'CLIENTE') RETURNING id`,
      [CUENTA_FLUJO.nombre, CUENTA_FLUJO.email, await bcrypt.hash(claveDerivada(semilla, CUENTA_FLUJO.email), 10)]
    );
    for (const e of ESTACIONAMIENTOS_CURICO.slice(0, 5)) {
      await client.query(
        `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,cupo_maximo,cupos_disponibles,precio_minuto,tarifa_minima)
         VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8)`,
        [u.rows[0].id, e.nombre, e.direccion, e.latitud, e.longitud, e.cupo_maximo, e.precio_minuto, e.tarifa_minima]
      );
    }
    await client.query('COMMIT');
    return { estacionamientos: 5 };
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

// Borra la cuenta del flujo con TODO lo que cuelga de ella. Cada DELETE se filtra por el id de esa
// única cuenta: no puede alcanzar datos de otros usuarios ni estacionamientos.
export async function borrarCuentaFlujo(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const u = await client.query('SELECT id FROM usuarios WHERE email=$1', [CUENTA_FLUJO.email]);
    if (!u.rowCount) { await client.query('ROLLBACK'); return { usuarios: 0, estacionamientos: 0, tickets: 0 }; }
    const id = u.rows[0].id;
    const recintos = 'SELECT id FROM estacionamientos WHERE cliente_id=$1';
    await client.query(`DELETE FROM payments WHERE estacionamiento_id IN (${recintos}) OR ticket_id IN (SELECT id FROM tickets WHERE estacionamiento_id IN (${recintos}))`, [id]);
    const t = await client.query(`DELETE FROM tickets WHERE estacionamiento_id IN (${recintos})`, [id]);
    const e = await client.query('DELETE FROM estacionamientos WHERE cliente_id=$1', [id]);
    await client.query('DELETE FROM audit_log WHERE usuario_id=$1 OR entidad_id=$2', [id, String(id)]);
    await client.query('DELETE FROM usuarios WHERE id=$1', [id]);
    await client.query('COMMIT');
    return { usuarios: 1, estacionamientos: e.rowCount, tickets: t.rowCount };
  } catch (err) { await client.query('ROLLBACK'); throw err; }
  finally { client.release(); }
}

// --- Turno de tráfico diario (scripts/demo/turno.mjs) ---
// Cada ticket decide, a partir de su propio código, cuánto se queda el auto (15–35 min) y cómo se
// paga. Así el turno no guarda estado: cada ejecución mira los autos dentro y cobra los que cumplieron.
const numeroDe = (codigo, sal) => crypto.createHash('sha256').update(`${sal}:${codigo}`).digest().readUInt32BE(0);
export const duracionObjetivo = codigo => 15 + (numeroDe(codigo, 'minutos') % 21);
// ~40 % efectivo, ~60 % tarjeta (débito o crédito).
export function metodoDePago(codigo) {
  const n = numeroDe(codigo, 'pago') % 10;
  return n < 4 ? 'EFECTIVO' : n < 8 ? 'DEBITO' : 'CREDITO';
}
export const debeSalir = (t, ahora = Date.now()) =>
  t.estado === 'ACTIVO' && ahora - new Date(t.fecha_entrada).getTime() >= duracionObjetivo(t.codigo_qr) * 60_000;

// Clientes con arriendo mensual en la demo: uno en el primer estacionamiento de cada uno de los tres
// primeros dueños. Sus autos entran y salen sin cobro (método «Mensual») en medio del tráfico normal.
export const ARRIENDOS_DEMO = [
  { cliente_nombre: 'Carolina Muñoz', patente: 'KR4521', patente2: '', valor_mensual: 45000 },
  { cliente_nombre: 'Rodrigo Fuentes', patente: 'HJPT38', patente2: 'BX472', valor_mensual: 50000 },
  { cliente_nombre: 'Valentina Rojas', patente: 'LS9067', patente2: '', valor_mensual: 40000 }
];

export const arriendoAPedido = (a, estacionamientoId) => ({
  estacionamiento_id: estacionamientoId, cliente_nombre: a.cliente_nombre, cliente_email: '',
  patente: a.patente, patente2: a.patente2 || '', valor_mensual: a.valor_mensual, metodo_pago: 'TRANSFERENCIA'
});

// Probabilidad por minuto de que llegue el auto del arriendo (si no está dentro): ~1 vez por hora.
export const debeEntrarMensual = (a, activos, rng = Math.random) =>
  a.estado === 'ACTIVO' && a.vigente && !activos.some(t => t.patente === a.patente) && rng() < 1 / 60;

// Reporte de cierre del día (20:00): lo generado por cada estacionamiento, según GET /tickets/dashboard.
export function filaCierre(nombre, d) {
  const m = d.cobradoPorMetodo || {};
  return {
    nombre, entradas: d.totalTickets, cobros: d.cobros,
    efectivo: m.EFECTIVO || 0, debito: m.DEBITO || 0, credito: m.CREDITO || 0,
    mensual: (d.tickets || []).filter(t => t.estado === 'CERRADO' && t.metodo_pago === 'MENSUAL').length,
    total: d.totalCobrado
  };
}

const pesos = n => '$' + Math.round(n).toLocaleString('es-CL').replace(/,/g, '.');


const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Cuerpo del correo privado del cierre (no se publica en el repositorio ni en los logs).
export function htmlCierre(filas, pruebas, { fecha, cerrados, errores }) {
  const orden = [...filas].sort((a, b) => b.total - a.total);
  const suma = k => orden.reduce((s, f) => s + f[k], 0);
  const td = (v, der) => `<td style="padding:4px 8px;border:1px solid #ccc${der ? ';text-align:right' : ''}">${v}</td>`;
  const th = v => `<th style="padding:4px 8px;border:1px solid #ccc;background:#2F5597;color:#fff">${v}</th>`;
  const tabla = (cab, filasHtml) => `<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px"><tr>${cab.map(th).join('')}</tr>${filasHtml.join('')}</table>`;
  const ventas = tabla(['Estacionamiento', 'Entradas', 'Cobros', 'Efectivo', 'Débito', 'Crédito', 'Mensual', 'Total'], [
    ...orden.map(f => `<tr>${td(esc(f.nombre))}${td(f.entradas, 1)}${td(f.cobros, 1)}${td(pesos(f.efectivo), 1)}${td(pesos(f.debito), 1)}${td(pesos(f.credito), 1)}${td(f.mensual, 1)}${td(pesos(f.total), 1)}</tr>`),
    `<tr style="font-weight:bold">${td('Total')}${td(suma('entradas'), 1)}${td(suma('cobros'), 1)}${td(pesos(suma('efectivo')), 1)}${td(pesos(suma('debito')), 1)}${td(pesos(suma('credito')), 1)}${td(suma('mensual'), 1)}${td(pesos(suma('total')), 1)}</tr>`
  ]);
  const tests = tabla(['Proceso', 'Corridas', 'Correctas', 'Con fallas'],
    pruebas.map(p => `<tr>${td(esc(p.proceso))}${td(p.corridas, 1)}${td(p.correctas, 1)}${td(p.fallas, 1)}</tr>`));
  return `<div style="font-family:Arial,sans-serif"><h2>Cierre de la demo — ${esc(fecha)}</h2><h3>Lo generado por cada estacionamiento</h3>${ventas}
<p>Al cierre salieron ${cerrados} autos que seguían dentro. Errores del cierre: ${errores}.</p><h3>Pruebas del día</h3>${tests}</div>`;
}

// Destino del turno de tráfico. Por defecto, la demo con sus dueños de ejemplo. Con TRAFICO_EMAIL y
// TRAFICO_PASSWORD (secretos de GitHub, nunca en el código) corre en producción con esa única cuenta
// de dueño, para mostrar historial en la presentación; solo toca los estacionamientos de esa cuenta.
// TRAFICO_TOTP_SECRETO (opcional) es la clave de la app de autenticación, si la cuenta usa dos pasos.
export const API_DEMO = 'https://estacionamientos-api-demo.onrender.com';
export const API_PRODUCCION = 'https://estacionamientos-api.onrender.com';
export function destinoTurno(env) {
  const { TRAFICO_EMAIL: email, TRAFICO_PASSWORD: password, TRAFICO_TOTP_SECRETO: totpSecreto } = env;
  if (email || password) {
    if (!email) throw new Error('Falta TRAFICO_EMAIL.');
    if (!password) throw new Error('Falta TRAFICO_PASSWORD.');
    return { modo: 'presentacion', api: API_PRODUCCION, cuentas: [{ email, password, ...(totpSecreto ? { totpSecreto } : {}) }] };
  }
  if (!env.DEMO_SEMILLA) throw new Error('Falta DEMO_SEMILLA.');
  return { modo: 'demo', api: API_DEMO };
}

// Inicia sesión y devuelve el token. Si la cuenta tiene la verificación en dos pasos, completa también el
// segundo con el código TOTP. La API acepta cada código una sola vez: si lo rechaza (por ejemplo, porque
// el dueño acaba de usar ese mismo), espera al siguiente y prueba una única vez más, para no acercarse
// al bloqueo de la cuenta por intentos fallidos. Nunca devuelve un token vacío: sin sesión, es un error.
const PASO_TOTP_MS = 30_000;
export async function iniciarSesion(http, { email, password, totpSecreto }, { ahora = Date.now, esperar = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const r = await http('POST', '/auth/login', { body: { email, password } });
  if (r?.token) return r.token;
  if (!r?.mfaRequerido) throw new Error('El inicio de sesión no entregó un token.');
  if (!totpSecreto) throw new Error('La cuenta usa verificación en dos pasos y falta TRAFICO_TOTP_SECRETO.');
  let secreto;
  try { secreto = base32Decode(totpSecreto); } catch { secreto = null; }
  if (!secreto?.length) throw new Error('TRAFICO_TOTP_SECRETO no es una clave válida (letras A-Z y números 2-7).');
  const verificar = async () => {
    const codigo = codigoTotp(secreto, Math.floor(ahora() / PASO_TOTP_MS));
    const v = await http('POST', '/auth/mfa/verificar', { body: { mfaToken: r.mfaToken, codigo } });
    if (!v?.token) throw new Error('La verificación en dos pasos no entregó un token.');
    return v.token;
  };
  try { return await verificar(); }
  catch (e) {
    if (e.status !== 401) throw e;
    await esperar(PASO_TOTP_MS - (ahora() % PASO_TOTP_MS) + 1000);
    return verificar();
  }
}

// Qué puede hacer el cierre de la demo con los secretos disponibles. Sin DEMO_SEMILLA no puede entrar
// a las cuentas y es un error; sin los secretos del correo igual cobra a los que quedan y solo omite el
// reporte por correo (que el correo no esté configurado no debe dejar autos acumulando tiempo).
export const SECRETOS_CORREO_CIERRE = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'REPORTE_PARA'];
export function planCierre(env) {
  if (!env.DEMO_SEMILLA) return { error: 'Falta el secreto DEMO_SEMILLA.' };
  const faltanCorreo = SECRETOS_CORREO_CIERRE.filter(k => !env[k]);
  return { enviarCorreo: faltanCorreo.length === 0, faltanCorreo };
}
