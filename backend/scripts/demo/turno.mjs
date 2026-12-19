// Turno de tráfico del ambiente demo: autos entran y salen de los estacionamientos de Curicó y cada
// salida se cobra (efectivo, débito o crédito), así se va formando el historial de ventas día a día.
//   DEMO_SEMILLA=... node scripts/demo/turno.mjs --minutos 9
// Cada minuto: cobra los autos que ya cumplieron su tiempo (15–35 min, según su ticket) y hace entrar
// autos nuevos (en promedio uno cada 5 min por estacionamiento). No guarda estado entre ejecuciones:
// el siguiente turno encuentra los autos que quedaron dentro y los cobra cuando corresponda.
// Solo corre contra la API demo; nunca contra producción.
import { credencialesDuenos, generarPatente, debeSalir, metodoDePago } from './lib.mjs';

const API = 'https://estacionamientos-api-demo.onrender.com';
const args = process.argv.slice(2);
const MINUTOS = Math.min(Math.max(Number(args[args.indexOf('--minutos') + 1]) || 1, 1), 60);
const PROB_ENTRADA = 0.2; // por estacionamiento y por minuto
const esperar = ms => new Promise(r => setTimeout(r, ms));
const stats = { entradas: 0, salidas: 0, EFECTIVO: 0, DEBITO: 0, CREDITO: 0, errores: 0 };

async function http(metodo, ruta, { token, body } = {}) {
  const r = await fetch(`${API}/api${ruta}`, {
    method: metodo,
    headers: { 'content-type': 'application/json', 'user-agent': 'estacionados-turno-demo/1.0', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${metodo} ${ruta} → ${r.status} ${data?.error || ''}`);
  return data;
}

async function paso(dueno) {
  for (const t of await http('GET', '/tickets/active', { token: dueno.token })) {
    if (!debeSalir(t)) continue;
    const metodo_pago = metodoDePago(t.codigo_qr);
    try { await http('POST', '/tickets/close', { token: dueno.token, body: { codigo_qr: t.codigo_qr, metodo_pago } }); stats.salidas++; stats[metodo_pago]++; }
    catch (e) { stats.errores++; console.warn(e.message); }
  }
  for (const p of await http('GET', '/parking/mine', { token: dueno.token })) {
    if (p.cupos_disponibles <= 0 || Math.random() >= PROB_ENTRADA) continue;
    try { await http('POST', '/tickets', { token: dueno.token, body: { estacionamiento_id: p.id, patente: generarPatente() } }); stats.entradas++; }
    catch (e) { stats.errores++; console.warn(e.message); }
  }
}

if (!process.env.DEMO_SEMILLA) { console.error('Falta DEMO_SEMILLA.'); process.exit(1); }
const duenos = [];
for (const c of credencialesDuenos(process.env.DEMO_SEMILLA)) {
  try { duenos.push({ ...c, token: (await http('POST', '/auth/login', { body: { email: c.email, password: c.password } })).token }); }
  catch (e) { stats.errores++; console.warn(`login ${c.email}: ${e.message}`); }
}
if (!duenos.length) { console.error('Ningún dueño de demo pudo iniciar sesión.'); process.exit(1); }

for (let m = 0; m < MINUTOS; m++) {
  const t0 = Date.now();
  for (const d of duenos) { try { await paso(d); } catch (e) { stats.errores++; console.warn(e.message); } }
  console.log(`minuto ${m + 1}/${MINUTOS} · entradas ${stats.entradas} · salidas ${stats.salidas} (efectivo ${stats.EFECTIVO}, débito ${stats.DEBITO}, crédito ${stats.CREDITO}) · errores ${stats.errores}`);
  if (m < MINUTOS - 1) await esperar(Math.max(0, 60_000 - (Date.now() - t0)));
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Turno demo\n\n| Entradas | Salidas | Efectivo | Débito | Crédito | Errores |\n|---|---|---|---|---|---|\n| ${stats.entradas} | ${stats.salidas} | ${stats.EFECTIVO} | ${stats.DEBITO} | ${stats.CREDITO} | ${stats.errores} |\n`);
}
