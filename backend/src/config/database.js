import pg from 'pg';
import { env } from './env.js';
const { Pool } = pg;
// connectionTimeoutMillis: si el pool se agota, la petición falla a los 10 s en vez de esperar para
// siempre (sin esto, un bloqueo del pool colgaba la API completa hasta reiniciarla).
export const pool = new Pool({ connectionString: env.databaseUrl, connectionTimeoutMillis: 10000 });
