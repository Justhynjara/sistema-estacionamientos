// Verificación en dos pasos (TOTP). El secreto se guarda cifrado con AES-256-GCM (utils/cifrado.js):
// el servidor necesita leerlo para validar códigos, así que no puede ser un hash.
//  - mfa_secreto_pendiente: secreto recién generado, a la espera de que el usuario confirme un código.
//  - mfa_ultimo_paso: último intervalo de 30 s aceptado; impide reutilizar un mismo código.
// Los códigos de respaldo se guardan como hash SHA-256 y cada uno sirve una sola vez.
export const up = pgm => {
  pgm.sql(`
    ALTER TABLE usuarios
      ADD COLUMN IF NOT EXISTS mfa_activo BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS mfa_secreto TEXT,
      ADD COLUMN IF NOT EXISTS mfa_secreto_pendiente TEXT,
      ADD COLUMN IF NOT EXISTS mfa_ultimo_paso BIGINT;

    CREATE TABLE IF NOT EXISTS mfa_codigos_respaldo (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      codigo_hash TEXT NOT NULL,
      usado_en TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mfa_respaldo_usuario ON mfa_codigos_respaldo(usuario_id);
  `);
};

export const down = false;
