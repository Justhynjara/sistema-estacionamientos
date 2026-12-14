// Contrato que firma cada dueño de estacionamiento (rol CLIENTE) antes de usar la plataforma.
// Una fila PENDIENTE guarda solo el hash del enlace de firma enviado por correo; al firmar pasa a
// FIRMADO y conserva la prueba de la aceptación: el texto exacto, su huella SHA-256, quién firmó
// (nombre y RUT), cuándo, desde qué IP y con qué navegador.
// usuario_id queda en NULL (no se borra la fila) si se elimina la cuenta: el contrato firmado es
// la prueba de lo que se acordó y debe sobrevivir a la cuenta.
export const up = pgm => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS contratos (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      usuario_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
      solicitud_id UUID REFERENCES solicitudes_cliente(id) ON DELETE SET NULL,
      version VARCHAR(20) NOT NULL,
      estado VARCHAR(12) NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','FIRMADO','ANULADO')),
      token_hash CHAR(64) UNIQUE,
      token_expira TIMESTAMPTZ,
      firmante_nombre VARCHAR(120),
      firmante_rut VARCHAR(12),
      empresa_razon_social VARCHAR(150),
      empresa_rut VARCHAR(12),
      texto TEXT,
      texto_sha256 CHAR(64),
      ip VARCHAR(64),
      user_agent VARCHAR(300),
      firmado_en TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (estado <> 'FIRMADO' OR (firmante_nombre IS NOT NULL AND firmante_rut IS NOT NULL AND texto IS NOT NULL AND texto_sha256 IS NOT NULL AND firmado_en IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS contratos_usuario_idx ON contratos(usuario_id);
    CREATE UNIQUE INDEX IF NOT EXISTS contratos_un_firmado_por_version ON contratos(usuario_id, version) WHERE estado = 'FIRMADO';
  `);
};

export const down = pgm => {
  pgm.sql('DROP TABLE IF EXISTS contratos;');
};
