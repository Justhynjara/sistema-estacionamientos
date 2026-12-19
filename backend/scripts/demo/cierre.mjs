// Cierre del día de la demo (20:00, hora de Chile): cobra a los autos que siguen dentro, para que no
// pasen la noche acumulando tiempo, y escribe en cierre.md lo generado hoy por cada estacionamiento.
//   DEMO_SEMILLA=... node scripts/demo/cierre.mjs
// Solo corre contra la API demo; nunca contra producción.
import { writeFileSync } from 'node:fs';
import { credencialesDuenos, metodoDePago, filaCierre, tablaCierre } from './lib.mjs';

const API = 'https://estacionamientos-api-demo.onrender.com';
let errores = 0, cerrados = 0;

async function http(metodo, ruta, { token, body } = {}) {
  const r = await fetch(`${API}/api${ruta}`, {
    method: metodo,
    headers: { 'content-type': 'application/json', 'user-agent': 'estacionados-cierre-demo/1.0', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${metodo} ${ruta} → ${r.status} ${data?.error || ''}`);
  return data;
}

if (!process.env.DEMO_SEMILLA) { console.error('Falta DEMO_SEMILLA.'); process.exit(1); }
const filas = [];
for (const c of credencialesDuenos(process.env.DEMO_SEMILLA)) {
  let token;
  try { token = (await http('POST', '/auth/login', { body: { email: c.email, password: c.password } })).token; }
  catch (e) { errores++; console.warn(`login ${c.email}: ${e.message}`); continue; }
  for (const t of await http('GET', '/tickets/active', { token })) {
    if (t.estado !== 'ACTIVO') continue;
    try { await http('POST', '/tickets/close', { token, body: { codigo_qr: t.codigo_qr, metodo_pago: metodoDePago(t.codigo_qr) } }); cerrados++; }
    catch (e) { errores++; console.warn(e.message); }
  }
  for (const p of await http('GET', '/parking/mine', { token })) {
    try { filas.push(filaCierre(p.nombre, await http('GET', `/tickets/dashboard?estacionamiento_id=${p.id}`, { token }))); }
    catch (e) { errores++; console.warn(`${p.nombre}: ${e.message}`); }
  }
}
const hoy = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago' });
const md = `## Lo generado hoy (${hoy})\n\n${tablaCierre(filas)}\n\nAl cierre salieron ${cerrados} autos que seguían dentro. Errores del cierre: ${errores}.\n`;
writeFileSync('cierre.md', md);
console.log(md);
if (!filas.length) process.exit(1);
