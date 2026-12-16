// Reportes de problemas de conductores y dueños. Cada reporte se envía a Jira como un ticket; esta
// tabla es la copia local, para que ningún reporte se pierda si Jira no responde y para que cada
// usuario vea "Mis reportes" con su número de Jira y estado.
export const up = pgm => {
  pgm.sql(`
    CREATE TABLE reportes_soporte (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      usuario_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
      rol VARCHAR(10) NOT NULL CHECK (rol IN ('USUARIO','CLIENTE')),
      categoria VARCHAR(20) NOT NULL CHECK (categoria IN ('PAGO','RESERVA','CUENTA','ESTACIONAMIENTO','OTRO')),
      asunto VARCHAR(120) NOT NULL,
      detalle TEXT NOT NULL CHECK (char_length(detalle) <= 2000),
      referencia VARCHAR(40),
      estacionamiento_id UUID REFERENCES estacionamientos(id) ON DELETE SET NULL,
      jira_key VARCHAR(30) UNIQUE,
      jira_estado VARCHAR(60),
      jira_estado_categoria VARCHAR(20),
      envio VARCHAR(12) NOT NULL DEFAULT 'PENDIENTE' CHECK (envio IN ('PENDIENTE','ENVIADO')),
      intentos INTEGER NOT NULL DEFAULT 0,
      ultimo_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX idx_reportes_envio ON reportes_soporte(envio, created_at);
    CREATE INDEX idx_reportes_usuario ON reportes_soporte(usuario_id, created_at DESC);
  `);
};

export const down = false;
