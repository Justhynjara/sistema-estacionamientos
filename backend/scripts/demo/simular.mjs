// Prueba de carga en vivo para la demo de la tesis.
//
//   node scripts/demo/simular.mjs --api https://estacionamientos-api-demo.onrender.com --visitantes 300 --autos
//
//   --visitantes N  conexiones que navegan como conductores (búsqueda): cada una consulta
//                   estacionamientos cercanos, mira uno y se va tras 1–6 min; otra ocupa su lugar.
//   --autos         con las cuentas de dueños de demo (.credenciales-demo.json), emite tickets con
//                   patentes chilenas al azar y los cobra 2–8 min después.
//   --minutos M     detenerse solo tras M minutos (por defecto, hasta Ctrl+C).
//   --cuenta-flujo  usar la cuenta del flujo también fuera de producción (para ensayar en local).
//
// Al detenerse cierra las conexiones y cobra los tickets que dejó abiertos. No reserva ni paga
// por Webpay. En producción, los autos entran solo con la cuenta del flujo (flujo.mjs crear).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { generarPatente, credencialesDuenos, credencialesFlujo, validarDestino } from './lib.mjs';

const args = process.argv.slice(2);
const valor = (nombre, def) => { const i = args.indexOf(nombre); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const API = valor('--api', 'http://localhost:3000').replace(/\/$/, '');
const VISITANTES = Math.max(0, Math.min(1000, Number(valor('--visitantes', '0')) || 0));
const AUTOS = args.includes('--autos');
const MINUTOS = Number(valor('--minutos', '0')) || 0;
const CENTRO = { lat: -34.98279, lng: -71.23943 }; // Plaza de Armas de Curicó
const azar = (min, max) => min + Math.random() * (max - min);
const esperar = ms => new Promise(r => setTimeout(r, ms));

const ES_PRODUCCION = /^https:\/\/estacionamientos-api\.onrender\.com$/.test(API);
const rechazo = validarDestino({ api: API, autos: AUTOS, semilla: process.env.DEMO_SEMILLA });
if (rechazo) { console.error(rechazo); process.exit(1); }

let deteniendo = false;
const sockets = new Set();
const ticketsAbiertos = new Map(); // codigo_qr -> token del dueño
const stats = { visitas: 0, errores: 0, emitidos: 0, cobrados: 0 };

async function http(metodo, ruta, { token, body } = {}) {
  const r = await fetch(API + '/api' + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${metodo} ${ruta} → ${r.status} ${data?.error || ''}`);
  return data;
}

// Un visitante: se conecta como "búsqueda", consulta, mira un estacionamiento y se va.
async function visitante() {
  if (deteniendo) return;
  const socket = io(API, { transports: ['websocket'], reconnection: false });
  sockets.add(socket);
  socket.on('connect', () => socket.emit('presencia', 'busqueda'));
  try {
    const lat = CENTRO.lat + azar(-0.01, 0.01), lng = CENTRO.lng + azar(-0.01, 0.01);
    const cercanos = await http('GET', `/parking/nearby?lat=${lat}&lng=${lng}&radiusKm=15`);
    if (Array.isArray(cercanos) && cercanos.length) {
      const p = cercanos[Math.floor(Math.random() * cercanos.length)];
      socket.emit('joinParking', p.id);
      await http('GET', `/parking/${p.id}`);
    }
    stats.visitas++;
  } catch { stats.errores++; }
  await esperar(azar(60_000, 360_000));
  socket.close();
  sockets.delete(socket);
  if (!deteniendo) visitante(); // otro ocupa su lugar: el total se mantiene cerca de N
}

async function cobrar(codigo, token) {
  try {
    await http('POST', '/tickets/close', { token, body: { codigo_qr: codigo, metodo_pago: ['EFECTIVO', 'DEBITO', 'CREDITO'][Math.floor(Math.random() * 3)] } });
    stats.cobrados++;
  } catch { stats.errores++; }
  ticketsAbiertos.delete(codigo);
}

// Un dueño: cada 8–20 s entra un auto a uno de sus estacionamientos; sale 2–8 min después.
async function dueno({ email, password }) {
  const { token } = await http('POST', '/auth/login', { body: { email, password } });
  while (!deteniendo) {
    try {
      const recintos = (await http('GET', '/parking/mine', { token })).filter(p => p.cupos_disponibles > 0);
      if (recintos.length) {
        const p = recintos[Math.floor(Math.random() * recintos.length)];
        const t = await http('POST', '/tickets', { token, body: { estacionamiento_id: p.id, patente: generarPatente() } });
        stats.emitidos++;
        ticketsAbiertos.set(t.codigo_qr, token);
        setTimeout(() => { if (ticketsAbiertos.has(t.codigo_qr)) cobrar(t.codigo_qr, token); }, azar(120_000, 480_000)).unref();
      }
    } catch { stats.errores++; }
    await esperar(azar(8_000, 20_000));
  }
}

async function detener() {
  if (deteniendo) return;
  deteniendo = true;
  console.log('\nDeteniendo: cerrando conexiones y cobrando los tickets abiertos…');
  for (const s of sockets) s.close();
  await Promise.all([...ticketsAbiertos].map(([codigo, token]) => cobrar(codigo, token)));
  console.log(`Fin. Visitas ${stats.visitas}, tickets emitidos ${stats.emitidos}, cobrados ${stats.cobrados}, errores ${stats.errores}.`);
  process.exit(0);
}
process.on('SIGINT', detener);
process.on('SIGTERM', detener);

console.log(`Simulando contra ${API}: ${VISITANTES} visitantes${AUTOS ? ' + autos' : ''}. Ctrl+C para detener.`);
// Llegan de a poco (en ~60 s) para que el gráfico suba de forma natural.
for (let i = 0; i < VISITANTES; i++) setTimeout(visitante, Math.round((i / Math.max(1, VISITANTES)) * 60_000));

if (AUTOS) {
  // En GitHub Actions las claves se derivan de DEMO_SEMILLA; en un equipo, del archivo de poblar.mjs.
  const archivo = path.join(path.dirname(fileURLToPath(import.meta.url)), '.credenciales-demo.json');
  let cuentas;
  // En producción solo la cuenta del flujo (creada con flujo.mjs); en la demo, los 8 dueños de demo.
  if (ES_PRODUCCION || args.includes('--cuenta-flujo')) cuentas = credencialesFlujo(process.env.DEMO_SEMILLA);
  else if (process.env.DEMO_SEMILLA) cuentas = credencialesDuenos(process.env.DEMO_SEMILLA);
  else if (fs.existsSync(archivo)) ({ cuentas } = JSON.parse(fs.readFileSync(archivo, 'utf8')));
  else { console.error('Faltan las credenciales de demo: define DEMO_SEMILLA o corre primero poblar.mjs.'); process.exit(1); }
  for (const c of cuentas.filter(c => c.rol === 'CLIENTE')) dueno(c).catch(e => { stats.errores++; console.error(`Dueño ${c.email}: ${e.message}`); });
}

setInterval(() => {
  console.log(`conectados ${sockets.size} · visitas ${stats.visitas} · autos dentro ${ticketsAbiertos.size} · emitidos ${stats.emitidos} · cobrados ${stats.cobrados} · errores ${stats.errores}`);
}, 15_000).unref();
if (MINUTOS) setTimeout(detener, MINUTOS * 60_000);
