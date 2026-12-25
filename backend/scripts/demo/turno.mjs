// Turno de tráfico del ambiente demo: autos entran y salen de los estacionamientos de Curicó y cada
// salida se cobra (efectivo, débito o crédito), así se va formando el historial de ventas día a día.
//   DEMO_SEMILLA=... node scripts/demo/turno.mjs --minutos 9
// Cada minuto: cobra los autos que ya cumplieron su tiempo (15–35 min, según su ticket) y hace entrar
// autos nuevos (en promedio uno cada 5 min por estacionamiento). No guarda estado entre ejecuciones:
// el siguiente turno encuentra los autos que quedaron dentro y los cobra cuando corresponda.
// Por defecto corre contra la API demo. Con TRAFICO_EMAIL y TRAFICO_PASSWORD corre en producción con
// esa única cuenta de dueño (tráfico de presentación); ver destinoTurno en lib.mjs. Si esa cuenta usa la
// verificación en dos pasos, necesita además TRAFICO_TOTP_SECRETO (la clave de la app de autenticación).
import { destinoTurno, iniciarSesion, credencialesDuenos, generarPatente, debeSalir, metodoDePago, ARRIENDOS_DEMO, arriendoAPedido, debeEntrarMensual } from './lib.mjs';

let destino;
try { destino = destinoTurno(process.env); } catch (e) { console.error(e.message); process.exit(1); }
const API = destino.api;
const args = process.argv.slice(2);
const MINUTOS = Math.min(Math.max(Number(args[args.indexOf('--minutos') + 1]) || 1, 1), 60);
const CERRAR_AL_FINAL = args.includes('--cerrar-al-final'); // último turno del día: no quedan autos dentro
const PROB_ENTRADA = 0.2; // por estacionamiento y por minuto
const esperar = ms => new Promise(r => setTimeout(r, ms));
const stats = { entradas: 0, salidas: 0, EFECTIVO: 0, DEBITO: 0, CREDITO: 0, MENSUAL: 0, errores: 0 };

async function http(metodo, ruta, { token, body } = {}) {
  const r = await fetch(`${API}/api${ruta}`, {
    method: metodo,
    headers: { 'content-type': 'application/json', 'user-agent': `estacionados-turno-${destino.modo}/1.0`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(`${metodo} ${ruta} → ${r.status} ${data?.error || ''}`), { status: r.status });
  return data;
}

// Cliente mensual de este dueño (los tres primeros tienen uno): lo crea si no existe y paga el mes
// siguiente si venció, así la demo siempre muestra un arriendo vigente.
async function asegurarArriendo(dueno, i) {
  const modelo = ARRIENDOS_DEMO[i];
  if (!modelo) return null;
  let a = (await http('GET', '/arriendos', { token: dueno.token })).find(x => x.estado === 'ACTIVO' && x.patente === modelo.patente);
  if (!a) {
    const [p] = await http('GET', '/parking/mine', { token: dueno.token });
    if (!p) return null;
    await http('POST', '/arriendos', { token: dueno.token, body: arriendoAPedido(modelo, p.id) });
    console.log(`arriendo mensual creado: ${modelo.cliente_nombre} (${modelo.patente})`);
  } else if (!a.vigente) {
    await http('POST', `/arriendos/${a.id}/pagos`, { token: dueno.token, body: { metodo_pago: 'TRANSFERENCIA' } });
  }
  a = (await http('GET', '/arriendos', { token: dueno.token })).find(x => x.estado === 'ACTIVO' && x.patente === modelo.patente);
  return a || null;
}

async function paso(dueno) {
  const activos = await http('GET', '/tickets/active', { token: dueno.token });
  for (const t of activos) {
    if (!debeSalir(t)) continue;
    try {
      const r = await http('POST', '/tickets/close', { token: dueno.token, body: { codigo_qr: t.codigo_qr, metodo_pago: metodoDePago(t.codigo_qr) } });
      const metodo = r?.metodo_pago || r?.ticket?.metodo_pago || metodoDePago(t.codigo_qr);
      stats.salidas++; stats[metodo] = (stats[metodo] || 0) + 1;
    }
    catch (e) { stats.errores++; console.warn(e.message); }
  }
  if (dueno.arriendo && debeEntrarMensual(dueno.arriendo, activos)) {
    try { await http('POST', '/tickets', { token: dueno.token, body: { estacionamiento_id: dueno.arriendo.estacionamiento_id, patente: dueno.arriendo.patente } }); stats.entradas++; }
    catch (e) { stats.errores++; console.warn(e.message); }
  }
  for (const p of await http('GET', '/parking/mine', { token: dueno.token })) {
    if (p.cupos_disponibles <= 0 || Math.random() >= PROB_ENTRADA) continue;
    try { await http('POST', '/tickets', { token: dueno.token, body: { estacionamiento_id: p.id, patente: generarPatente() } }); stats.entradas++; }
    catch (e) { stats.errores++; console.warn(e.message); }
  }
}

const duenos = [];
const cuentas = destino.modo === 'demo' ? credencialesDuenos(process.env.DEMO_SEMILLA) : destino.cuentas;
for (const c of cuentas) {
  try { duenos.push({ email: c.email, token: await iniciarSesion(http, c) }); }
  catch (e) { stats.errores++; console.warn(`login ${destino.modo === 'demo' ? c.email : 'cuenta de presentación'}: ${e.message}`); }
}
if (!duenos.length) { console.error('Ningún dueño pudo iniciar sesión.'); process.exit(1); }
console.log(`modo ${destino.modo}: ${duenos.length} dueño(s)`);
// Los arriendos mensuales de ejemplo son solo de la demo.
if (destino.modo === 'demo') for (const [i, d] of duenos.entries()) {
  try { d.arriendo = await asegurarArriendo(d, i); } catch (e) { stats.errores++; console.warn(`arriendo ${d.email}: ${e.message}`); }
}

for (let m = 0; m < MINUTOS; m++) {
  const t0 = Date.now();
  for (const d of duenos) { try { await paso(d); } catch (e) { stats.errores++; console.warn(e.message); } }
  console.log(`minuto ${m + 1}/${MINUTOS} · entradas ${stats.entradas} · salidas ${stats.salidas} (efectivo ${stats.EFECTIVO}, débito ${stats.DEBITO}, crédito ${stats.CREDITO}, mensual ${stats.MENSUAL}) · errores ${stats.errores}`);
  if (m < MINUTOS - 1) await esperar(Math.max(0, 60_000 - (Date.now() - t0)));
}
if (CERRAR_AL_FINAL) {
  for (const d of duenos) {
    for (const t of await http('GET', '/tickets/active', { token: d.token }).catch(() => [])) {
      if (t.estado !== 'ACTIVO') continue;
      try { await http('POST', '/tickets/close', { token: d.token, body: { codigo_qr: t.codigo_qr, metodo_pago: metodoDePago(t.codigo_qr) } }); stats.salidas++; stats[metodoDePago(t.codigo_qr)]++; }
      catch (e) { stats.errores++; console.warn(e.message); }
    }
  }
  console.log(`cierre del día · salidas ${stats.salidas} · errores ${stats.errores}`);
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Turno ${destino.modo}\n\n| Entradas | Salidas | Efectivo | Débito | Crédito | Mensual | Errores |\n|---|---|---|---|---|---|---|\n| ${stats.entradas} | ${stats.salidas} | ${stats.EFECTIVO} | ${stats.DEBITO} | ${stats.CREDITO} | ${stats.MENSUAL} | ${stats.errores} |\n`);
}
