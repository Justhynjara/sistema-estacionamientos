// Puebla la base del AMBIENTE DEMO con cuentas, estacionamientos en Curicó y 14 días de cobros.
//
//   DATABASE_URL=<url de la rama demo de Neon> node scripts/demo/poblar.mjs [--borrar]
//
// Con DEMO_SEMILLA definida, las contraseñas se derivan de ella (las necesita el workflow de GitHub
// "Demo: prueba de carga"); sin ella, son al azar.
// Se niega a correr si la base tiene algún usuario fuera de @demo.example.com (producción o la base
// local de desarrollo nunca califican). Las contraseñas generadas se guardan en
// scripts/demo/.credenciales-demo.json (ignorado por git): no se muestran en pantalla.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { poblarDemo } from './lib.mjs';

const ARCHIVO = path.join(path.dirname(fileURLToPath(import.meta.url)), '.credenciales-demo.json');

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL (la conexión a la rama demo de Neon).');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL.includes('neon.tech') ? { rejectUnauthorized: true } : undefined });
try {
  const r = await poblarDemo(pool, { borrar: process.argv.includes('--borrar'), semilla: process.env.DEMO_SEMILLA || null });
  fs.writeFileSync(ARCHIVO, JSON.stringify({ creado: new Date().toISOString(), cuentas: r.credenciales }, null, 2), { mode: 0o600 });
  console.log(`Listo: ${r.credenciales.length} cuentas, ${r.estacionamientos} estacionamientos y ${r.tickets} cobros históricos.`);
  console.log(`Credenciales guardadas en ${ARCHIVO} (no se suben a git).`);
} catch (e) {
  console.error(`No se pobló la demo: ${e.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
