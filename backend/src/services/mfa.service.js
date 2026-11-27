import { pool } from '../config/database.js';
import { cifrar, descifrar } from '../utils/cifrado.js';
import {
  generarSecreto, base32Encode, base32Decode, verificarTotp, uriOtpauth,
  generarCodigosRespaldo, hashCodigoRespaldo, normalizarCodigoRespaldo
} from '../utils/totp.js';

export function nuevoSecreto(email) {
  const secreto = generarSecreto();
  const base32 = base32Encode(secreto);
  return { base32, cifrado: cifrar(base32), otpauth: uriOtpauth(secreto, email) };
}

// Paso del código TOTP si es válido contra el secreto cifrado guardado, o null.
export function pasoValido(secretoCifrado, codigo) {
  if (!secretoCifrado) return null;
  return verificarTotp(base32Decode(descifrar(secretoCifrado)), codigo);
}

// Comprueba un código (de la app o de respaldo) para una cuenta con la verificación activa y lo
// consume: un código de la app no puede volver a usarse, y uno de respaldo queda gastado.
// Las dos actualizaciones son condicionales en la base, así que dos peticiones simultáneas con el
// mismo código no pueden pasar ambas. Devuelve { ok, tipo, restantes }.
export async function consumirCodigo(usuario, codigo) {
  const paso = pasoValido(usuario.mfa_secreto, codigo);
  if (paso !== null) {
    const r = await pool.query(
      `UPDATE usuarios SET mfa_ultimo_paso=$1 WHERE id=$2 AND (mfa_ultimo_paso IS NULL OR mfa_ultimo_paso < $1) RETURNING id`,
      [paso, usuario.id]
    );
    return { ok: r.rowCount === 1, tipo: 'app' };
  }
  if (!normalizarCodigoRespaldo(codigo)) return { ok: false };
  const r = await pool.query(
    `UPDATE mfa_codigos_respaldo SET usado_en=NOW()
     WHERE id=(SELECT id FROM mfa_codigos_respaldo WHERE usuario_id=$1 AND codigo_hash=$2 AND usado_en IS NULL LIMIT 1)
     RETURNING id`,
    [usuario.id, hashCodigoRespaldo(codigo)]
  );
  if (!r.rowCount) return { ok: false };
  const quedan = await pool.query('SELECT count(*)::int AS n FROM mfa_codigos_respaldo WHERE usuario_id=$1 AND usado_en IS NULL', [usuario.id]);
  return { ok: true, tipo: 'respaldo', restantes: quedan.rows[0].n };
}

// Activa la verificación con el secreto pendiente y entrega 10 códigos de respaldo nuevos (solo se
// muestran esta vez: en la base quedan como hash).
export async function activarMfa(usuarioId, paso) {
  const codigos = generarCodigosRespaldo(10);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE usuarios SET mfa_activo=TRUE, mfa_secreto=mfa_secreto_pendiente, mfa_secreto_pendiente=NULL, mfa_ultimo_paso=$1 WHERE id=$2`,
      [paso, usuarioId]
    );
    await client.query('DELETE FROM mfa_codigos_respaldo WHERE usuario_id=$1', [usuarioId]);
    for (const c of codigos) {
      await client.query('INSERT INTO mfa_codigos_respaldo(usuario_id,codigo_hash) VALUES($1,$2)', [usuarioId, hashCodigoRespaldo(c)]);
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
  return codigos;
}

export async function desactivarMfa(usuarioId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(
      `UPDATE usuarios SET mfa_activo=FALSE, mfa_secreto=NULL, mfa_secreto_pendiente=NULL, mfa_ultimo_paso=NULL WHERE id=$1 RETURNING id,email`,
      [usuarioId]
    );
    await client.query('DELETE FROM mfa_codigos_respaldo WHERE usuario_id=$1', [usuarioId]);
    await client.query('COMMIT');
    return r.rows[0] || null;
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}
