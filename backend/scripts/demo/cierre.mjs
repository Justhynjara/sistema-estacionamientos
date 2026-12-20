// Cierre del día de la demo (20:00, hora de Chile): cobra a los autos que siguen dentro, para que no
// pasen la noche acumulando tiempo, y manda por correo, solo al destinatario configurado, lo generado
// hoy por cada estacionamiento y el estado de las pruebas del día. Si faltan los secretos del correo,
// igual cobra y solo omite el correo. El reporte no se publica: el
// repositorio y sus logs son públicos, así que aquí solo se registra si el correo salió.
//   DEMO_SEMILLA=... SMTP_HOST=... SMTP_PORT=... SMTP_USER=... SMTP_PASS=... SMTP_FROM=... \
//   REPORTE_PARA=... node scripts/demo/cierre.mjs pruebas.tsv
// Solo corre contra la API demo; nunca contra producción.
import { readFileSync } from 'node:fs';
import nodemailer from 'nodemailer';
import { credencialesDuenos, metodoDePago, filaCierre, htmlCierre, planCierre } from './lib.mjs';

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

const plan = planCierre(process.env);
if (plan.error) { console.error(plan.error); process.exit(1); }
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
const fecha = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
let pruebas = [];
try {
  pruebas = readFileSync(process.argv[2] || 'pruebas.tsv', 'utf8').trim().split('\n').filter(Boolean)
    .map(l => { const [proceso, corridas, correctas, fallas] = l.split('\t'); return { proceso, corridas, correctas, fallas }; });
} catch { console.warn('Sin resumen de pruebas.'); }
const resumen = `${filas.length} estacionamientos, ${cerrados} autos cobrados al cierre, ${errores} errores`;
if (plan.enviarCorreo) {
  const puerto = Number(process.env.SMTP_PORT || 587);
  const transporte = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: puerto, secure: puerto === 465, requireTLS: puerto !== 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
  await transporte.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER, to: process.env.REPORTE_PARA,
    subject: `Cierre demo ${fecha}`, html: htmlCierre(filas, pruebas, { fecha, cerrados, errores })
  });
  console.log(`Reporte enviado: ${resumen}.`);
} else {
  // Solo los conteos: el detalle por estacionamiento va únicamente por correo (los logs son públicos).
  console.log(`::warning::Correo no configurado (faltan ${plan.faltanCorreo.join(', ')}); el reporte no se envió.`);
  console.log(`Cierre hecho: ${resumen}.`);
}
if (!filas.length) process.exit(1);
