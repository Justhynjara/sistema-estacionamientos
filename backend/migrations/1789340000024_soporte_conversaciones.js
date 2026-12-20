// Contactar con soporte: cada solicitud (reporte) tiene una conversación. Las respuestas del equipo
// llegan de los comentarios de Jira y lo que escribe el dueño o conductor se sube como comentario.
// Se suma la categoría CONSULTA («Consulta o solicitud»): no todo lo que se pide a soporte es un problema.
export const up = pgm => {
  pgm.sql(`
    ALTER TABLE reportes_soporte DROP CONSTRAINT IF EXISTS reportes_soporte_categoria_check;
    ALTER TABLE reportes_soporte ADD CONSTRAINT reportes_soporte_categoria_check
      CHECK (categoria IN ('PAGO','RESERVA','CUENTA','ESTACIONAMIENTO','CONSULTA','OTRO'));

    CREATE TABLE reportes_mensajes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      reporte_id UUID NOT NULL REFERENCES reportes_soporte(id) ON DELETE CASCADE,
      autor VARCHAR(10) NOT NULL CHECK (autor IN ('USUARIO','SOPORTE')),
      texto TEXT NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 4000),
      -- Comentario de Jira: el de soporte que se trajo, o el que se creó al subir el mensaje del usuario.
      jira_comment_id VARCHAR(40),
      envio VARCHAR(12) NOT NULL DEFAULT 'ENVIADO' CHECK (envio IN ('PENDIENTE','ENVIADO')),
      intentos INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (reporte_id, jira_comment_id)
    );
    CREATE INDEX idx_reportes_mensajes_reporte ON reportes_mensajes(reporte_id, created_at);
    CREATE INDEX idx_reportes_mensajes_pendientes ON reportes_mensajes(created_at) WHERE envio='PENDIENTE';
  `);
};

export const down = false;
