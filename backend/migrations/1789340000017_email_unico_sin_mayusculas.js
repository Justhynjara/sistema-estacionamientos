// Un correo, una sola cuenta, sin importar mayúsculas ni espacios.
// La API ya guarda el correo en minúsculas y sin espacios, pero la restricción UNIQUE original
// distingue mayúsculas: un INSERT hecho fuera de la API podía guardar "Ana@x.cl" junto a "ana@x.cl".
// El CHECK obliga a guardar el correo normalizado (así el login, que busca en minúsculas, siempre
// lo encuentra) y el índice único sobre lower(email) impide el duplicado aunque falle el CHECK.
// Antes de crearla se verificó que producción no tenía correos con mayúsculas, espacios ni repetidos.
export const up = pgm => {
  pgm.sql(`
    ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_email_normalizado;
    ALTER TABLE usuarios ADD CONSTRAINT usuarios_email_normalizado CHECK (email = lower(btrim(email)));
    CREATE UNIQUE INDEX IF NOT EXISTS usuarios_email_lower_unico ON usuarios (lower(email));
  `);
};

export const down = pgm => {
  pgm.sql(`
    DROP INDEX IF EXISTS usuarios_email_lower_unico;
    ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_email_normalizado;
  `);
};
