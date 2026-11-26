// Momento del último cambio de contraseña. Cada token de sesión guarda el valor vigente cuando se
// emitió (claim "pc"); si después la contraseña cambia —por el propio usuario o con el enlace de
// recuperación—, los tokens anteriores dejan de valer de inmediato (ver auth.middleware.js).
// NULL = nunca cambió: los tokens existentes siguen funcionando hasta que expiren.
export const up = pgm => {
  pgm.sql(`
    ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_cambiada_en TIMESTAMPTZ;
  `);
};

export const down = false;
