// Cuenta del flujo de autos para el DÍA DE LA TESIS, en producción.
//
//   node scripts/demo/flujo.mjs crear    antes de presentar: crea "Estacionamientos Centro Curicó" con
//                                        5 estacionamientos (clave derivada de DEMO_SEMILLA)
//   node scripts/demo/flujo.mjs borrar   al terminar: borra esa cuenta, sus estacionamientos y todos
//                                        sus tickets (y nada más)
//
// Lee DATABASE_URL y DEMO_SEMILLA de scripts/demo/.env.flujo (ignorado por git) o del entorno.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { crearCuentaFlujo, borrarCuentaFlujo, CUENTA_FLUJO } from './lib.mjs';

const archivo = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env.flujo');
if (fs.existsSync(archivo)) {
  for (const linea of fs.readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const accion = process.argv[2];
if (!['crear', 'borrar'].includes(accion)) { console.error('Uso: node scripts/demo/flujo.mjs crear|borrar'); process.exit(1); }
if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL (en scripts/demo/.env.flujo).'); process.exit(1); }
if (accion === 'crear' && !process.env.DEMO_SEMILLA) { console.error('Falta DEMO_SEMILLA (en scripts/demo/.env.flujo).'); process.exit(1); }

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  if (accion === 'crear') {
    await crearCuentaFlujo(pool, process.env.DEMO_SEMILLA);
    console.log(`Listo: "${CUENTA_FLUJO.nombre}" con 5 estacionamientos en Curicó. Ahora lanza la prueba de carga con autos.`);
  } else {
    const r = await borrarCuentaFlujo(pool);
    console.log(r.usuarios ? `Borrado: la cuenta, ${r.estacionamientos} estacionamientos y ${r.tickets} tickets.` : 'No había cuenta del flujo que borrar.');
  }
} catch (e) {
  console.error(`No se pudo ${accion}: ${e.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
