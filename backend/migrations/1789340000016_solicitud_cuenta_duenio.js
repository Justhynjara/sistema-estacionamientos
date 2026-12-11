// Cuenta de dueño asignada a una postulación. Soporte la designa al aprobar: puede ser una cuenta
// nueva con los datos del postulante (u otros que soporte corrija) o la de un dueño que ya existe.
// El admin crea después el estacionamiento para esa cuenta.
export const up = pgm => {
  pgm.sql(`
    ALTER TABLE solicitudes_cliente
      ADD COLUMN IF NOT EXISTS cliente_id UUID REFERENCES usuarios(id) ON DELETE SET NULL;
  `);
};

export const down = false;
