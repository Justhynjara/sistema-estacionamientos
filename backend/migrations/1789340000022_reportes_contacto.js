// Los conductores usan la web sin cuenta: su reporte guarda el nombre y correo que escriben en el
// formulario público, para responderles. Un reporte tiene usuario_id (con sesión) o contacto (sin ella).
export const up = pgm => {
  pgm.sql(`
    ALTER TABLE reportes_soporte
      ADD COLUMN contacto_nombre VARCHAR(120),
      ADD COLUMN contacto_email VARCHAR(180);
  `);
};

export const down = false;
